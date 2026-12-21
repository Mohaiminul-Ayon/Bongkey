package assistant

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// fakeVisitors returns a fixed count and remembers the key it was asked about.
type fakeVisitors struct {
	count int
	key   string
}

func (f *fakeVisitors) Count(_ context.Context, key string) (int, error) {
	f.key = key
	return f.count, nil
}

// fakeDaily returns a fixed count and records whether it was used.
type fakeDaily struct {
	count  int
	called bool
}

func (f *fakeDaily) StartToday(context.Context) (int, error) {
	f.called = true
	return f.count, nil
}

// fakeTokens returns a fixed session or error and records whether it was asked.
type fakeTokens struct {
	err    error
	called bool
}

func (f *fakeTokens) Issue(context.Context) (Session, error) {
	f.called = true
	return Session{Token: "auth_tokens/test"}, f.err
}

// TestStartChecksLimitsInOrder proves the off switch, the visitor limit and the daily limit stop a conversation
// before Gemini is asked, and that a visitor's retries never touch the shop's daily count.
func TestStartChecksLimitsInOrder(t *testing.T) {
	for _, test := range []struct {
		name                 string
		enabled              bool
		visitorCount, today  int
		tokenErr             error
		want                 error
		wantDaily, wantToken bool
	}{
		{"switched off", false, 1, 1, nil, ErrOff, false, false},
		{"sixth start in 15 minutes", true, 6, 1, nil, ErrLimited, false, false},
		{"over the daily limit", true, 1, 201, nil, ErrDailyLimit, true, false},
		{"provider fails", true, 1, 1, ErrProvider, ErrProvider, true, true},
		{"fifth start on the last daily slot", true, 5, 200, nil, nil, true, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			visitors, daily, tokens := &fakeVisitors{count: test.visitorCount}, &fakeDaily{count: test.today}, &fakeTokens{err: test.tokenErr}
			settings := func(context.Context) (bool, int, error) { return test.enabled, 200, nil }
			service := Service{HasKey: true, Settings: settings, VisitorLimit: 5, Visitors: visitors, Daily: daily, Tokens: tokens, KeySecret: strings.Repeat("k", 32)}
			session, err := service.Start(context.Background(), "203.0.113.9")
			if !errors.Is(err, test.want) {
				t.Fatalf("Start error = %v, want %v", err, test.want)
			}
			if daily.called != test.wantDaily || tokens.called != test.wantToken {
				t.Fatalf("daily called %v, token called %v; want %v, %v", daily.called, tokens.called, test.wantDaily, test.wantToken)
			}
			if test.want == nil && session.Token == "" {
				t.Fatal("a successful start must return the token")
			}
			if test.enabled && (visitors.key == "" || strings.Contains(visitors.key, "203.0.113.9")) {
				t.Fatalf("limiter key %q must be a hash, not the IP", visitors.key)
			}
		})
	}
}

// TestGeminiTokensLocksSetup checks the request Gemini receives: the key only in its header, one use, short
// expiry, and the full setup with no field mask, which makes Gemini ignore any setup the browser sends.
func TestGeminiTokensLocksSetup(t *testing.T) {
	now := time.Date(2026, 12, 17, 10, 0, 0, 0, time.UTC)
	var got map[string]any
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.Header.Get("x-goog-api-key") != "secret-key" || strings.Contains(r.URL.String(), "secret-key") {
			t.Errorf("request %s %s: key must be sent only in the header", r.Method, r.URL)
		}
		body, _ := io.ReadAll(r.Body)
		if err := json.Unmarshal(body, &got); err != nil {
			t.Errorf("body is not JSON: %v", err)
		}
		_, _ = w.Write([]byte(`{"name":"auth_tokens/abc123","uses":1}`))
	}))
	defer server.Close()

	session, err := GeminiTokens{APIKey: "secret-key", URL: server.URL, Now: func() time.Time { return now }}.Issue(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if session.Token != "auth_tokens/abc123" || !session.ExpiresAt.Equal(now.Add(10*time.Minute)) {
		t.Fatalf("session = %+v", session)
	}
	if got["uses"] != float64(1) || got["expireTime"] != "2026-12-17T10:10:00Z" || got["newSessionExpireTime"] != "2026-12-17T10:01:00Z" {
		t.Fatalf("token limits = uses %v, expire %v, start %v", got["uses"], got["expireTime"], got["newSessionExpireTime"])
	}
	if _, masked := got["fieldMask"]; masked {
		t.Fatal("a field mask would let the browser change unmasked parts of the setup")
	}
	setup, _ := got["bidiGenerateContentSetup"].(map[string]any)
	if setup["model"] != liveModel || setup["systemInstruction"] == nil {
		t.Fatalf("setup = %v", setup)
	}
	tools, _ := setup["tools"].([]any)
	if len(tools) != 1 || !strings.Contains(string(toolDeclarations), `"name": "go_to_checkout"`) || !strings.Contains(string(toolDeclarations), `"name": "end_call"`) {
		t.Fatalf("tools = %v", setup["tools"])
	}
	if strings.Contains(string(toolDeclarations), "place_order") {
		t.Fatal("the assistant must never get a tool that places orders")
	}
}

// TestGeminiTokensHidesProviderReplies turns every Gemini failure into ErrProvider without the reply or the key.
func TestGeminiTokensHidesProviderReplies(t *testing.T) {
	for _, test := range []struct {
		name   string
		status int
		body   string
	}{
		{"rejected key", http.StatusForbidden, `{"error":{"message":"API key secret-key not valid"}}`},
		{"quota", http.StatusTooManyRequests, `{"error":{"message":"quota"}}`},
		{"no token in reply", http.StatusOK, `{"uses":1}`},
		{"not JSON", http.StatusOK, `<html>`},
	} {
		t.Run(test.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(test.status)
				_, _ = w.Write([]byte(test.body))
			}))
			defer server.Close()
			_, err := GeminiTokens{APIKey: "secret-key", URL: server.URL}.Issue(context.Background())
			if !errors.Is(err, ErrProvider) || strings.Contains(err.Error(), "secret-key") || strings.Contains(err.Error(), "message") {
				t.Fatalf("error = %v; want ErrProvider without the reply or key", err)
			}
		})
	}
	if _, err := (GeminiTokens{}).Issue(context.Background()); !errors.Is(err, ErrProvider) {
		t.Fatalf("missing key error = %v", err)
	}
}

// TestEmbeddedSetupIsValid fails the build's tests, not a customer's conversation, after a bad edit.
func TestEmbeddedSetupIsValid(t *testing.T) {
	var tools []struct {
		FunctionDeclarations []struct {
			Name     string `json:"name"`
			Behavior string `json:"behavior"`
		} `json:"functionDeclarations"`
	}
	if err := json.Unmarshal(toolDeclarations, &tools); err != nil || len(tools) != 1 || len(tools[0].FunctionDeclarations) == 0 {
		t.Fatalf("tools.json: %v", err)
	}
	for _, tool := range tools[0].FunctionDeclarations {
		// Blocking makes the assistant wait for the result, so it never says "added" before the bag changed.
		if tool.Name == "" || tool.Behavior != "BLOCKING" {
			t.Fatalf("tool %+v must have a name and BLOCKING behaviour", tool)
		}
	}
	if len(strings.TrimSpace(instructions)) < 200 {
		t.Fatal("instructions.md is missing or empty")
	}
}
