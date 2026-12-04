package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"bongkey/backend/internal/lensquotes"

	"github.com/gin-gonic/gin"
)

type lensQuoteStoreStub struct {
	created []lensquotes.Quote
	quote   lensquotes.Quote
}

// Create records the quote so the test can check what reached storage.
func (s *lensQuoteStoreStub) Create(_ context.Context, q lensquotes.Quote) (lensquotes.Quote, error) {
	s.created = append(s.created, q)
	return q, nil
}
func (s *lensQuoteStoreStub) List(context.Context, int) ([]lensquotes.Quote, error) { return nil, nil }
func (s *lensQuoteStoreStub) SwitchOff(context.Context, int64) error                { return nil }
func (s *lensQuoteStoreStub) ProductID(_ context.Context, slug string) (int, error) {
	if slug == "noor-gold" {
		return 8, nil
	}
	return 0, lensquotes.ErrFrameNotFound
}
func (s *lensQuoteStoreStub) FindByCode(_ context.Context, code string, _ bool) (lensquotes.Quote, error) {
	if code != s.quote.Code {
		return lensquotes.Quote{}, lensquotes.ErrNotFound
	}
	return s.quote, nil
}
func (s *lensQuoteStoreStub) UsedBy(context.Context, int64) (string, error) { return "", nil }
func (s *lensQuoteStoreStub) FitsFrame(_ context.Context, quoteProductID, productID int) (bool, error) {
	return quoteProductID == productID, nil
}

// TestLensQuoteHTTP normalizes the staff phone, keeps the phone out of the public check and names code problems.
func TestLensQuoteHTTP(t *testing.T) {
	gin.SetMode(gin.TestMode)
	store := &lensQuoteStoreStub{quote: lensquotes.Quote{ID: 1, Code: "LQ23456789", Phone: "01712345678", ProductID: 8,
		Description: "-8.50 both, thin", Price: 4500, ExpiresOn: "2999-12-31", Active: true}}
	handler := LensQuoteHandler{Service: lensquotes.Service{Store: store, Limiter: couponLimiterStub{}, KeySecret: "test-secret"}}
	router := gin.New()
	router.POST("/api/admin/lens-quotes", handler.Create)
	router.POST("/api/lens-quotes/check", handler.Check)
	send := func(path, body string) *httptest.ResponseRecorder {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
		return response
	}

	if r := send("/api/admin/lens-quotes", `{"phone":"+880 1712-345678","product_slug":"noor-gold","description":"-8.50 both, thin","price":4500}`); r.Code != http.StatusCreated ||
		len(store.created) != 1 || store.created[0].Phone != "01712345678" || !strings.Contains(r.Body.String(), `"code":"LQ`) {
		t.Fatalf("create: %d %s", r.Code, r.Body)
	}
	if r := send("/api/admin/lens-quotes", `{"phone":"01712345678","product_slug":"gone","description":"-8.50 both, thin","price":4500}`); r.Code != http.StatusBadRequest {
		t.Fatalf("unknown frame: %d", r.Code)
	}
	if r := send("/api/admin/lens-quotes", `{"phone":"01712345678","description":"-8.50 both, thin","price":0}`); r.Code != http.StatusBadRequest || len(store.created) != 1 {
		t.Fatalf("zero price: %d saved=%d", r.Code, len(store.created))
	}

	r := send("/api/lens-quotes/check", `{"code":"lq23456789","product_slug":"noor-gold"}`)
	if r.Code != http.StatusOK || !strings.Contains(r.Body.String(), `"price":4500`) || strings.Contains(r.Body.String(), "01712345678") {
		t.Fatalf("check: %d %s", r.Code, r.Body)
	}
	if r := send("/api/lens-quotes/check", `{"code":"LQ99999999","product_slug":"noor-gold"}`); r.Code != http.StatusNotFound {
		t.Fatalf("unknown code: %d", r.Code)
	}
}
