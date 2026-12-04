package invoice

import (
	_ "embed"
	"fmt"
	"strings"

	"bongkey/backend/internal/orders"
	"github.com/signintech/gopdf"
)

//go:embed fonts/HindSiliguri-Regular.ttf
var invoiceFont []byte

// Render builds a private invoice from accepted order and item snapshots.
func Render(order orders.AdminDetail) ([]byte, error) {
	if order.InvoiceNumber == "" || len(order.Items) == 0 {
		return nil, fmt.Errorf("invoice snapshot incomplete")
	}
	pdf := &gopdf.GoPdf{}
	pdf.Start(gopdf.Config{PageSize: *gopdf.PageSizeA4})
	pdf.AddPage()
	if err := pdf.AddTTFFontData("Bongkey", invoiceFont); err != nil {
		return nil, fmt.Errorf("load invoice font: %w", err)
	}
	layout := pdfLayout{pdf: pdf, y: 42}
	for _, entry := range []struct {
		text string
		size int
	}{
		{"BONGKEY", 23}, {"INVOICE", 15},
		{"Invoice: " + order.InvoiceNumber, 11}, {"Order: " + order.OrderNumber, 11},
		{"Order date: " + readableDate(order.CreatedAt), 10}, {"Invoice issued: " + readableDate(order.InvoiceIssuedAt), 10},
		{"Customer: " + order.CustomerName, 11}, {"Email: " + order.CustomerEmail, 10},
		{"Phone: " + order.CustomerPhone, 10},
		{"Deliver to: " + order.ShippingAddress + ", " + order.City, 10},
		{"Items", 13},
	} {
		if err := layout.line(entry.text, entry.size); err != nil {
			return nil, err
		}
	}
	for _, item := range order.Items {
		if err := layout.line(fmt.Sprintf("%s | SKU %s | %d x BDT %d = BDT %d", item.ProductName, item.SKU, item.Quantity, item.UnitPrice, item.TotalPrice), 10); err != nil {
			return nil, err
		}
		if item.LensKind != "" && item.LensKind != "none" {
			lens := fmt.Sprintf("Lens: %s = BDT %d per pair", item.LensOption, item.LensPrice)
			if !item.LensPriceFinal {
				lens = "Lens: " + item.LensOption + " (price to be confirmed)"
			}
			if err := layout.line(lens, 9); err != nil {
				return nil, err
			}
		}
	}
	for _, entry := range []string{
		fmt.Sprintf("Subtotal: BDT %d", order.Subtotal),
		fmt.Sprintf("Discount%s: BDT %d", couponLabel(order.CouponCode), order.Discount),
		fmt.Sprintf("Delivery: BDT %d", order.DeliveryFee),
		fmt.Sprintf("Total: BDT %d", order.Total),
		"Payment method: " + label(paymentMethodLabel, order.PaymentMethod),
		"Payment status: " + label(paymentStatusLabel, order.PaymentStatus),
	} {
		if err := layout.line(entry, 11); err != nil {
			return nil, err
		}
	}
	// Paid is what the owner recorded as received; the balance is collected on delivery.
	lines := []string{fmt.Sprintf("Paid: BDT %d | Balance on delivery: BDT %d", order.AmountPaid, max(0, order.Total-order.AmountPaid))}
	if due := order.AdvanceRequired - order.AmountPaid; due > 0 {
		lines = append(lines, fmt.Sprintf("Due by bKash before we confirm: BDT %d", due))
	}
	for _, entry := range lines {
		if err := layout.line(entry, 11); err != nil {
			return nil, err
		}
	}
	return pdf.GetBytesPdfReturnErr()
}

// pdfLayout tracks page height so long addresses and item lists continue safely.
type pdfLayout struct {
	pdf *gopdf.GoPdf
	y   float64
}

// line wraps one value and adds a page before any line reaches the foot margin.
func (l *pdfLayout) line(value string, size int) error {
	if err := l.pdf.SetFont("Bongkey", "", size); err != nil {
		return err
	}
	value = strings.Join(strings.Fields(value), " ")
	parts, err := l.pdf.SplitText(value, 510)
	if err != nil {
		return err
	}
	if len(parts) == 0 {
		parts = []string{" "}
	}
	for _, part := range parts {
		if l.y > 790 {
			l.pdf.AddPage()
			l.y = 42
		}
		l.pdf.SetXY(42, l.y)
		if err := l.pdf.Cell(nil, part); err != nil {
			return err
		}
		l.y += float64(size) + 8
	}
	return nil
}

// Customer-facing words for the stored payment values; the invoice is read by customers, not developers.
var (
	paymentMethodLabel = map[string]string{"cash_on_delivery": "Cash on delivery", "advance": "Paid before delivery (bKash)"}
	paymentStatusLabel = map[string]string{"unpaid": "Not paid yet", "advance_due": "Payment due", "advance_received": "Payment received"}
)

// label returns the readable word for value, or value itself if it has none.
func label(labels map[string]string, value string) string {
	if word, ok := labels[value]; ok {
		return word
	}
	return value
}

// couponLabel names the coupon next to the discount, as in "Discount (EID10)"; empty without a coupon.
func couponLabel(code string) string {
	if code == "" {
		return ""
	}
	return " (" + code + ")"
}
