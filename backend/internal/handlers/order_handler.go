package handlers

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"strings"

	"bongkey/backend/internal/customers"
	"bongkey/backend/internal/database"
	"bongkey/backend/internal/lens"
	"bongkey/backend/internal/orders"

	"github.com/gin-gonic/gin"
)

// maxOrderJSONBytes bounds the order details; files are bounded separately.
const maxOrderJSONBytes = 64 << 10

// maxCheckoutBodyBytes allows the order details plus the most prescription files one checkout accepts.
const maxCheckoutBodyBytes = maxOrderJSONBytes + 5*(lens.MaxPrescriptionBytes+4<<10)

type orderRequest struct {
	CustomerName        string             `json:"customer_name"`
	CustomerPhone       string             `json:"customer_phone"`
	CustomerEmail       string             `json:"customer_email"`
	EmailProof          string             `json:"email_proof"`
	ShippingAddress     string             `json:"shipping_address"`
	City                string             `json:"city"`
	DeliveryNote        string             `json:"delivery_note"`
	ExpectedDeliveryFee *int               `json:"expected_delivery_fee"`
	PaymentMethod       string             `json:"payment_method"`
	CouponCode          string             `json:"coupon_code"`
	ExpectedDiscount    *int               `json:"expected_discount"`
	Items               []orderItemRequest `json:"items"`
	// Website is a hidden honeypot field people never see; FillMS is how long the form was open.
	Website string `json:"website"`
	FillMS  int    `json:"fill_ms"`
}

// minFillMS is faster than a person can fill in the checkout form.
const minFillMS = 3000

// botSigns reads the two transport-level bot signs. A missing fill time (old pages, API clients) counts as fast.
func botSigns(req orderRequest) (honeypot, fast bool) {
	return strings.TrimSpace(req.Website) != "", req.FillMS < minFillMS
}

type orderItemRequest struct {
	ProductID     int    `json:"product_id"`
	Quantity      int    `json:"quantity"`
	LensOption    string `json:"lens_option"`
	LensKind      string `json:"lens_kind"`
	LensPackageID int    `json:"lens_package_id"`
	LensPower     string `json:"lens_power"`
	SPHRight      *int   `json:"sph_right"`
	SPHLeft       *int   `json:"sph_left"`
	LensQuoteCode string `json:"lens_quote_code"`
}

// CheckoutHandler maps order input and checkout decisions to HTTP.
type CheckoutHandler struct {
	Service orders.CheckoutService
}

// CreateOrder places an order. Frame-only carts send JSON; carts with prescriptions send multipart
// with the JSON in an "order" field and each file as "prescription_<item index>".
func (h CheckoutHandler) CreateOrder(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	if !database.Ready() {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "database is not connected"})
		return
	}
	req, files, err := readOrderRequest(c)
	if errors.Is(err, lens.ErrInvalidPrescription) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "each prescription must be a clear PDF, JPG, PNG or HEIC file up to 5 MB"})
		return
	}
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid order data"})
		return
	}
	if req.CustomerName == "" || req.CustomerPhone == "" || req.ShippingAddress == "" || req.City == "" || len(req.Items) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "customer details and cart items are required"})
		return
	}
	idempotencyKey := c.GetHeader("Idempotency-Key")
	if !orders.ValidIdempotencyKey(idempotencyKey) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "valid idempotency key is required"})
		return
	}
	// Both signs together are a bot: answer as if it worked, so it learns nothing, and save nothing. The honeypot
	// alone may be a browser autofilling the hidden field, so the person is asked to try again instead of being
	// silently dropped. Speed alone is saved as a red flag for staff, because a fast person must not lose the order.
	honeypot, fast := botSigns(req)
	if honeypot && fast {
		log.Printf("checkout: bot submission dropped")
		c.JSON(http.StatusOK, gin.H{"received": true})
		return
	}
	if honeypot {
		c.JSON(http.StatusBadRequest, gin.H{"error": "something went wrong; please try again or message us on WhatsApp"})
		return
	}
	items := make([]orders.CheckoutItem, len(req.Items))
	for i, item := range req.Items {
		items[i] = orders.CheckoutItem{
			ProductID: item.ProductID, Quantity: item.Quantity, LensOption: item.LensOption,
			LensKind: item.LensKind, LensPackageID: item.LensPackageID, LensPower: item.LensPower,
			SPHRight: item.SPHRight, SPHLeft: item.SPHLeft, LensQuoteCode: item.LensQuoteCode, Prescription: files[i],
		}
	}
	// OptionalCustomer sets "customer" only for a verified session; a guest has none and gets ID 0.
	var customerID int64
	if customer, ok := c.Get("customer"); ok {
		customerID = customer.(customers.Customer).ID
	}
	receipt, err := h.Service.Place(c.Request.Context(), orders.CheckoutRequest{
		IdempotencyKey: idempotencyKey, CustomerID: customerID,
		CustomerName: req.CustomerName, CustomerPhone: req.CustomerPhone,
		CustomerEmail: req.CustomerEmail, EmailProof: req.EmailProof, ShippingAddress: req.ShippingAddress,
		City: req.City, DeliveryNote: req.DeliveryNote,
		ExpectedDeliveryFee: req.ExpectedDeliveryFee, PaymentMethod: req.PaymentMethod, Items: items,
		CouponCode: req.CouponCode, ExpectedDiscount: req.ExpectedDiscount,
		ClientIP: c.ClientIP(), FastSubmit: fast,
	})
	if err != nil {
		respondCheckoutError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"id": receipt.ID, "order_number": receipt.OrderNumber,
		"invoice_number": receipt.InvoiceNumber,
		"customer_name":  req.CustomerName, "customer_phone": req.CustomerPhone,
		"shipping_address": req.ShippingAddress, "city": req.City,
		"subtotal": receipt.Subtotal, "discount": receipt.Discount, "delivery_fee": receipt.DeliveryFee,
		"total": receipt.Total, "payment_method": receipt.PaymentMethod,
		"order_status": "pending", "guest_access_token": receipt.GuestAccessToken,
	})
}

// respondCheckoutError maps a refused order to a safe message, for the shop's checkout and for staff orders.
func respondCheckoutError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, orders.ErrInvalidCheckout):
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid order data"})
	case errors.Is(err, orders.ErrStaffDiscount):
		c.JSON(http.StatusBadRequest, gin.H{"error": "a special price needs a reason and can be at most 10% of the frames; make a coupon for a bigger one"})
	case errors.Is(err, orders.ErrInvalidPhone):
		c.JSON(http.StatusBadRequest, gin.H{"error": "enter a Bangladesh mobile number like 01712345678"})
	case errors.Is(err, orders.ErrInvalidEmail):
		c.JSON(http.StatusBadRequest, gin.H{"error": "enter one email address like name@example.com, or leave it empty"})
	case errors.Is(err, orders.ErrCheckoutLimited):
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "too many orders in a short time; please wait 15 minutes or message us on WhatsApp"})
	case errors.Is(err, lens.ErrInvalidPrescription):
		c.JSON(http.StatusBadRequest, gin.H{"error": "each prescription must be a clear PDF, JPG, PNG or HEIC file up to 5 MB"})
	case errors.Is(err, orders.ErrUnavailable):
		c.JSON(http.StatusConflict, gin.H{"error": "item unavailable or out of stock"})
	case errors.Is(err, orders.ErrLensUnavailable):
		c.JSON(http.StatusConflict, gin.H{"error": "a lens type in your bag is no longer available for that frame; please choose again"})
	case errors.Is(err, orders.ErrPaymentUnavailable):
		c.JSON(http.StatusConflict, gin.H{"error": "bKash is not available right now; please choose cash on delivery"})
	case errors.Is(err, orders.ErrIdempotencyConflict):
		c.JSON(http.StatusConflict, gin.H{"error": "idempotency key was reused with different order data"})
	case errors.Is(err, orders.ErrDeliveryUnavailable):
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "delivery settings unavailable"})
	case errors.Is(err, orders.ErrDeliveryFeeChanged):
		c.JSON(http.StatusConflict, gin.H{"error": "delivery charge changed; review the updated total and submit again"})
	case errors.Is(err, orders.ErrCouponChanged):
		c.JSON(http.StatusConflict, gin.H{"error": "your coupon discount changed; review the updated total and submit again", "coupon_changed": true})
	default:
		// A coupon that stopped working since "Apply" is a conflict with what the customer saw, whatever the reason.
		if _, message, known := couponProblem(err); known {
			c.JSON(http.StatusConflict, gin.H{"error": message, "coupon_changed": true})
			return
		}
		// A lens code that stopped working since it was added to the bag; checkout names the problem.
		if _, message, known := lensQuoteProblem(err); known {
			c.JSON(http.StatusConflict, gin.H{"error": message})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not create order"})
	}
}

// readOrderRequest parses a bounded JSON or multipart checkout body; files[i] belongs to item i.
// File contents are checked here so a bad upload is refused before any database work.
func readOrderRequest(c *gin.Context) (orderRequest, [][]byte, error) {
	var req orderRequest
	if !strings.HasPrefix(c.ContentType(), "multipart/form-data") {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxOrderJSONBytes)
		if err := c.ShouldBindJSON(&req); err != nil {
			return req, nil, err
		}
		return req, make([][]byte, len(req.Items)), nil
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxCheckoutBodyBytes)
	if err := c.Request.ParseMultipartForm(1 << 20); err != nil {
		return req, nil, err
	}
	defer c.Request.MultipartForm.RemoveAll()
	if err := json.Unmarshal([]byte(c.Request.FormValue("order")), &req); err != nil {
		return req, nil, err
	}
	files := make([][]byte, len(req.Items))
	for field, headers := range c.Request.MultipartForm.File {
		var index int
		if _, err := fmt.Sscanf(field, "prescription_%d", &index); err != nil || field != fmt.Sprintf("prescription_%d", index) ||
			index < 0 || index >= len(req.Items) || len(headers) != 1 {
			return req, nil, errors.New("unexpected upload field")
		}
		data, err := readUpload(headers[0])
		if err != nil {
			return req, nil, err
		}
		if _, err := lens.PrescriptionType(data); err != nil {
			return req, nil, err
		}
		files[index] = data
	}
	return req, files, nil
}

// readUpload reads one uploaded file, refusing anything above the prescription size limit.
func readUpload(header *multipart.FileHeader) ([]byte, error) {
	file, err := header.Open()
	if err != nil {
		return nil, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, lens.MaxPrescriptionBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > lens.MaxPrescriptionBytes {
		return nil, lens.ErrInvalidPrescription
	}
	return data, nil
}
