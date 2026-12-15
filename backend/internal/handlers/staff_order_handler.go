package handlers

import (
	"net/http"
	"strconv"
	"strings"

	"bongkey/backend/internal/middleware"
	"bongkey/backend/internal/orders"
	"github.com/gin-gonic/gin"
)

// staffOrderRequest is the admin "New order" form. Prices are never accepted, only a discount in taka.
type staffOrderRequest struct {
	Source              string `json:"source"`
	CustomerName        string `json:"customer_name"`
	CustomerPhone       string `json:"customer_phone"`
	ShippingAddress     string `json:"shipping_address"`
	City                string `json:"city"`
	DeliveryNote        string `json:"delivery_note"`
	ExpectedDeliveryFee *int   `json:"expected_delivery_fee"`
	PaymentMethod       string `json:"payment_method"`
	CouponCode          string `json:"coupon_code"`
	ExpectedDiscount    *int   `json:"expected_discount"`
	StaffDiscount       int    `json:"staff_discount"`
	DiscountReason      string `json:"discount_reason"`
	Items               []struct {
		ProductID int `json:"product_id"`
		Quantity  int `json:"quantity"`
	} `json:"items"`
}

// CreateStaffOrder places an order staff took by chat or phone, under the same stock, price and payment rules as the
// shop's checkout; the route puts it behind AdminAuth. The answer carries the order's guest token so the form can
// hand in a bKash payment the customer already sent.
func (h CheckoutHandler) CreateStaffOrder(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxOrderJSONBytes)
	var req staffOrderRequest
	// A missing source would make this a website order, so it is refused here.
	if err := c.ShouldBindJSON(&req); err != nil || req.Source == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid order data"})
		return
	}
	items := make([]orders.CheckoutItem, len(req.Items))
	for i, item := range req.Items {
		items[i] = orders.CheckoutItem{ProductID: item.ProductID, Quantity: item.Quantity}
	}
	receipt, err := h.Service.Place(c.Request.Context(), orders.CheckoutRequest{
		IdempotencyKey: c.GetHeader("Idempotency-Key"), Source: req.Source,
		CustomerName: strings.TrimSpace(req.CustomerName), CustomerPhone: req.CustomerPhone,
		ShippingAddress: strings.TrimSpace(req.ShippingAddress), City: req.City, DeliveryNote: strings.TrimSpace(req.DeliveryNote),
		ExpectedDeliveryFee: req.ExpectedDeliveryFee, PaymentMethod: req.PaymentMethod,
		CouponCode: req.CouponCode, ExpectedDiscount: req.ExpectedDiscount,
		StaffDiscount: req.StaffDiscount, DiscountReason: req.DiscountReason, Items: items,
	})
	if err != nil {
		respondCheckoutError(c, err)
		return
	}
	c.Set(middleware.ActionRecordKey, strconv.Itoa(receipt.ID))
	c.JSON(http.StatusCreated, gin.H{"id": receipt.ID, "order_number": receipt.OrderNumber, "total": receipt.Total, "guest_access_token": receipt.GuestAccessToken})
}
