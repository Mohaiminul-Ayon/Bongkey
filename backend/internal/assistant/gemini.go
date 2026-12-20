package assistant

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"time"
)

const (
	// geminiTokenURL creates Live API tokens; tokens only work with the v1beta Live endpoint.
	geminiTokenURL = "https://generativelanguage.googleapis.com/v1beta/auth_tokens"
	// assistantVoice is Gemini's prebuilt voice for the shop; a woman's voice to match the hero drawing.
	assistantVoice = "Aoede"
	// liveModel is the Gemini Live model every conversation uses.
	liveModel = "models/gemini-4-live"
	// tokenLifetime ends a conversation's messages; the shop caps talking at 5 minutes, so no reconnect is needed.
	tokenLifetime = 10 * time.Minute
	// tokenStartWindow is how long the browser has to open its connection with the token.
	tokenStartWindow = time.Minute
	// geminiTimeout bounds the token request so a slow provider cannot hold the customer's request.
	geminiTimeout = 10 * time.Second
	// maxTokenResponse bounds what is read back; the reply echoes the setup, which is a few kilobytes.
	maxTokenResponse = 256 << 10
)

// instructions is what the assistant is told about the shop; edit instructions.md to change its behaviour.
//
//go:embed instructions.md
var instructions string

// toolDeclarations lists the shop pages' tools the assistant may call; the browser runs them.
//
//go:embed tools.json
var toolDeclarations json.RawMessage

// GeminiTokens creates Gemini Live tokens with the API key, which never leaves the server.
type GeminiTokens struct {
	APIKey string
	Client *http.Client
	// URL is the token endpoint; tests point it at a local server.
	URL string
	// Now is the clock; tests fix it.
	Now func() time.Time
}

// tokenRequest is the token body. Leaving fieldMask out while sending the setup makes Gemini use this setup
// entirely and ignore whatever setup the browser sends, which is the lock.
type tokenRequest struct {
	Uses                 int       `json:"uses"`
	ExpireTime           time.Time `json:"expireTime"`
	NewSessionExpireTime time.Time `json:"newSessionExpireTime"`
	Setup                liveSetup `json:"bidiGenerateContentSetup"`
}

// liveSetup is the locked Live session setup.
type liveSetup struct {
	Model             string          `json:"model"`
	GenerationConfig  map[string]any  `json:"generationConfig"`
	SystemInstruction content         `json:"systemInstruction"`
	Tools             json.RawMessage `json:"tools"`
	// Empty objects switch transcripts on, so the shop can show what was heard and said.
	InputAudioTranscription  struct{}       `json:"inputAudioTranscription"`
	OutputAudioTranscription struct{}       `json:"outputAudioTranscription"`
	RealtimeInputConfig      map[string]any `json:"realtimeInputConfig"`
}

// quickTurns makes Gemini answer sooner after the customer stops talking. 600 ms of silence still lets a customer
// pause briefly mid-sentence; lower values cut people off, higher ones make every answer feel slow.
var quickTurns = map[string]any{"automaticActivityDetection": map[string]any{
	"endOfSpeechSensitivity": "END_SENSITIVITY_HIGH", "silenceDurationMs": 600,
}}

type content struct {
	Parts []part `json:"parts"`
}

type part struct {
	Text string `json:"text"`
}

// Issue asks Gemini for a single-use token. Gemini's reply body is never returned or logged, because it could
// carry details of our account.
func (g GeminiTokens) Issue(ctx context.Context) (Session, error) {
	if g.APIKey == "" {
		return Session{}, fmt.Errorf("%w: no API key", ErrProvider)
	}
	now := time.Now().UTC()
	if g.Now != nil {
		now = g.Now().UTC()
	}
	body, err := json.Marshal(tokenRequest{
		Uses:                 1,
		ExpireTime:           now.Add(tokenLifetime),
		NewSessionExpireTime: now.Add(tokenStartWindow),
		Setup: liveSetup{
			Model:               liveModel,
			GenerationConfig:    map[string]any{"responseModalities": []string{"AUDIO"}},
			SystemInstruction:   content{Parts: []part{{Text: instructions}}},
			Tools:               toolDeclarations,
			RealtimeInputConfig: quickTurns,
		},
	})
	if err != nil {
		return Session{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, geminiTimeout)
	defer cancel()
	url := g.URL
	if url == "" {
		url = geminiTokenURL
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return Session{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", g.APIKey)
	client := g.Client
	if client == nil {
		client = &http.Client{Timeout: geminiTimeout}
	}
	resp, err := client.Do(req)
	if err != nil {
		// The URL carries no key (it is in a header), so the transport error is safe to wrap.
		return Session{}, fmt.Errorf("%w: %w", ErrProvider, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return Session{}, fmt.Errorf("%w: status %d", ErrProvider, resp.StatusCode)
	}
	var token struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxTokenResponse)).Decode(&token); err != nil || token.Name == "" {
		return Session{}, fmt.Errorf("%w: unreadable token reply", ErrProvider)
	}
	return Session{Token: token.Name, ExpiresAt: now.Add(tokenLifetime)}, nil
}
