package invoice

import (
	"fmt"
	"strings"
	"testing"

	"bongkey/backend/internal/orders"
)

// TestTaka groups digits like the shop (en-BD) and marks discounts with a minus.
func TestTaka(t *testing.T) {
	for in, want := range map[int]string{0: "৳ 0", 890: "৳ 890", 2890: "৳ 2,890", 125000: "৳ 1,25,000", 12345678: "৳ 1,23,45,678", -428: "- ৳ 428"} {
		if got := taka(in); got != want {
			t.Fatalf("taka(%d) = %q, want %q", in, got, want)
		}
	}
}

// TestRender builds an invoice with a pending lens price, refuses an incomplete snapshot, and moves a long item
// list onto further pages instead of drawing past the footer.
func TestRender(t *testing.T) {
	order := orders.AdminDetail{
		Summary: orders.Summary{OrderNumber: "ORD-000142", InvoiceNumber: "INV-000142", CustomerName: "Nusrat Jahan", CustomerPhone: "01712345678",
			ShippingAddress: "House 12, Road 5, Dhanmondi", City: "Dhaka", Subtotal: 2890, DeliveryFee: 80, Total: 2970},
		PaymentMethod: "cash_on_delivery", PaymentStatus: "unpaid",
		Items: []orders.Item{{ProductName: "Eid Edit Gold", SKU: "BK-3", Quantity: 1, UnitPrice: 2890, TotalPrice: 2890, LensKind: "package", LensName: "Blue-cut", LensPriceFinal: false}},
	}
	shop := Shop{Website: "https://shop.example", Phone: "01712345678"}
	pdf, err := Render(order, shop)
	if err != nil || !strings.HasPrefix(string(pdf), "%PDF-") {
		t.Fatalf("invoice not rendered: %v", err)
	}
	if pages := strings.Count(string(pdf), "/Type /Page\n"); pages != 1 {
		t.Fatalf("short invoice has %d pages, want 1", pages)
	}

	for i := range 30 {
		order.Items = append(order.Items, orders.Item{ProductName: fmt.Sprintf("Frame %d with a long name that wraps onto a second line in the table", i), SKU: "BK-9", Quantity: 1, UnitPrice: 990, TotalPrice: 990})
	}
	pdf, err = Render(order, shop)
	if err != nil {
		t.Fatal(err)
	}
	if pages := strings.Count(string(pdf), "/Type /Page\n"); pages < 2 {
		t.Fatalf("long invoice has %d pages, want at least 2", pages)
	}

	order.InvoiceNumber = ""
	if _, err := Render(order, shop); err == nil {
		t.Fatal("order without an invoice number rendered an invoice")
	}
}
