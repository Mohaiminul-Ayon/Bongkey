package handlers

import (
	"encoding/csv"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"

	"bongkey/backend/internal/orders"
	"github.com/gin-gonic/gin"
)

// OrderListHandler returns owner order summaries after AdminAuth.
type OrderListHandler struct{ Reader orders.PostgresReader }

// ListOrders reads one page of the order list; ?before=<id> continues after the last order shown.
// Optional search, status, queue, source, from and to narrow the list and must be resent with before.
func (h OrderListHandler) ListOrders(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	beforeID := 0
	if raw := c.Query("before"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed <= 0 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid before cursor"})
			return
		}
		beforeID = parsed
	}
	filter, err := orderFilter(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid order filter"})
		return
	}
	list, err := h.Reader.ListAdmin(c.Request.Context(), beforeID, filter)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load orders"})
		return
	}
	c.JSON(http.StatusOK, list)
}

// orderFilter reads the filter fields the list and the spreadsheet share.
func orderFilter(c *gin.Context) (orders.AdminOrderFilter, error) {
	return orders.NewAdminOrderFilter(c.Query("search"), c.Query("status"), c.Query("queue"), c.Query("source"), c.Query("from"), c.Query("to"))
}

// dhaka prints order times in Bangladesh time.
var dhaka = time.FixedZone("Asia/Dhaka", 6*60*60)

// ExportOrders downloads the filtered orders as a spreadsheet file.
func (h OrderListHandler) ExportOrders(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	filter, err := orderFilter(c)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid order filter"})
		return
	}
	list, err := h.Reader.Export(c.Request.Context(), filter)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load orders"})
		return
	}
	c.Header("Content-Disposition", `attachment; filename="bongkey-orders.csv"`)
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Content-Type", "text/csv; charset=utf-8")
	// Excel needs the byte order mark to read Bangla names and addresses.
	_, _ = c.Writer.WriteString("\ufeff")
	sheet := csv.NewWriter(c.Writer)
	_ = sheet.Write([]string{"Order", "Placed", "Customer", "Phone", "Address", "District", "From", "Status", "Payment", "Paid by", "Products", "Subtotal", "Discount", "Delivery", "Total", "Paid", "To collect", "Courier", "Tracking"})
	for _, o := range list {
		row := []string{o.Number, o.PlacedAt.In(dhaka).Format("2006-01-02 15:04"), o.Name, sheetPhone(o.Phone), o.Address, o.City, o.Source, o.Status, o.PaymentStatus, o.PaymentMethod, o.Items,
			strconv.Itoa(o.Subtotal), strconv.Itoa(o.Discount), strconv.Itoa(o.DeliveryFee), strconv.Itoa(o.Total), strconv.Itoa(o.Paid), strconv.Itoa(max(o.Total-o.Paid, 0)), o.Courier, o.TrackingCode}
		for i := range row {
			row[i] = sheetText(row[i])
		}
		_ = sheet.Write(row)
	}
	sheet.Flush()
	// The status line is already sent, so a broken download can only be logged.
	if err := sheet.Error(); err != nil {
		log.Printf("order spreadsheet not fully sent: %v", err)
	}
}

// sheetText stops a cell that a customer typed, such as "=1+1", from running as a formula.
func sheetText(value string) string {
	if value != "" && strings.ContainsRune("=+-@\t\r", rune(value[0])) {
		return "'" + value
	}
	return value
}

// sheetPhone writes 01712-345678, because a spreadsheet drops the first 0 of a plain number.
func sheetPhone(phone string) string {
	if !orders.ValidMobile(phone) {
		return phone
	}
	return phone[:5] + "-" + phone[5:]
}

// Buyers lists the shop's customers with what each one ordered.
func (h OrderListHandler) Buyers(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	list, err := h.Reader.Buyers(c.Request.Context(), c.Query("search"))
	if errors.Is(err, orders.ErrInvalidOrderFilter) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "the search is too long"})
		return
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "could not load customers"})
		return
	}
	c.JSON(http.StatusOK, list)
}
