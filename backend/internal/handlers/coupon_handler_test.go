package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"bongkey/backend/internal/coupons"

	"github.com/gin-gonic/gin"
)

type couponStoreStub struct {
	saved   int
	coupon  coupons.Coupon
	saveErr error
	delErr  error
}

func (s *couponStoreStub) List(context.Context) ([]coupons.Coupon, error) { return nil, nil }

// Create counts saves so tests can prove rejected input never reaches storage.
func (s *couponStoreStub) Create(_ context.Context, c coupons.Coupon) (coupons.Coupon, error) {
	s.saved++
	return c, s.saveErr
}

func (s *couponStoreStub) Update(_ context.Context, c coupons.Coupon) (coupons.Coupon, error) {
	s.saved++
	return c, s.saveErr
}

func (s *couponStoreStub) Delete(context.Context, int) error { return s.delErr }

func (s *couponStoreStub) FindByCode(_ context.Context, code string, _ bool) (coupons.Coupon, error) {
	if code != s.coupon.Code {
		return coupons.Coupon{}, coupons.ErrNotFound
	}
	return s.coupon, nil
}

func (s *couponStoreStub) Usage(context.Context, int, string) (int, int, error) { return 0, 0, nil }

type couponLimiterStub struct{}

func (couponLimiterStub) Count(context.Context, string) (int, error) { return 1, nil }

// TestCouponHTTP maps admin input and customer checks to safe statuses and plain messages.
func TestCouponHTTP(t *testing.T) {
	gin.SetMode(gin.TestMode)
	store := &couponStoreStub{coupon: coupons.Coupon{ID: 1, Code: "EID10", Kind: coupons.KindPercent, Value: 10, MinSubtotal: 2000,
		StartsOn: "2000-01-01", EndsOn: "2999-12-31", Active: true}}
	handler := CouponHandler{Service: coupons.Service{Store: store, Limiter: couponLimiterStub{}, KeySecret: "test-secret"}}
	router := gin.New()
	router.POST("/api/admin/coupons", handler.Create)
	router.DELETE("/api/admin/coupons/:id", handler.Delete)
	router.POST("/api/coupons/check", handler.Check)
	send := func(method, path, body string) *httptest.ResponseRecorder {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(method, path, strings.NewReader(body)))
		return response
	}
	valid := `{"code":"eid10","kind":"percent","value":10,"starts_on":"2027-04-01","ends_on":"2027-04-10","active":true}`

	if r := send(http.MethodPost, "/api/admin/coupons", strings.Replace(valid, `"value":10`, `"value":150`, 1)); r.Code != http.StatusBadRequest || store.saved != 0 {
		t.Fatalf("150 percent: %d saved=%d", r.Code, store.saved)
	}
	if r := send(http.MethodPost, "/api/admin/coupons", valid); r.Code != http.StatusCreated || !strings.Contains(r.Body.String(), `"code":"EID10"`) {
		t.Fatalf("create: %d %s", r.Code, r.Body)
	}
	store.saveErr = coupons.ErrDuplicateCode
	if r := send(http.MethodPost, "/api/admin/coupons", valid); r.Code != http.StatusConflict {
		t.Fatalf("duplicate: %d", r.Code)
	}
	store.delErr = coupons.ErrInUse
	if r := send(http.MethodDelete, "/api/admin/coupons/1", ""); r.Code != http.StatusConflict || !strings.Contains(r.Body.String(), "switch it off") {
		t.Fatalf("delete used coupon: %d %s", r.Code, r.Body)
	}

	if r := send(http.MethodPost, "/api/coupons/check", `{"code":"eid10","subtotal":2500}`); r.Code != http.StatusOK || !strings.Contains(r.Body.String(), `"discount":250`) {
		t.Fatalf("check: %d %s", r.Code, r.Body)
	}
	if r := send(http.MethodPost, "/api/coupons/check", `{"code":"eid10","subtotal":1500}`); r.Code != http.StatusConflict || !strings.Contains(r.Body.String(), "2000") {
		t.Fatalf("below minimum: %d %s", r.Code, r.Body)
	}
	if r := send(http.MethodPost, "/api/coupons/check", `{"code":"WRONG1","subtotal":2500}`); r.Code != http.StatusNotFound {
		t.Fatalf("unknown code: %d", r.Code)
	}
}
