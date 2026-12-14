package middleware

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

// actionList collects recorded lines and can fail like an unreachable database.
type actionList struct {
	lines []string
	err   error
}

// Record keeps one line as text.
func (l *actionList) Record(_ context.Context, id int64, name, action, record string) error {
	l.lines = append(l.lines, fmt.Sprintf("%d %s: %s #%s", id, name, action, record))
	return l.err
}

// TestRecordActions records successful changes only, uses the id a create handler supplies, and never fails a request.
func TestRecordActions(t *testing.T) {
	gin.SetMode(gin.TestMode)
	list := &actionList{err: errors.New("database is down")}
	router := gin.New()
	admin := router.Group("/api/admin", func(c *gin.Context) { c.Set("admin_id", int64(5)); c.Set("admin_name", "Arman") }, RecordActions(list))
	admin.GET("/orders/:id", func(c *gin.Context) { c.Status(http.StatusOK) })
	admin.PUT("/orders/:id/note", func(c *gin.Context) { c.Status(http.StatusOK) })
	admin.PATCH("/orders/:id/status", func(c *gin.Context) { c.Status(http.StatusConflict) })
	admin.POST("/orders", func(c *gin.Context) { c.Set(ActionRecordKey, "34"); c.Status(http.StatusCreated) })
	for _, call := range [][2]string{{"GET", "/orders/9"}, {"PUT", "/orders/9/note"}, {"PATCH", "/orders/9/status"}, {"POST", "/orders"}} {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(call[0], "/api/admin"+call[1], nil))
		if response.Code >= http.StatusInternalServerError {
			t.Fatalf("%v failed because recording failed: %d", call, response.Code)
		}
	}
	want := []string{"5 Arman: PUT /orders/:id/note #9", "5 Arman: POST /orders #34"}
	if fmt.Sprint(list.lines) != fmt.Sprint(want) {
		t.Fatalf("recorded %q, want %q", list.lines, want)
	}
}
