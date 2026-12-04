package handlers

import (
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"bongkey/backend/internal/coupons"

	"github.com/gin-gonic/gin"
)

// CouponHandler maps the admin coupon pages and the checkout "Apply" check to HTTP.
type CouponHandler struct{ Service coupons.Service }

// couponRequest lists the only fields an admin may write; the ID comes from the URL and Used is never accepted.
type couponRequest struct {
	Code          string `json:"code"`
	Kind          string `json:"kind"`
	Value         int    `json:"value"`
	MaxDiscount   int    `json:"max_discount"`
	MinSubtotal   int    `json:"min_subtotal"`
	StartsOn      string `json:"starts_on"`
	EndsOn        string `json:"ends_on"`
	UsageLimit    int    `json:"usage_limit"`
	PerPhoneLimit int    `json:"per_phone_limit"`
	Active        bool   `json:"active"`
}

// coupon converts the request into the domain value.
func (r couponRequest) coupon(id int) coupons.Coupon {
	return coupons.Coupon{ID: id, Code: r.Code, Kind: r.Kind, Value: r.Value, MaxDiscount: r.MaxDiscount, MinSubtotal: r.MinSubtotal,
		StartsOn: r.StartsOn, EndsOn: r.EndsOn, UsageLimit: r.UsageLimit, PerPhoneLimit: r.PerPhoneLimit, Active: r.Active}
}

// AdminList returns every coupon with its use count.
func (h CouponHandler) AdminList(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	list, err := h.Service.List(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load coupons"})
		return
	}
	c.JSON(http.StatusOK, list)
}

// Create saves a new coupon.
func (h CouponHandler) Create(c *gin.Context) {
	req, ok := readCouponRequest(c)
	if !ok {
		return
	}
	saved, err := h.Service.Create(c.Request.Context(), req.coupon(0))
	respondCouponSave(c, http.StatusCreated, saved, err)
}

// Update saves changes to one coupon; orders already placed keep their discount.
func (h CouponHandler) Update(c *gin.Context) {
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "coupon not found"})
		return
	}
	req, ok := readCouponRequest(c)
	if !ok {
		return
	}
	saved, err := h.Service.Update(c.Request.Context(), req.coupon(id))
	respondCouponSave(c, http.StatusOK, saved, err)
}

// Delete removes a coupon no order has used.
func (h CouponHandler) Delete(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	id, err := strconv.Atoi(c.Param("id"))
	if err != nil || id <= 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "coupon not found"})
		return
	}
	switch err := h.Service.Delete(c.Request.Context(), id); {
	case err == nil:
		c.Status(http.StatusNoContent)
	case errors.Is(err, coupons.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "coupon not found"})
	case errors.Is(err, coupons.ErrInUse):
		c.JSON(http.StatusConflict, gin.H{"error": "orders already used this coupon; switch it off instead"})
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not delete coupon"})
	}
}

type couponCheckRequest struct {
	Code     string `json:"code"`
	Subtotal int    `json:"subtotal"`
}

// Check previews a code's discount for the checkout page. The order itself is priced again on the server.
func (h CouponHandler) Check(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1024)
	var req couponCheckRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "enter a coupon code"})
		return
	}
	coupon, discount, err := h.Service.Check(c.Request.Context(), req.Code, req.Subtotal, c.ClientIP())
	if err != nil {
		status, message, known := couponProblem(err)
		if !known {
			status, message = http.StatusServiceUnavailable, "coupons are unavailable right now"
		}
		c.JSON(status, gin.H{"error": message})
		return
	}
	c.JSON(http.StatusOK, gin.H{"code": coupon.Code, "discount": discount})
}

// couponProblem is the customer-facing status and message for a coupon that cannot be used; known is false for
// other errors. Checkout shares it, so "Apply" and placing the order explain a problem in the same words.
func couponProblem(err error) (status int, message string, known bool) {
	var minimum coupons.MinimumError
	switch {
	case errors.As(err, &minimum):
		return http.StatusConflict, fmt.Sprintf("this coupon needs products worth at least ৳%d", minimum.Min), true
	case errors.Is(err, coupons.ErrNotFound):
		return http.StatusNotFound, "this coupon code is not valid", true
	case errors.Is(err, coupons.ErrNotStarted):
		return http.StatusConflict, "this coupon has not started yet", true
	case errors.Is(err, coupons.ErrExpired):
		return http.StatusConflict, "this coupon has expired", true
	case errors.Is(err, coupons.ErrUsedUp):
		return http.StatusConflict, "this coupon has been fully used", true
	case errors.Is(err, coupons.ErrAlreadyUsed):
		return http.StatusConflict, "this phone number has already used this coupon", true
	case errors.Is(err, coupons.ErrLimited):
		return http.StatusTooManyRequests, "too many coupon tries; please wait 15 minutes", true
	}
	return 0, "", false
}

// readCouponRequest binds a bounded admin coupon body, answering 400 itself on failure.
func readCouponRequest(c *gin.Context) (couponRequest, bool) {
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2048)
	var req couponRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid coupon data"})
		return req, false
	}
	return req, true
}

// respondCouponSave maps a create or update result.
func respondCouponSave(c *gin.Context, status int, saved coupons.Coupon, err error) {
	switch {
	case err == nil:
		c.JSON(status, saved)
	case errors.Is(err, coupons.ErrInvalid):
		c.JSON(http.StatusBadRequest, gin.H{"error": "check the coupon: code of 3-20 letters, digits or -, percent 1-100 or a taka amount, and an end date on or after the start date"})
	case errors.Is(err, coupons.ErrDuplicateCode):
		c.JSON(http.StatusConflict, gin.H{"error": "another coupon already uses this code"})
	case errors.Is(err, coupons.ErrNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "coupon not found"})
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not save coupon"})
	}
}
