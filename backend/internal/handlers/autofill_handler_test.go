package handlers

import (
	"bytes"
	"context"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"bongkey/backend/internal/autofill"
	"bongkey/backend/internal/catalog"
	"bongkey/backend/internal/models"
	"bongkey/backend/internal/security"

	"github.com/gin-gonic/gin"
)

// autofillFake is the store, category list and AI in one; err is what the AI answers.
type autofillFake struct {
	autofill.Store
	today int
	err   error
}

func (f autofillFake) Start(context.Context) (int64, int, error)                   { return 9, f.today, nil }
func (f autofillFake) SaveSuggested(context.Context, int64, autofill.Fields) error { return nil }
func (f autofillFake) ProductNames(context.Context, int) ([]string, error)         { return nil, nil }
func (f autofillFake) List(context.Context) ([]models.Category, error)             { return nil, nil }
func (f autofillFake) Corrections(context.Context, int) ([]autofill.Correction, error) {
	return nil, nil
}
func (f autofillFake) Ask(context.Context, autofill.Question) (autofill.Answer, error) {
	return autofill.Answer{Fields: autofill.Fields{Name: "Gold Round"}}, f.err
}
func (f autofillFake) Listen(context.Context, []byte, bool) (string, error) { return "for men", f.err }

// TestAutofillAnswers checks each outcome's status and that staff are always told they can go on by hand.
func TestAutofillAnswers(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "a.jpg"), []byte("\xff\xd8\xff\xe0\x00\x10JFIF\x00"), 0o600); err != nil {
		t.Fatal(err)
	}
	const photo = `{"photos":["/uploads/products/a.jpg"]}`
	for _, test := range []struct {
		name    string
		enabled bool
		fake    autofillFake
		body    string
		status  int
		says    string
	}{
		{"works", true, autofillFake{today: 1}, photo, http.StatusOK, `"id":9`},
		{"off", false, autofillFake{}, photo, http.StatusServiceUnavailable, "by hand"},
		{"no photos", true, autofillFake{}, `{}`, http.StatusBadRequest, "1 to 4 photos"},
		{"bad JSON", true, autofillFake{}, `[`, http.StatusBadRequest, "invalid"},
		{"huge body", true, autofillFake{}, `{"photos":["` + strings.Repeat("a", 33<<10) + `"]}`, http.StatusBadRequest, "invalid"},
		{"note only", true, autofillFake{today: 1}, `{"note":"for men"}`, http.StatusOK, `"told":[]`},
		{"daily limit", true, autofillFake{today: 3}, photo, http.StatusTooManyRequests, "by hand"},
		{"busy", true, autofillFake{today: 1, err: autofill.ErrBusy}, photo, http.StatusServiceUnavailable, "by hand"},
		{"failed", true, autofillFake{today: 1, err: autofill.ErrProvider}, photo, http.StatusBadGateway, "by hand"},
	} {
		t.Run(test.name, func(t *testing.T) {
			router := gin.New()
			router.POST("/fill", AutofillHandler{Service: autofill.Service{HasKey: true, Settings: func(context.Context) (bool, int, error) { return test.enabled, 2, nil }, UploadDir: dir, Store: test.fake, Categories: test.fake, Model: test.fake}}.Suggest)
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/fill", strings.NewReader(test.body)))
			if response.Code != test.status || !strings.Contains(response.Body.String(), test.says) {
				t.Fatalf("status %d body %s, want %d with %q", response.Code, response.Body, test.status, test.says)
			}
		})
	}
}

// TestVoiceAnswers checks that a recording comes back as text and that every other upload is refused.
func TestVoiceAnswers(t *testing.T) {
	gin.SetMode(gin.TestMode)
	const wav = "RIFF\x24\x00\x00\x00WAVEfmt "
	for _, test := range []struct {
		name, field, content string
		status               int
		says                 string
	}{
		{"works", "audio", wav, http.StatusOK, `"text":"for men"`},
		{"wrong field", "file", wav, http.StatusBadRequest, "type instead"},
		{"not a recording", "audio", "hello", http.StatusBadRequest, "type instead"},
		{"too long", "audio", wav + strings.Repeat("a", autofill.MaxVoiceBytes+8<<10), http.StatusBadRequest, "type instead"},
	} {
		t.Run(test.name, func(t *testing.T) {
			var body bytes.Buffer
			form := multipart.NewWriter(&body)
			part, err := form.CreateFormFile(test.field, "note.wav")
			if err != nil {
				t.Fatal(err)
			}
			_, _ = part.Write([]byte(test.content))
			_ = form.Close()
			fake := autofillFake{today: 1}
			router := gin.New()
			router.POST("/voice", AutofillHandler{Service: autofill.Service{HasKey: true, Settings: func(context.Context) (bool, int, error) { return true, 2, nil }, Store: fake, Model: fake}}.Voice)
			request := httptest.NewRequest(http.MethodPost, "/voice", &body)
			request.Header.Set("Content-Type", form.FormDataContentType())
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			if response.Code != test.status || !strings.Contains(response.Body.String(), test.says) {
				t.Fatalf("status %d body %s, want %d with %q", response.Code, response.Body, test.status, test.says)
			}
		})
	}
}

// productFake saves any product as number 5 and remembers what it was given and what was learned.
type productFake struct {
	catalog.ProductRepository
	input     catalog.ProductInput
	learnedID int64
	learned   autofill.Fields
	learnErr  error
}

func (f *productFake) Save(_ context.Context, _ int, input catalog.ProductInput) (models.Product, error) {
	f.input = input
	return models.Product{ID: 5, Name: input.Name}, nil
}
func (f *productFake) Learn(_ context.Context, id int64, _ int, final autofill.Fields) error {
	f.learnedID, f.learned = id, final
	return f.learnErr
}

// TestSaveProductByRole proves a moderator's new product is hidden, an unknown role is treated the same, only a new
// product links its suggestion, and a failed lesson never fails the save.
func TestSaveProductByRole(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for _, test := range []struct {
		name, role, method string
		wantActive         bool
		wantSuggestion     int64
		learnErr           error
	}{
		{"owner adds", security.RoleOwner, http.MethodPost, true, 9, nil},
		{"moderator adds", security.RoleModerator, http.MethodPost, false, 9, nil},
		{"no role", "", http.MethodPost, false, 9, nil},
		{"owner edits", security.RoleOwner, http.MethodPut, true, 0, nil},
		{"lesson fails", security.RoleOwner, http.MethodPost, true, 9, context.DeadlineExceeded},
	} {
		t.Run(test.name, func(t *testing.T) {
			fake := &productFake{learnErr: test.learnErr}
			handler := ProductHandler{Service: catalog.ProductService{Repository: fake}, Lessons: fake}
			router := gin.New()
			router.Use(func(c *gin.Context) { c.Set("admin_role", test.role) })
			router.POST("/products/5", handler.CreateProduct)
			router.PUT("/products/:id", handler.UpdateProduct)
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(test.method, "/products/5", strings.NewReader(
				`{"category_id":1,"name":"Midnight Round","price":900,"is_active":true,"expected_stock_quantity":0,"suggestion_id":9}`)))
			if response.Code != http.StatusOK {
				t.Fatalf("status %d: %s", response.Code, response.Body)
			}
			if fake.input.IsActive != test.wantActive || fake.learnedID != test.wantSuggestion || fake.learned.Name != "Midnight Round" {
				t.Fatalf("active %v, suggestion %d, learned %+v", fake.input.IsActive, fake.learnedID, fake.learned)
			}
		})
	}
}
