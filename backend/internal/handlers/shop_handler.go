package handlers

import (
	"errors"
	"io"
	"net/http"

	"bongkey/backend/internal/shop"

	"github.com/gin-gonic/gin"
)

// ShopHandler serves the texts and switches the owner edits on the Settings and Home page screens.
type ShopHandler struct{ Service shop.Service }

// Public returns what every shop page may show.
func (h ShopHandler) Public(c *gin.Context) {
	settings, err := h.Service.Public(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load the shop settings"})
		return
	}
	c.JSON(http.StatusOK, settings)
}

// Admin returns every part for the owner's forms.
func (h ShopHandler) Admin(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	settings, err := h.Service.Get(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load the shop settings"})
		return
	}
	c.JSON(http.StatusOK, settings)
}

// Save stores one part and answers with the settings as they now are.
func (h ShopHandler) Save(c *gin.Context) {
	body, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 64<<10))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "the settings could not be read"})
		return
	}
	err = h.Service.Save(c.Request.Context(), c.Param("id"), body)
	var invalid shop.Invalid
	switch {
	case errors.As(err, &invalid):
		c.JSON(http.StatusBadRequest, gin.H{"error": invalid.Error()})
	case errors.Is(err, shop.ErrUnknownPart):
		c.JSON(http.StatusNotFound, gin.H{"error": "unknown settings"})
	case err != nil:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save the shop settings"})
	default:
		h.Admin(c)
	}
}
