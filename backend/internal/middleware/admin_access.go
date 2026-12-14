package middleware

import (
	"context"
	"log"
	"net/http"
	"strings"
	"time"

	"bongkey/backend/internal/security"
	"github.com/gin-gonic/gin"
)

// ActionRecordKey lets a handler name the record it created, because a create route has no id in its path.
const ActionRecordKey = "action_record"

// OwnerOnly lets only the owner pass. It runs after AdminAuth, which supplies admin_role, and answers 403 to a
// moderator before the handler runs.
func OwnerOnly() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.GetString("admin_role") != security.RoleOwner {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "only the owner can do this"})
			return
		}
		c.Next()
	}
}

// ActionRecorder stores who made a change.
type ActionRecorder interface {
	Record(ctx context.Context, adminID int64, adminName, action, recordID string) error
}

// RecordActions writes one line for each admin change that succeeded. It runs after AdminAuth, which supplies admin_id
// and admin_name, and never rejects a request: the change is already saved, so a failed write is only logged.
func RecordActions(recorder ActionRecorder) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()
		if c.Request.Method == http.MethodGet || c.Writer.Status() >= http.StatusBadRequest {
			return
		}
		record := c.Param("id")
		if record == "" {
			record = c.GetString(ActionRecordKey)
		}
		// The change is committed, so its line must be written even when the browser has gone away.
		ctx, cancel := context.WithTimeout(context.WithoutCancel(c.Request.Context()), 5*time.Second)
		defer cancel()
		action := c.Request.Method + " " + strings.TrimPrefix(c.FullPath(), "/api/admin")
		if err := recorder.Record(ctx, c.GetInt64("admin_id"), c.GetString("admin_name"), action, record); err != nil {
			log.Printf("admin action not recorded (%s, request %s): %v", action, c.GetString(RequestIDKey), err)
		}
	}
}
