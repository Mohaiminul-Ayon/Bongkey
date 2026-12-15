package handlers

import (
	"context"
	"net/http"
	"strconv"

	"bongkey/backend/internal/audit"
	"github.com/gin-gonic/gin"
)

// auditReader is the audit log read used by AuditHandler.
type auditReader interface {
	Recent(ctx context.Context, beforeID int64) ([]audit.Entry, error)
}

// actionReader is the "who did what" read used by AuditHandler.
type actionReader interface {
	Recent(ctx context.Context, beforeID int64) ([]audit.Action, error)
}

// AuditHandler shows the owner what changed and who did it; routes keep it owner-only.
type AuditHandler struct {
	Reader  auditReader
	Actions actionReader
}

// List returns one page of changed values, newest first; ?before=<id> pages back.
func (h AuditHandler) List(c *gin.Context) { auditPage(c, h.Reader.Recent) }

// ListActions returns one page of who did what, newest first; ?before=<id> pages back.
func (h AuditHandler) ListActions(c *gin.Context) { auditPage(c, h.Actions.Recent) }

// auditPage reads the page position and answers with that page.
func auditPage[T any](c *gin.Context, recent func(context.Context, int64) ([]T, error)) {
	c.Header("Cache-Control", "no-store")
	var before int64
	if raw := c.Query("before"); raw != "" {
		parsed, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || parsed <= 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid page"})
			return
		}
		before = parsed
	}
	entries, err := recent(c.Request.Context(), before)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load the audit log"})
		return
	}
	c.JSON(http.StatusOK, entries)
}
