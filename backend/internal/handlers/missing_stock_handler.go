package handlers

import (
	"errors"
	"net/http"
	"strconv"

	"bongkey/backend/internal/orders"
	"github.com/gin-gonic/gin"
)

// MissingStockHandler lets staff report a frame missing from the shelf, bring it back, and record the refund;
// routes put it behind AdminAuth.
type MissingStockHandler struct{ Service orders.MissingStockService }

// MarkMissing puts an order on hold because one of its frames is not on the shelf.
func (h MissingStockHandler) MarkMissing(c *gin.Context) {
	if orderID, itemID, ok := orderLine(c); ok {
		respondMissingStock(c, h.Service.MarkMissing(c.Request.Context(), orderID, itemID))
	}
}

// MarkFound ends the hold for one frame after its stock was corrected.
func (h MissingStockHandler) MarkFound(c *gin.Context) {
	if orderID, itemID, ok := orderLine(c); ok {
		respondMissingStock(c, h.Service.MarkFound(c.Request.Context(), orderID, itemID))
	}
}

// SaveRefund records the reference of money already sent back to the customer.
func (h MissingStockHandler) SaveRefund(c *gin.Context) {
	orderID, err := strconv.Atoi(c.Param("id"))
	if err != nil || orderID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid order id"})
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<10)
	var req struct {
		Reference string `json:"reference"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "enter the refund's bKash TrxID"})
		return
	}
	respondMissingStock(c, h.Service.SaveRefund(c.Request.Context(), orderID, req.Reference))
}

// orderLine reads the :id and :itemId path values, answering 400 itself when one is not a positive number.
func orderLine(c *gin.Context) (int, int, bool) {
	orderID, orderErr := strconv.Atoi(c.Param("id"))
	itemID, itemErr := strconv.Atoi(c.Param("itemId"))
	if orderErr != nil || itemErr != nil || orderID <= 0 || itemID <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid order line"})
		return 0, 0, false
	}
	return orderID, itemID, true
}

// respondMissingStock answers a saved change or maps its error to a safe message.
func respondMissingStock(c *gin.Context, err error) {
	c.Header("Cache-Control", "no-store")
	switch {
	case errors.Is(err, orders.ErrInvalidRefund):
		c.JSON(http.StatusBadRequest, gin.H{"error": "enter the refund's bKash TrxID (up to 60 characters)"})
	case errors.Is(err, orders.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "order not found"})
	case errors.Is(err, orders.ErrMissingClosed):
		c.JSON(http.StatusConflict, gin.H{"error": "the parcel already left or the order ended"})
	case errors.Is(err, orders.ErrNoStockToResend):
		c.JSON(http.StatusConflict, gin.H{"error": "this frame's stock is too low; correct its stock on the product page first"})
	case errors.Is(err, orders.ErrNoRefundDue):
		c.JSON(http.StatusConflict, gin.H{"error": "no refund is waiting on this order; reload the page"})
	case err != nil:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save the change"})
	default:
		c.JSON(http.StatusOK, gin.H{"saved": true})
	}
}
