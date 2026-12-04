package handlers

import (
	"errors"
	"net/http"
	"strconv"

	"bongkey/backend/internal/lensquotes"
	"bongkey/backend/internal/orders"

	"github.com/gin-gonic/gin"
)

// LensQuoteHandler maps the staff lens quote form and the lens panel's code check to HTTP.
type LensQuoteHandler struct{ Service lensquotes.Service }

// AdminList returns the newest lens quotes with their frame and the order that used them.
func (h LensQuoteHandler) AdminList(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	list, err := h.Service.List(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load lens quotes"})
		return
	}
	c.JSON(http.StatusOK, list)
}

// Create saves a new quote and returns it with its code. Only phone, product_slug, description, price and
// expires_on are read; the code is generated on the server.
func (h LensQuoteHandler) Create(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var req struct {
		Phone       string `json:"phone"`
		ProductSlug string `json:"product_slug"`
		Description string `json:"description"`
		Price       int    `json:"price"`
		ExpiresOn   string `json:"expires_on"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid lens quote data"})
		return
	}
	// The phone is normalized the same way checkout normalizes the order's phone, so the two compare equal.
	quote := lensquotes.Quote{Phone: orders.NormalizeMobile(req.Phone), Description: req.Description, Price: req.Price, ExpiresOn: req.ExpiresOn}
	saved, err := h.Service.Create(c.Request.Context(), quote, req.ProductSlug)
	switch {
	case err == nil:
		c.JSON(http.StatusCreated, saved)
	case errors.Is(err, lensquotes.ErrInvalid):
		c.JSON(http.StatusBadRequest, gin.H{"error": "check the quote: a Bangladesh mobile (01XXXXXXXXX), 5-500 characters describing the lens, a price of at least ৳1, and a last day within 60 days"})
	case errors.Is(err, lensquotes.ErrFrameNotFound):
		c.JSON(http.StatusBadRequest, gin.H{"error": "no frame has that link name; copy it from the product page address or leave it empty for any frame"})
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save the lens quote"})
	}
}

// SwitchOff stops a quote from being used; an order already placed with it is unchanged.
func (h LensQuoteHandler) SwitchOff(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "lens quote not found"})
		return
	}
	switch err := h.Service.SwitchOff(c.Request.Context(), id); {
	case err == nil:
		c.Status(http.StatusNoContent)
	case errors.Is(err, lensquotes.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "lens quote not found"})
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not switch the lens quote off"})
	}
}

// Check shows the lens and price behind a code for the frame in the lens panel. The order is checked again at checkout.
func (h LensQuoteHandler) Check(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1024)
	var req struct {
		Code        string `json:"code"`
		ProductSlug string `json:"product_slug"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "enter your lens code"})
		return
	}
	quote, err := h.Service.Check(c.Request.Context(), req.Code, req.ProductSlug, c.ClientIP())
	if err != nil {
		status, message, known := lensQuoteProblem(err)
		if !known {
			status, message = http.StatusServiceUnavailable, "lens codes are unavailable right now"
		}
		c.JSON(status, gin.H{"error": message})
		return
	}
	// The phone stays private: whoever holds the code learns only the lens and its price.
	c.JSON(http.StatusOK, gin.H{"code": quote.Code, "description": quote.Description, "price": quote.Price})
}

// lensQuoteProblem is the customer-facing status and message for a lens code that cannot be used; known is false
// for other errors. Checkout shares it, so the lens panel and placing the order explain a problem in the same words.
func lensQuoteProblem(err error) (status int, message string, known bool) {
	switch {
	case errors.Is(err, lensquotes.ErrNotFound):
		return http.StatusNotFound, "this lens code is not valid; check it or ask us on WhatsApp", true
	case errors.Is(err, lensquotes.ErrExpired):
		return http.StatusConflict, "this lens code has expired; ask us for a new one", true
	case errors.Is(err, lensquotes.ErrUsed):
		return http.StatusConflict, "this lens code was already used for an order", true
	case errors.Is(err, lensquotes.ErrWrongFrame):
		return http.StatusConflict, "this lens code is for a different frame", true
	case errors.Is(err, lensquotes.ErrWrongPhone):
		return http.StatusConflict, "this lens code was made for a different mobile number; use the number you gave us", true
	case errors.Is(err, lensquotes.ErrLimited):
		return http.StatusTooManyRequests, "too many code tries; please wait 15 minutes", true
	}
	return 0, "", false
}
