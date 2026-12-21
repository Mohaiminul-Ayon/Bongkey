package routes

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"bongkey/backend/internal/config"
	"bongkey/backend/internal/database"
	"bongkey/backend/internal/security"
	"github.com/gin-gonic/gin"
)

// moderatorRoutes is everything a moderator may reach. A new admin route is owner-only until it is added both to the
// staff group in routes.go and here.
var moderatorRoutes = map[string]bool{
	"GET /me": true, "PUT /password": true, "GET /todo": true,
	"GET /products": true, "GET /products/:id/variants": true, "GET /products/:id/stock-history": true,
	"POST /products": true, "POST /uploads/product-image": true,
	"GET /product-autofill": true, "POST /product-autofill": true, "POST /product-voice": true, "GET /product-presets": true,
	"GET /stock/low": true, "PUT /products/:id/stock": true,
	"GET /orders": true, "POST /orders": true, "GET /orders/:id": true, "GET /orders/:id/invoice.pdf": true,
	"PATCH /orders/:id/status": true, "PUT /orders/:id/tracking": true, "PUT /orders/:id/email-confirmed": true,
	"PUT /orders/:id/note": true, "GET /orders/:id/events": true, "POST /orders/:id/calls": true, "PUT /orders/:id/address": true,
	"POST /orders/:id/items/:itemId/not-in-stock": true, "DELETE /orders/:id/items/:itemId/not-in-stock": true,
	"POST /orders/:id/advance-received": true, "PATCH /orders/:id/items/:itemId/prescription-status": true,
	"PATCH /orders/:id/items/:itemId/lens-price": true, "GET /orders/:id/items/:itemId/prescription": true,
	"POST /orders/:id/items/:itemId/prescription": true,
	"GET /payments": true, "POST /payments/:id/approve": true, "POST /payments/:id/reject": true, "GET /orders/:id/payments": true,
	"GET /callback-requests": true, "POST /callback-requests/:id/done": true,
	"GET /returns": true, "PATCH /returns/:id": true, "GET /returns/:id/photos/:index": true,
	"GET /lens-quotes": true, "POST /lens-quotes": true, "POST /lens-quotes/:id/off": true,
}

// accountConn is a fake database that knows one account and fails every other statement.
type accountConn struct{ role string }

func (c accountConn) Connect(context.Context) (driver.Conn, error) { return c, nil }
func (c accountConn) Driver() driver.Driver                        { return nil }
func (c accountConn) Prepare(string) (driver.Stmt, error)          { return nil, errors.New("not in this test") }
func (c accountConn) Close() error                                 { return nil }
func (c accountConn) Begin() (driver.Tx, error)                    { return nil, errors.New("not in this test") }

// QueryContext answers only the session check.
func (c accountConn) QueryContext(_ context.Context, query string, _ []driver.NamedValue) (driver.Rows, error) {
	if !strings.Contains(query, "FROM admins WHERE id") {
		return nil, errors.New("not in this test")
	}
	return &accountRow{role: c.role}, nil
}

// accountRow is that account's single row.
type accountRow struct {
	role string
	done bool
}

func (r *accountRow) Columns() []string { return []string{"id", "name", "email", "role", "valid_from"} }
func (r *accountRow) Close() error      { return nil }
func (r *accountRow) Next(values []driver.Value) error {
	if r.done {
		return io.EOF
	}
	r.done = true
	values[0], values[1], values[2], values[3], values[4] = int64(5), "Arman", "arman@example.test", r.role, time.Time{}
	return nil
}

// TestModeratorReachesOnlyListedRoutes walks every registered admin route, so a forgotten guard cannot slip in.
func TestModeratorReachesOnlyListedRoutes(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previous := database.DB
	t.Cleanup(func() { database.DB = previous })
	const secret = "synthetic-test-secret-at-least-thirty-two-characters"
	for _, role := range []string{security.RoleModerator, security.RoleOwner} {
		database.DB = sql.OpenDB(accountConn{role: role})
		router := SetupRouter(config.Config{JWTSecret: secret})
		token, err := security.IssueAdminToken(secret, 5, role)
		if err != nil {
			t.Fatal(err)
		}
		seen := 0
		for _, route := range router.Routes() {
			name, ok := strings.CutPrefix(route.Path, "/api/admin")
			if !ok || name == "/login" || name == "/accept-invite" || name == "/reset-password" {
				continue
			}
			name = route.Method + " " + name
			request := httptest.NewRequest(route.Method, strings.NewReplacer(":itemId", "1", ":id", "1", ":index", "0", ":code", "bkash", ":shape", "round").Replace(route.Path), nil)
			request.Header.Set("Authorization", "Bearer "+token)
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			if response.Code == http.StatusUnauthorized {
				t.Fatalf("%s: %s session was not accepted", name, role)
			}
			allowed := role == security.RoleOwner || moderatorRoutes[name]
			if (response.Code != http.StatusForbidden) != allowed {
				t.Errorf("%s as %s: status %d, allowed should be %v", name, role, response.Code, allowed)
			}
			if moderatorRoutes[name] {
				seen++
			}
		}
		if seen != len(moderatorRoutes) {
			t.Fatalf("found %d of %d listed routes; the list names a route that no longer exists", seen, len(moderatorRoutes))
		}
		_ = database.DB.Close()
	}
}
