package handlers

import (
	"errors"
	"net/http"

	"bongkey/backend/internal/assistant"

	"github.com/gin-gonic/gin"
)

// AssistantHandler lets the shop pages check and start the voice assistant.
type AssistantHandler struct{ Service assistant.Service }

// Status tells the shop pages whether to show the assistant at all.
func (h AssistantHandler) Status(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"enabled": h.Service.On(c.Request.Context())})
}

// Start returns a single-use Gemini token for one conversation. The token is a secret for that one browser, so
// the reply must never be cached.
func (h AssistantHandler) Start(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	session, err := h.Service.Start(c.Request.Context(), c.ClientIP())
	switch {
	case err == nil:
		c.JSON(http.StatusOK, session)
	case errors.Is(err, assistant.ErrOff):
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "The assistant is not available right now."})
	case errors.Is(err, assistant.ErrLimited):
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "Too many conversations. Please wait 15 minutes or message us on WhatsApp."})
	case errors.Is(err, assistant.ErrDailyLimit):
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "The assistant is busy today. Please message us on WhatsApp."})
	default:
		// The access log shows this with the request ID; the error never holds the API key or the token.
		_ = c.Error(err)
		c.JSON(http.StatusBadGateway, gin.H{"error": "Could not start the assistant. Please try again."})
	}
}
