package handlers

import (
	"errors"
	"net/http"
	"strconv"
	"time"

	"bongkey/backend/internal/couriercash"
	"github.com/gin-gonic/gin"
)

// CourierCashHandler lets staff see the cash couriers hold and record their payouts; routes put it behind AdminAuth.
type CourierCashHandler struct{ Service couriercash.Service }

// Overview returns the owed orders and the latest payouts.
func (h CourierCashHandler) Overview(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	owed, err := h.Service.Owed(c.Request.Context())
	if err != nil {
		respondCourierCash(c, err)
		return
	}
	payouts, err := h.Service.Recent(c.Request.Context())
	if err != nil {
		respondCourierCash(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"owed": owed, "payouts": payouts})
}

// Record saves one courier payout for the chosen orders.
func (h CourierCashHandler) Record(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 8<<10)
	var req struct {
		OrderIDs []int  `json:"order_ids"`
		Received *int   `json:"received"`
		Note     string `json:"note"`
		// PaidOn is the day the money arrived (YYYY-MM-DD, Bangladesh time).
		PaidOn string `json:"paid_on"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Received == nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "choose the orders and enter the amount received"})
		return
	}
	paidOn, err := time.ParseInLocation("2006-01-02", req.PaidOn, time.FixedZone("Asia/Dhaka", 6*60*60))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid payout date"})
		return
	}
	respondCourierCash(c, h.Service.Record(c.Request.Context(), couriercash.NewPayout{OrderIDs: req.OrderIDs, Received: *req.Received, Note: req.Note, PaidOn: paidOn}))
}

// Remove undoes a payout typed by mistake.
func (h CourierCashHandler) Remove(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid payout id"})
		return
	}
	respondCourierCash(c, h.Service.Remove(c.Request.Context(), id))
}

// respondCourierCash answers a saved change or maps its error without exposing database details.
func respondCourierCash(c *gin.Context, err error) {
	c.Header("Cache-Control", "no-store")
	switch {
	case errors.Is(err, couriercash.ErrInvalidPayout):
		c.JSON(http.StatusBadRequest, gin.H{"error": "choose at least one order, a whole amount, a note under 200 characters and a date that is not in the future"})
	case errors.Is(err, couriercash.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "payout not found"})
	case errors.Is(err, couriercash.ErrNotOwed):
		c.JSON(http.StatusConflict, gin.H{"error": "one of these orders is already settled; reload and retry"})
	case errors.Is(err, couriercash.ErrTooMuch):
		c.JSON(http.StatusConflict, gin.H{"error": "that is more than the courier collected for these orders"})
	case err != nil:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load or save courier cash"})
	default:
		c.JSON(http.StatusOK, gin.H{"saved": true})
	}
}
