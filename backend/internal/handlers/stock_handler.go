package handlers

import (
	"errors"
	"net/http"
	"strconv"

	"bongkey/backend/internal/catalog"
	"github.com/gin-gonic/gin"
)

// StockHandler changes stock by hand and serves the low-stock list and stock history; routes put it behind AdminAuth.
type StockHandler struct{ Service catalog.StockService }

// SetStock saves one item's counted stock; it accepts no other product field.
func (h StockHandler) SetStock(c *gin.Context) {
	id, ok := productID(c)
	if !ok {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var req struct {
		Stock    *int `json:"stock_quantity"`
		Expected *int `json:"expected_stock_quantity"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Stock == nil || req.Expected == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "stock must be a whole number"})
		return
	}
	if err := h.Service.SetStock(c.Request.Context(), id, *req.Stock, *req.Expected); err != nil {
		productError(c, err, "could not save the stock")
		return
	}
	c.JSON(http.StatusOK, gin.H{"stock_quantity": *req.Stock})
}

// LowStock lists items at or below their alert level.
func (h StockHandler) LowStock(c *gin.Context) {
	items, err := h.Service.LowStock(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load low stock"})
		return
	}
	c.JSON(http.StatusOK, items)
}

// History lists one item's stock changes.
func (h StockHandler) History(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	changes, err := h.Service.History(c.Request.Context(), id)
	if errors.Is(err, catalog.ErrNotFound) {
		c.JSON(http.StatusNotFound, gin.H{"error": "product not found"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load stock history"})
		return
	}
	c.JSON(http.StatusOK, changes)
}
