package autofill

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"bongkey/backend/internal/models"
)

// jpeg is just enough of a file to be recognised as a photo.
var jpeg = []byte("\xff\xd8\xff\xe0\x00\x10JFIF\x00")

// fakeStore keeps one suggestion in memory and returns fixed corrections.
type fakeStore struct {
	today       int
	started     bool
	saved       *Fields
	corrections []Correction
}

func (f *fakeStore) Start(context.Context) (int64, int, error) {
	f.started = true
	return 7, f.today, nil
}
func (f *fakeStore) SaveSuggested(_ context.Context, _ int64, fields Fields) error {
	f.saved = &fields
	return nil
}
func (f *fakeStore) Learn(context.Context, int64, int, Fields) error { return nil }
func (f *fakeStore) Corrections(context.Context, int) ([]Correction, error) {
	return f.corrections, nil
}
func (f *fakeStore) ProductNames(context.Context, int) ([]string, error) {
	return []string{"Old Frame"}, nil
}
func (f *fakeStore) List(context.Context) ([]models.Category, error) {
	return []models.Category{{ID: 2, Name: "Sunglasses"}}, nil
}

// fakeModel returns a fixed answer and remembers the question.
type fakeModel struct {
	fields Fields
	err    error
	asked  *Question
}

func (f *fakeModel) Ask(_ context.Context, q Question) (Fields, string, error) {
	f.asked = &q
	return f.fields, "check the colour", f.err
}

// settings answers like the owner's saved settings.
func settings(on bool, limit int) func(context.Context) (bool, int, error) {
	return func(context.Context) (bool, int, error) { return on, limit, nil }
}

// photoFolder makes an upload folder with one good photo, one file that is not a photo and one that is too large, and
// a private file beside the folder.
func photoFolder(t *testing.T) string {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "products")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string][]byte{
		"a.jpg": jpeg, "text.jpg": []byte("not a photo"), "big.jpg": append(jpeg, make([]byte, maxPhotoBytes)...), "../secret.jpg": jpeg,
	} {
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

// TestSuggestRefusesBeforeAsking proves the off switch, bad photos and the daily limit all stop before Gemini is
// asked, and that bad photos do not use up the day's limit.
func TestSuggestRefusesBeforeAsking(t *testing.T) {
	dir := photoFolder(t)
	good := "/uploads/products/a.jpg"
	for _, test := range []struct {
		name        string
		key, on     bool
		today       int
		photos      []string
		want        error
		wantStarted bool
	}{
		{"switched off", true, false, 1, []string{good}, ErrOff, false},
		{"no key", false, true, 1, []string{good}, ErrOff, false},
		{"no photo", true, true, 1, nil, ErrPhotos, false},
		{"five photos", true, true, 1, []string{good, good, good, good, good}, ErrPhotos, false},
		{"outside address", true, true, 1, []string{"https://example.test/a.jpg"}, ErrPhotos, false},
		{"another folder", true, true, 1, []string{"/uploads/products/../secret.jpg"}, ErrPhotos, false},
		{"another folder, Windows style", true, true, 1, []string{`/uploads/products/..\secret.jpg`}, ErrPhotos, false},
		{"missing file", true, true, 1, []string{"/uploads/products/gone.jpg"}, ErrPhotos, false},
		{"not a photo", true, true, 1, []string{"/uploads/products/text.jpg"}, ErrPhotos, false},
		{"too large", true, true, 1, []string{"/uploads/products/big.jpg"}, ErrPhotos, false},
		{"over the daily limit", true, true, 101, []string{good}, ErrDailyLimit, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			store, model := &fakeStore{today: test.today}, &fakeModel{}
			_, err := Service{HasKey: test.key, Settings: settings(test.on, 100), UploadDir: dir, Store: store, Categories: store, Model: model}.Suggest(context.Background(), test.photos)
			if !errors.Is(err, test.want) {
				t.Fatalf("error = %v, want %v", err, test.want)
			}
			if store.started != test.wantStarted || model.asked != nil {
				t.Fatalf("counted %v (want %v), asked %v (want false)", store.started, test.wantStarted, model.asked != nil)
			}
		})
	}
}

// TestSuggestCleansAndRemembers checks that an answer outside the form's own values is dropped, that the kept answer
// is what gets stored, and that past corrections reach the AI.
func TestSuggestCleansAndRemembers(t *testing.T) {
	store := &fakeStore{today: 100, corrections: []Correction{{
		Suggested: Fields{Name: "Black Frame", Shapes: []string{"round"}}, Final: Fields{Name: "Midnight Round", Shapes: []string{"round"}, Material: "TR90"},
	}}}
	model := &fakeModel{fields: Fields{Name: "  Gold Round ", CategoryID: 99, FrameType: "goggles", Gender: "women", Shapes: []string{"star", "round"}, Color: strings.Repeat("x", 500)}}
	got, err := Service{HasKey: true, Settings: settings(true, 100), UploadDir: photoFolder(t), Store: store, Categories: store, Model: model}.Suggest(context.Background(), []string{"/uploads/products/a.jpg"})
	if err != nil {
		t.Fatal(err)
	}
	f := got.Fields
	if got.ID != 7 || got.Warning == "" || f.Name != "Gold Round" || f.CategoryID != 0 || f.FrameType != "" || f.Gender != "women" || len(f.Shapes) != 1 || f.Shapes[0] != "round" || len(f.Color) != 60 {
		t.Fatalf("suggestion = %+v", got)
	}
	if store.saved == nil || store.saved.Name != "Gold Round" {
		t.Fatalf("stored = %+v", store.saved)
	}
	if len(model.asked.Lessons) != 1 || !strings.Contains(model.asked.Lessons[0], `name: "Black Frame" was changed to "Midnight Round"`) || strings.Contains(model.asked.Lessons[0], "TR90") {
		t.Fatalf("lessons = %q; want the name change and not the material the AI rightly left empty", model.asked.Lessons)
	}
}

// TestSuggestStoresNothingWhenGeminiFails keeps a failed answer out of the lessons.
func TestSuggestStoresNothingWhenGeminiFails(t *testing.T) {
	store := &fakeStore{today: 1}
	_, err := Service{HasKey: true, Settings: settings(true, 100), UploadDir: photoFolder(t), Store: store, Categories: store, Model: &fakeModel{err: ErrBusy}}.Suggest(context.Background(), []string{"/uploads/products/a.jpg"})
	if !errors.Is(err, ErrBusy) || store.saved != nil {
		t.Fatalf("error = %v, stored = %v", err, store.saved)
	}
}

// TestLessonsKeepsTheNewest limits how much is sent, skipping frames that teach nothing.
func TestLessonsKeepsTheNewest(t *testing.T) {
	list := []Correction{{Suggested: Fields{Shapes: []string{}}, Final: Fields{Name: "Typed by hand", Shapes: []string{"oval"}}}}
	for range 40 {
		list = append(list, Correction{Suggested: Fields{Gender: "men"}, Final: Fields{Gender: "unisex"}})
	}
	if got := lessons(list); len(got) != maxLessons || got[0] != `gender: "men" was changed to "unisex"` {
		t.Fatalf("got %d lessons, first %q", len(got), got[0])
	}
}

// TestGeminiAsk checks the request (key only in its header, photo, lists and lessons) and reads the answer.
func TestGeminiAsk(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("x-goog-api-key") != "secret-key" || strings.Contains(r.URL.String(), "secret-key") {
			t.Errorf("key must be sent only in the header: %s", r.URL)
		}
		body, _ := io.ReadAll(r.Body)
		var sent struct {
			Contents []message `json:"contents"`
		}
		if err := json.Unmarshal(body, &sent); err != nil || len(sent.Contents) != 1 || len(sent.Contents[0].Parts) != 2 {
			t.Errorf("body = %s (%v)", body, err)
			return
		}
		photo, facts := sent.Contents[0].Parts[0].InlineData, sent.Contents[0].Parts[1].Text
		if photo == nil || photo.MimeType != "image/jpeg" || string(photo.Data) != string(jpeg) {
			t.Errorf("photo = %+v", photo)
		}
		for _, want := range []string{"2 Sunglasses", "Old Frame", "lesson one"} {
			if !strings.Contains(facts, want) {
				t.Errorf("facts miss %q: %s", want, facts)
			}
		}
		_, _ = w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"{\"name\":\"Gold Round\",\"category_id\":2,\"warning\":\"dark photo\"}"}]}}]}`))
	}))
	defer server.Close()
	fields, warning, err := Gemini{APIKey: "secret-key", URL: server.URL}.Ask(context.Background(), Question{
		Photos: []Photo{{MimeType: "image/jpeg", Data: jpeg}}, Categories: []models.Category{{ID: 2, Name: "Sunglasses"}}, KnownNames: []string{"Old Frame"}, Lessons: []string{"lesson one"},
	})
	if err != nil || fields.Name != "Gold Round" || fields.CategoryID != 2 || warning != "dark photo" {
		t.Fatalf("fields %+v, warning %q, error %v", fields, warning, err)
	}
}

// TestGeminiRetriesOnceWhenOverloaded proves a short overload is hidden from staff, and that a used-up quota is not
// asked again.
func TestGeminiRetriesOnceWhenOverloaded(t *testing.T) {
	for _, test := range []struct {
		first, wantCalls int
		want             error
	}{{http.StatusServiceUnavailable, 2, nil}, {http.StatusTooManyRequests, 1, ErrBusy}} {
		calls := 0
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			calls++
			if calls == 1 {
				w.WriteHeader(test.first)
				return
			}
			_, _ = w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"{\"name\":\"Gold Round\"}"}]}}]}`))
		}))
		_, _, err := Gemini{APIKey: "secret-key", URL: server.URL}.Ask(context.Background(), Question{})
		server.Close()
		if !errors.Is(err, test.want) || calls != test.wantCalls {
			t.Fatalf("first status %d: %d calls, error %v; want %d calls, %v", test.first, calls, err, test.wantCalls, test.want)
		}
	}
}

// TestGeminiFailuresAreSafe maps every bad reply to a known error that never carries the reply or the key.
func TestGeminiFailuresAreSafe(t *testing.T) {
	for _, test := range []struct {
		name   string
		status int
		body   string
		want   error
	}{
		{"rejected key", http.StatusForbidden, `{"error":{"message":"API key secret-key not valid"}}`, ErrProvider},
		{"free quota used", http.StatusTooManyRequests, `{"error":{"message":"quota secret-key"}}`, ErrBusy},
		{"overloaded", http.StatusServiceUnavailable, `{}`, ErrBusy},
		{"blocked photo", http.StatusOK, `{"promptFeedback":{"blockReason":"OTHER"}}`, ErrProvider},
		{"not JSON", http.StatusOK, `<html>secret-key`, ErrProvider},
		{"answer is prose", http.StatusOK, `{"candidates":[{"content":{"parts":[{"text":"secret-key glasses"}]}}]}`, ErrProvider},
	} {
		t.Run(test.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(test.status)
				_, _ = w.Write([]byte(test.body))
			}))
			defer server.Close()
			_, _, err := Gemini{APIKey: "secret-key", URL: server.URL}.Ask(context.Background(), Question{})
			if !errors.Is(err, test.want) || strings.Contains(err.Error(), "secret-key") {
				t.Fatalf("error = %v, want %v without the key or reply", err, test.want)
			}
		})
	}
	if _, _, err := (Gemini{}).Ask(context.Background(), Question{}); !errors.Is(err, ErrProvider) {
		t.Fatalf("no key: error = %v", err)
	}
}
