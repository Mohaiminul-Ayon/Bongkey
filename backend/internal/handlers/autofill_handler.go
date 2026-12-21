package handlers

import (
	"errors"
	"io"
	"net/http"

	"bongkey/backend/internal/autofill"

	"github.com/gin-gonic/gin"
)

// AutofillHandler lets staff fill the product form from photos, notes and voice.
type AutofillHandler struct{ Service autofill.Service }

// Status tells the product form whether to offer autofill at all.
func (h AutofillHandler) Status(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"enabled": h.Service.On(c.Request.Context())})
}

// Suggest returns boxes for photos uploaded before, a note, or both; nothing is saved to the catalog.
func (h AutofillHandler) Suggest(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 32<<10)
	var req autofill.Request
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid product request"})
		return
	}
	suggestion, err := h.Service.Suggest(c.Request.Context(), req)
	if err != nil {
		autofillError(c, err)
		return
	}
	c.JSON(http.StatusOK, suggestion)
}

// Voice writes down one recording (form field "audio"); ?english=1 turns it into English. The recording is not kept.
func (h AutofillHandler) Voice(c *gin.Context) {
	// The form around the recording adds a few hundred bytes.
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, autofill.MaxVoiceBytes+4<<10)
	file, _, err := c.Request.FormFile("audio")
	if err != nil {
		autofillError(c, autofill.ErrVoice)
		return
	}
	defer file.Close()
	wav, err := io.ReadAll(file)
	if err != nil {
		autofillError(c, autofill.ErrVoice)
		return
	}
	text, err := h.Service.Listen(c.Request.Context(), wav, c.Query("english") == "1")
	if err != nil {
		autofillError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"text": text})
}

// autofillError answers a failed request; staff are always told they can go on by hand.
func autofillError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, autofill.ErrOff):
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "AI filling is switched off. Please fill the boxes by hand."})
	case errors.Is(err, autofill.ErrPhotos):
		c.JSON(http.StatusBadRequest, gin.H{"error": "Add 1 to 4 photos uploaded here (12MB together), or write a note."})
	case errors.Is(err, autofill.ErrNote):
		c.JSON(http.StatusBadRequest, gin.H{"error": "The note is too long. Please make it shorter."})
	case errors.Is(err, autofill.ErrVoice):
		c.JSON(http.StatusBadRequest, gin.H{"error": "The recording could not be used. Record up to 2 minutes, or type instead."})
	case errors.Is(err, autofill.ErrDailyLimit):
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "Today's AI limit is reached. Please fill the boxes by hand or try tomorrow."})
	case errors.Is(err, autofill.ErrBusy):
		_ = c.Error(err)
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "The AI is busy. Try again in a minute, or fill the boxes by hand."})
	default:
		// The access log shows this with the request ID; the error never holds the API key.
		_ = c.Error(err)
		c.JSON(http.StatusBadGateway, gin.H{"error": "The AI could not answer. Try again, or fill the boxes by hand."})
	}
}
