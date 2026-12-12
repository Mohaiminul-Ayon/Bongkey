package handlers

import (
	"errors"
	"net/http"
	"strconv"

	"bongkey/backend/internal/orders"
	"github.com/gin-gonic/gin"
)

// OrderContactHandler serves an order's call history and address corrections; routes put it behind AdminAuth.
type OrderContactHandler struct{ Service orders.ContactService }

// orderID reads the :id path value, answering 400 itself when it is not a positive number.
func (h OrderContactHandler) orderID(c *gin.Context) (int, bool) {
	c.Header("Cache-Control", "no-store")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid order id"})
		return 0, false
	}
	return id, true
}

// Events returns one order's staff history, oldest first.
func (h OrderContactHandler) Events(c *gin.Context) {
	id, ok := h.orderID(c)
	if !ok {
		return
	}
	events, err := h.Service.Events(c.Request.Context(), id)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load the order history"})
		return
	}
	c.JSON(http.StatusOK, events)
}

// RecordCall saves the result of one call to the customer.
func (h OrderContactHandler) RecordCall(c *gin.Context) {
	id, ok := h.orderID(c)
	if !ok {
		return
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1<<10)
	var req struct {
		Result string `json:"result"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "result is required"})
		return
	}
	respondOrderContact(c, h.Service.RecordCall(c.Request.Context(), id, req.Result))
}

// UpdateAddress corrects the delivery phone, address and district before the parcel leaves.
func (h OrderContactHandler) UpdateAddress(c *gin.Context) {
	id, ok := h.orderID(c)
	if !ok {
		return
	}
	// 500 characters of Bangla can be 1500 bytes; 4 KB leaves room for JSON escaping.
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var req struct {
		Phone   string `json:"phone"`
		Address string `json:"address"`
		City    string `json:"city"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid delivery details"})
		return
	}
	respondOrderContact(c, h.Service.UpdateAddress(c.Request.Context(), id, orders.AddressChange{Phone: req.Phone, Address: req.Address, City: req.City}))
}

// respondOrderContact answers a saved change or maps its error to a safe message.
func respondOrderContact(c *gin.Context, err error) {
	switch {
	case errors.Is(err, orders.ErrInvalidCall):
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid call result"})
	case errors.Is(err, orders.ErrInvalidAddress):
		c.JSON(http.StatusBadRequest, gin.H{"error": "enter a Bangladesh mobile number, the address (up to 500 characters) and a district from the list"})
	case errors.Is(err, orders.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "order not found"})
	case errors.Is(err, orders.ErrAddressClosed):
		c.JSON(http.StatusConflict, gin.H{"error": "the parcel already left or the order ended, so the address cannot change"})
	case errors.Is(err, orders.ErrDeliveryZone):
		c.JSON(http.StatusConflict, gin.H{"error": "moving between Dhaka and outside Dhaka changes the delivery charge; cancel this order and place a new one"})
	case err != nil:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save the change"})
	default:
		c.JSON(http.StatusOK, gin.H{"saved": true})
	}
}
