package handlers

import (
	"errors"
	"net/http"

	"bongkey/backend/internal/catalog"

	"github.com/gin-gonic/gin"
)

// ShapeHandler serves the shape tiles and lets the owner change a shape's picture.
type ShapeHandler struct{ Service catalog.ShapeService }

// List returns every shape with its picture; public, because the home page shows the tiles.
func (h ShapeHandler) List(c *gin.Context) {
	shapes, err := h.Service.List(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load shapes"})
		return
	}
	c.Header("Cache-Control", catalogCache)
	c.JSON(http.StatusOK, shapes)
}

// SetImage saves one of a shape's pictures (kind "eyeglasses" or "sunglasses") from a small JSON body; an empty
// image_url goes back to the drawing.
func (h ShapeHandler) SetImage(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<10)
	var req struct {
		Kind     string `json:"kind"`
		ImageURL string `json:"image_url"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid shape data"})
		return
	}
	switch err := h.Service.SetImage(c.Request.Context(), c.Param("shape"), catalog.ShapePicture(req.Kind), req.ImageURL); {
	case errors.Is(err, catalog.ErrInvalidShape):
		c.JSON(http.StatusNotFound, gin.H{"error": "shape not found"})
	case errors.Is(err, catalog.ErrInvalidShapeImage):
		c.JSON(http.StatusBadRequest, gin.H{"error": "upload the picture here first"})
	case err != nil:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save the picture"})
	default:
		c.Status(http.StatusNoContent)
	}
}
