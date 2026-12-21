package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"bongkey/backend/internal/assistant"
	"github.com/gin-gonic/gin"
)

// countingLimiter answers the visitor limiter and the daily counter with fixed counts.
type countingLimiter struct{ visitor, daily int }

func (c countingLimiter) Count(context.Context, string) (int, error) { return c.visitor, nil }
func (c countingLimiter) StartToday(context.Context) (int, error)    { return c.daily, nil }

// stubTokens answers like Gemini would, or fails like it can.
type stubTokens struct{ err error }

func (s stubTokens) Issue(context.Context) (assistant.Session, error) {
	return assistant.Session{Token: "auth_tokens/abc"}, s.err
}

// assistantOn is the owner's switch with 200 conversations a day.
func assistantOn(on bool) func(context.Context) (bool, int, error) {
	return func(context.Context) (bool, int, error) { return on, 200, nil }
}

// TestAssistantStartMapsResults checks every outcome's status code and that the token is never cached.
func TestAssistantStartMapsResults(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, test := range []struct {
		name    string
		service assistant.Service
		want    int
	}{
		{"off", assistant.Service{}, http.StatusServiceUnavailable},
		{"visitor limit", assistant.Service{HasKey: true, Settings: assistantOn(true), VisitorLimit: 5, Visitors: countingLimiter{visitor: 6}, Daily: countingLimiter{}, Tokens: stubTokens{}}, http.StatusTooManyRequests},
		{"daily limit", assistant.Service{HasKey: true, Settings: assistantOn(true), VisitorLimit: 5, Visitors: countingLimiter{visitor: 1}, Daily: countingLimiter{daily: 201}, Tokens: stubTokens{}}, http.StatusServiceUnavailable},
		{"provider error", assistant.Service{HasKey: true, Settings: assistantOn(true), VisitorLimit: 5, Visitors: countingLimiter{visitor: 1}, Daily: countingLimiter{daily: 1}, Tokens: stubTokens{err: assistant.ErrProvider}}, http.StatusBadGateway},
		{"started", assistant.Service{HasKey: true, Settings: assistantOn(true), VisitorLimit: 5, Visitors: countingLimiter{visitor: 1}, Daily: countingLimiter{daily: 1}, Tokens: stubTokens{}}, http.StatusOK},
	} {
		t.Run(test.name, func(t *testing.T) {
			router := gin.New()
			router.POST("/api/assistant/session", AssistantHandler{Service: test.service}.Start)
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/assistant/session", nil))
			if response.Code != test.want || response.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("status %d cache %q, want %d no-store; body %s", response.Code, response.Header().Get("Cache-Control"), test.want, response.Body.String())
			}
			if test.want != http.StatusOK && strings.Contains(response.Body.String(), "auth_tokens") {
				t.Fatal("a refused start leaked a token")
			}
		})
	}
}

// TestAssistantStatusTellsPagesWhetherToShow keeps the shop pages' switch in step with the server setting.
func TestAssistantStatusTellsPagesWhetherToShow(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, enabled := range []bool{true, false} {
		router := gin.New()
		router.GET("/api/assistant", AssistantHandler{Service: assistant.Service{HasKey: true, Settings: assistantOn(enabled)}}.Status)
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/assistant", nil))
		var body struct{ Enabled bool }
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || body.Enabled != enabled {
			t.Fatalf("status body %s, want enabled %v", response.Body.String(), enabled)
		}
	}
}
