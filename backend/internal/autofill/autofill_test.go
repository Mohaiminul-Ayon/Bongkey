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

// wav is just enough of a file to be recognised as a recording.
var wav = []byte("RIFF\x24\x00\x00\x00WAVEfmt ")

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
	answer Answer
	err    error
	asked  *Question
	heard  bool
}

func (f *fakeModel) Ask(_ context.Context, q Question) (Answer, error) {
	f.asked = &q
	return f.answer, f.err
}
func (f *fakeModel) Listen(context.Context, []byte, bool) (string, error) {
	f.heard = true
	return " for men, 1950 taka ", f.err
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
		note        string
		want        error
		wantStarted bool
	}{
		{"switched off", true, false, 1, []string{good}, "", ErrOff, false},
		{"no key", false, true, 1, []string{good}, "", ErrOff, false},
		{"no photo", true, true, 1, nil, "", ErrPhotos, false},
		{"five photos", true, true, 1, []string{good, good, good, good, good}, "", ErrPhotos, false},
		{"outside address", true, true, 1, []string{"https://example.test/a.jpg"}, "", ErrPhotos, false},
		{"another folder", true, true, 1, []string{"/uploads/products/../secret.jpg"}, "", ErrPhotos, false},
		{"another folder, Windows style", true, true, 1, []string{`/uploads/products/..\secret.jpg`}, "", ErrPhotos, false},
		{"missing file", true, true, 1, []string{"/uploads/products/gone.jpg"}, "", ErrPhotos, false},
		{"not a photo", true, true, 1, []string{"/uploads/products/text.jpg"}, "", ErrPhotos, false},
		{"too large", true, true, 1, []string{"/uploads/products/big.jpg"}, "", ErrPhotos, false},
		{"over the daily limit", true, true, 101, []string{good}, "", ErrDailyLimit, true},
		{"only spaces", true, true, 1, nil, "  ", ErrPhotos, false},
		{"long note", true, true, 1, []string{good}, strings.Repeat("ক", maxNote+1), ErrNote, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			store, model := &fakeStore{today: test.today}, &fakeModel{}
			_, err := Service{HasKey: test.key, Settings: settings(test.on, 100), UploadDir: dir, Store: store, Categories: store, Model: model}.Suggest(context.Background(), Request{Photos: test.photos, Note: test.note})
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
	model := &fakeModel{answer: Answer{Warning: "check the colour", Said: Said{Price: 900}, Told: []string{"price"}, Fields: Fields{Name: "  Gold Round ", CategoryID: 99, FrameType: "goggles", Gender: "women", Shapes: []string{"star", "round"}, Color: strings.Repeat("x", 500)}}}
	got, err := Service{HasKey: true, Settings: settings(true, 100), UploadDir: photoFolder(t), Store: store, Categories: store, Model: model}.Suggest(context.Background(), Request{Photos: []string{"/uploads/products/a.jpg"}})
	if err != nil {
		t.Fatal(err)
	}
	f := got.Fields
	if got.ID != 7 || got.Warning == "" || f.Name != "Gold Round" || f.CategoryID != 0 || f.FrameType != "" || f.Gender != "women" || len(f.Shapes) != 1 || f.Shapes[0] != "round" || len(f.Color) != 60 {
		t.Fatalf("suggestion = %+v", got)
	}
	if got.Said != (Said{}) || len(got.Told) != 0 {
		t.Fatalf("said %+v, told %v; want nothing, because there was no note", got.Said, got.Told)
	}
	if store.saved == nil || store.saved.Name != "Gold Round" {
		t.Fatalf("stored = %+v", store.saved)
	}
	if len(model.asked.Lessons) != 1 || !strings.Contains(model.asked.Lessons[0], `name: "Black Frame" was changed to "Midnight Round"`) || strings.Contains(model.asked.Lessons[0], "TR90") {
		t.Fatalf("lessons = %q; want the name change and not the material the AI rightly left empty", model.asked.Lessons)
	}
}

// TestNoteFillsWhatPhotosCannot proves a note works without photos, that a misheard number, tier or box name is dropped,
// and that the price never reaches the lessons.
func TestNoteFillsWhatPhotosCannot(t *testing.T) {
	store := &fakeStore{today: 1}
	model := &fakeModel{answer: Answer{Said: Said{Price: 1950, OldPrice: -5, StockQuantity: maxTaka + 1, Size: " Medium ", BrandTier: "gold"}, Told: []string{"price", "is_active", "gender"}}}
	form := map[string]string{"name": "Old name"}
	got, err := Service{HasKey: true, Settings: settings(true, 100), Store: store, Categories: store, Model: model}.Suggest(context.Background(), Request{Note: " for men, 1950 ", Form: form})
	if err != nil {
		t.Fatal(err)
	}
	if got.Said != (Said{Price: 1950, Size: "Medium"}) || strings.Join(got.Told, ",") != "gender,price" {
		t.Fatalf("said %+v, told %v", got.Said, got.Told)
	}
	if model.asked.Note != "for men, 1950" || model.asked.Form["name"] != "Old name" {
		t.Fatalf("asked %+v", model.asked)
	}
	if stored, _ := json.Marshal(store.saved); strings.Contains(string(stored), "price") {
		t.Fatalf("stored = %s", stored)
	}
}

// TestListen proves the off switch, a file that is not a recording and the daily limit stop before Gemini hears it.
func TestListen(t *testing.T) {
	for _, test := range []struct {
		name  string
		on    bool
		today int
		wav   []byte
		want  error
		text  string
	}{
		{"works", true, 1, wav, nil, "for men, 1950 taka"},
		{"switched off", false, 1, wav, ErrOff, ""},
		{"empty", true, 1, nil, ErrVoice, ""},
		{"a photo", true, 1, jpeg, ErrVoice, ""},
		{"too long", true, 1, append(wav[:len(wav):len(wav)], make([]byte, MaxVoiceBytes)...), ErrVoice, ""},
		{"over the daily limit", true, 101, wav, ErrDailyLimit, ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			model := &fakeModel{}
			text, err := Service{HasKey: true, Settings: settings(test.on, 100), Store: &fakeStore{today: test.today}, Model: model}.Listen(context.Background(), test.wav, false)
			if !errors.Is(err, test.want) || text != test.text || model.heard != (test.want == nil) {
				t.Fatalf("text %q, error %v, heard %v", text, err, model.heard)
			}
		})
	}
}

// TestSuggestStoresNothingWhenGeminiFails keeps a failed answer out of the lessons.
func TestSuggestStoresNothingWhenGeminiFails(t *testing.T) {
	store := &fakeStore{today: 1}
	_, err := Service{HasKey: true, Settings: settings(true, 100), UploadDir: photoFolder(t), Store: store, Categories: store, Model: &fakeModel{err: ErrBusy}}.Suggest(context.Background(), Request{Photos: []string{"/uploads/products/a.jpg"}})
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
		for _, want := range []string{"2 Sunglasses", "Old Frame", "lesson one", "for men", `{"gender":"women"}`} {
			if !strings.Contains(facts, want) {
				t.Errorf("facts miss %q: %s", want, facts)
			}
		}
		_, _ = w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"{\"name\":\"Gold Round\",\"category_id\":2,\"price\":1950,\"warning\":\"dark photo\"}"}]}}]}`))
	}))
	defer server.Close()
	answer, err := Gemini{APIKey: "secret-key", URL: server.URL}.Ask(context.Background(), Question{
		Photos: []Photo{{MimeType: "image/jpeg", Data: jpeg}}, Categories: []models.Category{{ID: 2, Name: "Sunglasses"}}, KnownNames: []string{"Old Frame"}, Lessons: []string{"lesson one"},
		Note: "for men", Form: map[string]string{"gender": "women"},
	})
	if err != nil || answer.Name != "Gold Round" || answer.CategoryID != 2 || answer.Price != 1950 || answer.Warning != "dark photo" {
		t.Fatalf("answer %+v, error %v", answer, err)
	}
}

// TestGeminiListen checks the recording that is sent and that only the description's mic asks for English.
func TestGeminiListen(t *testing.T) {
	for _, english := range []bool{false, true} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			body, _ := io.ReadAll(r.Body)
			var sent struct {
				SystemInstruction message   `json:"systemInstruction"`
				Contents          []message `json:"contents"`
			}
			if err := json.Unmarshal(body, &sent); err != nil {
				t.Error(err)
				return
			}
			audio, task := sent.Contents[0].Parts[0].InlineData, sent.SystemInstruction.Parts[0].Text
			if audio == nil || audio.MimeType != "audio/wav" || string(audio.Data) != string(wav) || (task == englishPrompt) != english {
				t.Errorf("audio %+v, task %q", audio, task)
			}
			_, _ = w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"{\"text\":\"for men\"}"}]}}]}`))
		}))
		text, err := Gemini{APIKey: "secret-key", URL: server.URL}.Listen(context.Background(), wav, english)
		server.Close()
		if err != nil || text != "for men" {
			t.Fatalf("text %q, error %v", text, err)
		}
	}
}

// TestGeminiRetriesWhenOverloaded proves a short overload is hidden from staff, and that a used-up quota is not
// asked again.
func TestGeminiRetriesWhenOverloaded(t *testing.T) {
	for _, test := range []struct {
		first, failures, wantCalls int
		want                       error
	}{{http.StatusServiceUnavailable, 2, 3, nil}, {http.StatusServiceUnavailable, 9, maxTries, ErrBusy}, {http.StatusTooManyRequests, 9, 1, ErrBusy}} {
		calls := 0
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			calls++
			if calls <= test.failures {
				w.WriteHeader(test.first)
				return
			}
			_, _ = w.Write([]byte(`{"candidates":[{"content":{"parts":[{"text":"{\"name\":\"Gold Round\"}"}]}}]}`))
		}))
		_, err := Gemini{APIKey: "secret-key", URL: server.URL}.Ask(context.Background(), Question{})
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
			_, err := Gemini{APIKey: "secret-key", URL: server.URL}.Ask(context.Background(), Question{})
			if !errors.Is(err, test.want) || strings.Contains(err.Error(), "secret-key") {
				t.Fatalf("error = %v, want %v without the key or reply", err, test.want)
			}
		})
	}
	if _, err := (Gemini{}).Ask(context.Background(), Question{}); !errors.Is(err, ErrProvider) {
		t.Fatalf("no key: error = %v", err)
	}
}
