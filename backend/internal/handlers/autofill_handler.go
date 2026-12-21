package handlers

import (
	"errors"
	"net/http"

	"bongkey/backend/internal/autofill"

	"github.com/gin-gonic/gin"
)

// AutofillHandler lets staff fill the product form from photos.
type AutofillHandler struct{ Service autofill.Service }

// Status tells the product form whether to offer autofill at all.
func (h AutofillHandler) Status(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"enabled": h.Service.On(c.Request.Context())})
}

// Suggest returns boxes for photos uploaded before; nothing is saved to the catalog.
func (h AutofillHandler) Suggest(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var req struct {
		Photos []string `json:"photos"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid photo list"})
		return
	}
	suggestion, err := h.Service.Suggest(c.Request.Context(), req.Photos)
	switch {
	case err == nil:
		c.JSON(http.StatusOK, suggestion)
	case errors.Is(err, autofill.ErrOff):
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "AI filling is switched off. Please fill the boxes by hand."})
	case errors.Is(err, autofill.ErrPhotos):
		c.JSON(http.StatusBadRequest, gin.H{"error": "The AI reads 1 to 4 photos uploaded here, 12MB together."})
	case errors.Is(err, autofill.ErrDailyLimit):
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "Today's AI limit is reached. Please fill the boxes by hand or try tomorrow."})
	case errors.Is(err, autofill.ErrBusy):
		_ = c.Error(err)
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "The AI is busy. Try again in a minute, or fill the boxes by hand."})
	default:
		// The access log shows this with the request ID; the error never holds the API key.
		_ = c.Error(err)
		c.JSON(http.StatusBadGateway, gin.H{"error": "The AI could not read the photos. Try again, or fill the boxes by hand."})
	}
}
