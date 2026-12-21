package handlers

import (
	"errors"
	"net/http"

	"bongkey/backend/internal/catalog"

	"github.com/gin-gonic/gin"
)

// PresetHandler maps product preset requests to the catalog.
type PresetHandler struct{ Service catalog.PresetService }

// List returns the presets for the product form.
func (h PresetHandler) List(c *gin.Context) {
	presets, err := h.Service.List(c.Request.Context())
	if err != nil {
		_ = c.Error(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load presets"})
		return
	}
	c.JSON(http.StatusOK, presets)
}

// Save adds a preset or replaces the one with the same name, and returns the new list.
func (h PresetHandler) Save(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var req catalog.Preset
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid preset"})
		return
	}
	err := h.Service.Save(c.Request.Context(), req.Name, req.Boxes)
	if errors.Is(err, catalog.ErrInvalidPreset) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "Give the preset a name of up to 60 letters."})
		return
	}
	if err != nil {
		_ = c.Error(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save the preset"})
		return
	}
	h.List(c)
}

// Delete removes one preset and returns the new list.
func (h PresetHandler) Delete(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	if err := h.Service.Delete(c.Request.Context(), id); err != nil {
		_ = c.Error(err)
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not delete the preset"})
		return
	}
	h.List(c)
}
