package autofill

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"bongkey/backend/internal/catalog"
)

const (
	// geminiURL is the photo-reading model: the small one, because it answered shop photos in about 3 seconds and
	// has a free tier.
	geminiURL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
	// geminiTimeout stays below the server's 30-second write timeout, so staff get an error message, not a cut line.
	geminiTimeout = 20 * time.Second
	// retryPause is the wait before the one retry: the model was "busy" for about 1 in 7 test photos, then answered.
	retryPause = 1500 * time.Millisecond
	// maxReply bounds what is read back; a full answer is a few kilobytes.
	maxReply = 256 << 10
)

// prompt is what the AI is told to do; edit prompt.md to change it.
//
//go:embed prompt.md
var prompt string

// Gemini asks Google's model with the API key, which never leaves the server.
type Gemini struct {
	APIKey string
	// URL is the model endpoint; tests point it at a local server.
	URL string
}

// part is one piece of a message: text or a photo.
type part struct {
	Text       string      `json:"text,omitempty"`
	InlineData *inlineData `json:"inlineData,omitempty"`
}

// inlineData is a photo; Go writes the bytes as base64, which is what Gemini reads.
type inlineData struct {
	MimeType string `json:"mimeType"`
	Data     []byte `json:"data"`
}

// message is a list of parts.
type message struct {
	Parts []part `json:"parts"`
}

// Ask sends the photos and the shop's lists, and returns the filled boxes with a warning. Gemini's reply is never put
// in an error, because it could carry details of our account.
func (g Gemini) Ask(ctx context.Context, q Question) (Fields, string, error) {
	if g.APIKey == "" {
		return Fields{}, "", fmt.Errorf("%w: no API key", ErrProvider)
	}
	parts := make([]part, 0, len(q.Photos)+1)
	for _, photo := range q.Photos {
		parts = append(parts, part{InlineData: &inlineData{MimeType: photo.MimeType, Data: photo.Data}})
	}
	body, err := json.Marshal(map[string]any{
		"systemInstruction": message{Parts: []part{{Text: prompt}}},
		"contents":          []message{{Parts: append(parts, part{Text: shopFacts(q)})}},
		"generationConfig":  map[string]any{"responseMimeType": "application/json", "responseSchema": replySchema()},
	})
	if err != nil {
		return Fields{}, "", err
	}
	ctx, cancel := context.WithTimeout(ctx, geminiTimeout)
	defer cancel()
	fields, warning, status, err := g.send(ctx, body)
	if status == http.StatusServiceUnavailable {
		select {
		case <-time.After(retryPause):
			fields, warning, _, err = g.send(ctx, body)
		case <-ctx.Done():
		}
	}
	return fields, warning, err
}

// send posts one request and reads the answer; status is 0 when there was no reply.
func (g Gemini) send(ctx context.Context, body []byte) (Fields, string, int, error) {
	url := g.URL
	if url == "" {
		url = geminiURL
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return Fields{}, "", 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-goog-api-key", g.APIKey)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		// The URL carries no key (it is in a header), so the transport error is safe to wrap.
		return Fields{}, "", 0, fmt.Errorf("%w: %w", ErrProvider, err)
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusTooManyRequests, http.StatusServiceUnavailable:
		return Fields{}, "", resp.StatusCode, fmt.Errorf("%w: status %d", ErrBusy, resp.StatusCode)
	default:
		return Fields{}, "", resp.StatusCode, fmt.Errorf("%w: status %d", ErrProvider, resp.StatusCode)
	}
	var reply struct {
		Candidates []struct {
			Content message `json:"content"`
		} `json:"candidates"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, maxReply)).Decode(&reply); err != nil || len(reply.Candidates) == 0 {
		return Fields{}, "", resp.StatusCode, fmt.Errorf("%w: unreadable reply", ErrProvider)
	}
	var text strings.Builder
	for _, p := range reply.Candidates[0].Content.Parts {
		text.WriteString(p.Text)
	}
	var answer struct {
		Fields
		Warning string `json:"warning"`
	}
	if err := json.Unmarshal([]byte(text.String()), &answer); err != nil {
		return Fields{}, "", resp.StatusCode, fmt.Errorf("%w: answer is not the form", ErrProvider)
	}
	return answer.Fields, answer.Warning, resp.StatusCode, nil
}

// shopFacts writes the lists that change: categories, names already used and past corrections.
func shopFacts(q Question) string {
	var b strings.Builder
	b.WriteString("Categories (category_id and name):\n")
	for _, category := range q.Categories {
		fmt.Fprintf(&b, "%d %s\n", category.ID, category.Name)
	}
	fmt.Fprintf(&b, "\nNames already used:\n%s\n", orNone(q.KnownNames, "\n"))
	fmt.Fprintf(&b, "\nPast corrections, newest first:\n%s\n", orNone(q.Lessons, "\n---\n"))
	return b.String()
}

// orNone joins a list, or says it is empty.
func orNone(list []string, separator string) string {
	if len(list) == 0 {
		return "none"
	}
	return strings.Join(list, separator)
}

// replySchema makes Gemini answer with exactly the form's boxes and the values the form offers.
func replySchema() map[string]any {
	text := map[string]any{"type": "STRING"}
	oneOf := func(values []string) map[string]any { return map[string]any{"type": "STRING", "enum": values} }
	shapeKeys := make([]string, 0, len(catalog.FrameShapes))
	for _, shape := range catalog.FrameShapes {
		shapeKeys = append(shapeKeys, shape.Key)
	}
	return map[string]any{
		"type": "OBJECT",
		"properties": map[string]any{
			"name": text, "description": text, "category_id": map[string]any{"type": "INTEGER"},
			"frame_type": oneOf(frameTypes), "gender": oneOf(genders), "color": text,
			"shapes":   map[string]any{"type": "ARRAY", "items": oneOf(shapeKeys)},
			"material": text, "lens_width": text, "bridge_width": text, "temple_length": text, "warning": text,
		},
		"required": []string{"name", "description", "category_id", "frame_type", "gender", "color", "shapes",
			"material", "lens_width", "bridge_width", "temple_length", "warning"},
	}
}
