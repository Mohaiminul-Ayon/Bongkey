package routes

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"bongkey/backend/internal/config"
	"github.com/gin-gonic/gin"
)

// TestLogWithoutQueryDropsSearchTerms keeps customer phone numbers out of access logs.
func TestLogWithoutQueryDropsSearchTerms(t *testing.T) {
	line := logWithoutQuery(gin.LogFormatterParams{Path: "/api/admin/orders?search=01712345678", Method: http.MethodGet, Keys: map[any]any{"request_id": "abc123"}})
	if strings.Contains(line, "01712345678") || !strings.Contains(line, "/api/admin/orders") || !strings.Contains(line, "abc123") {
		t.Fatalf("log line = %q", line)
	}
}

// TestAdminOrderSearchRequiresLogin rejects a search before any order data is read.
func TestAdminOrderSearchRequiresLogin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	response := httptest.NewRecorder()
	SetupRouter(config.Config{}).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/admin/orders?search=ORD-000001", nil))
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", response.Code)
	}
}

// TestSetupRouterIgnoresForwardedClientIP verifies that untrusted headers cannot spoof the client address.
func TestSetupRouterIgnoresForwardedClientIP(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := SetupRouter(config.Config{})
	router.GET("/test-client-ip", func(c *gin.Context) {
		c.String(http.StatusOK, c.ClientIP())
	})

	request := httptest.NewRequest(http.MethodGet, "/test-client-ip", nil)
	request.RemoteAddr = "192.0.2.10:4567"
	request.Header.Set("X-Forwarded-For", "203.0.113.20")
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)

	if response.Code != http.StatusOK || response.Body.String() != "192.0.2.10" {
		t.Fatalf("client IP = %q, status = %d; want direct peer address", response.Body.String(), response.Code)
	}
}

// TestSetupRouterReadsConfiguredClientIPHeader keeps visitors behind one proxy apart, so they do not share rate limits.
func TestSetupRouterReadsConfiguredClientIPHeader(t *testing.T) {
	gin.SetMode(gin.TestMode)
	for name, tc := range map[string]struct{ setting, want string }{
		"configured": {"CF-Connecting-IP", "203.0.113.20"},
		"not set":    {"", "192.0.2.10"},
	} {
		router := SetupRouter(config.Config{ClientIPHeader: tc.setting})
		router.GET("/test-client-ip", func(c *gin.Context) { c.String(http.StatusOK, c.ClientIP()) })
		request := httptest.NewRequest(http.MethodGet, "/test-client-ip", nil)
		request.RemoteAddr = "192.0.2.10:4567"
		request.Header.Set("CF-Connecting-IP", "203.0.113.20")
		request.Header.Set("X-Forwarded-For", "198.51.100.7, 203.0.113.20")
		response := httptest.NewRecorder()
		router.ServeHTTP(response, request)
		if response.Body.String() != tc.want {
			t.Fatalf("%s: client IP = %q, want %q", name, response.Body.String(), tc.want)
		}
	}
}

// TestDeliverySettingsUpdateRequiresAdmin proves unauthenticated writes stop in middleware.
func TestDeliverySettingsUpdateRequiresAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := SetupRouter(config.Config{})
	request := httptest.NewRequest(http.MethodPut, "/api/admin/delivery-settings", nil)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated delivery update status=%d", response.Code)
	}
}

// TestAdminOrderDetailsRequiresAdmin proves the detail route rejects requests before its reader runs.
func TestAdminOrderDetailsRequiresAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := SetupRouter(config.Config{})
	request := httptest.NewRequest(http.MethodGet, "/api/admin/orders/1", nil)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated order detail status=%d", response.Code)
	}
}

// TestAdminInvoiceRequiresAdmin checks the PDF route's middleware boundary.
func TestAdminInvoiceRequiresAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	response := httptest.NewRecorder()
	SetupRouter(config.Config{}).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/admin/orders/1/invoice.pdf", nil))
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated invoice status=%d", response.Code)
	}
}

// TestGuestInvoiceRouteRequiresProof checks that the registered route denies anonymous reads.
func TestGuestInvoiceRouteRequiresProof(t *testing.T) {
	gin.SetMode(gin.TestMode)
	response := httptest.NewRecorder()
	SetupRouter(config.Config{}).ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/orders/1/invoice.pdf", nil))
	if response.Code != http.StatusNotFound {
		t.Fatalf("anonymous invoice status=%d", response.Code)
	}
}

// TestCreateVariantRequiresAdmin ensures the protected route stops before storage access.
func TestCreateVariantRequiresAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := SetupRouter(config.Config{})
	request := httptest.NewRequest(http.MethodPost, "/api/admin/products/1/variants", nil)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated variant create status=%d", response.Code)
	}
}

// TestPaymentReviewRoutesRequireAdmin proves approval, rejection and settings stop at AdminAuth, and guest
// payment routes answer 404 without the order secret.
func TestPaymentReviewRoutesRequireAdmin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := SetupRouter(config.Config{})
	for _, tc := range []struct {
		method, path string
		want         int
	}{
		{http.MethodGet, "/api/admin/payments", http.StatusUnauthorized},
		{http.MethodPost, "/api/admin/payments/1/approve", http.StatusUnauthorized},
		{http.MethodPost, "/api/admin/payments/1/reject", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/orders/1/payments", http.StatusUnauthorized},
		{http.MethodPut, "/api/admin/payment-methods/bkash", http.StatusUnauthorized},
		{http.MethodPut, "/api/admin/orders/1/tracking", http.StatusUnauthorized},
		{http.MethodPut, "/api/admin/orders/1/email-confirmed", http.StatusUnauthorized},
		{http.MethodPut, "/api/admin/orders/1/note", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/orders/1/events", http.StatusUnauthorized},
		{http.MethodPost, "/api/admin/orders/1/calls", http.StatusUnauthorized},
		{http.MethodPut, "/api/admin/orders/1/address", http.StatusUnauthorized},
		{http.MethodPost, "/api/admin/orders/1/items/1/not-in-stock", http.StatusUnauthorized},
		{http.MethodDelete, "/api/admin/orders/1/items/1/not-in-stock", http.StatusUnauthorized},
		{http.MethodPost, "/api/admin/orders/1/refund", http.StatusUnauthorized},
		{http.MethodPost, "/api/admin/orders", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/courier-cash", http.StatusUnauthorized},
		{http.MethodPost, "/api/admin/courier-cash", http.StatusUnauthorized},
		{http.MethodDelete, "/api/admin/courier-cash/1", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/todo", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/totals", http.StatusUnauthorized},
		{http.MethodPut, "/api/admin/frame-shapes/round", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/best-sellers", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/stock/low", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/products/1/stock-history", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/audit", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/callback-requests", http.StatusUnauthorized},
		{http.MethodPost, "/api/admin/callback-requests/1/done", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/returns", http.StatusUnauthorized},
		{http.MethodPatch, "/api/admin/returns/1", http.StatusUnauthorized},
		{http.MethodPost, "/api/admin/returns/1/refund", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/returns/1/photos/0", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/coupons", http.StatusUnauthorized},
		{http.MethodPost, "/api/admin/coupons", http.StatusUnauthorized},
		{http.MethodPut, "/api/admin/coupons/1", http.StatusUnauthorized},
		{http.MethodDelete, "/api/admin/coupons/1", http.StatusUnauthorized},
		{http.MethodGet, "/api/admin/lens-quotes", http.StatusUnauthorized},
		{http.MethodPost, "/api/admin/lens-quotes", http.StatusUnauthorized},
		{http.MethodPost, "/api/admin/lens-quotes/1/off", http.StatusUnauthorized},
		{http.MethodPost, "/api/orders/1/returns", http.StatusNotFound},
		{http.MethodGet, "/api/orders/1/payments", http.StatusNotFound},
		{http.MethodPost, "/api/orders/1/payments", http.StatusNotFound},
	} {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(tc.method, tc.path, nil))
		if response.Code != tc.want {
			t.Fatalf("%s %s status=%d, want %d", tc.method, tc.path, response.Code, tc.want)
		}
	}
}
