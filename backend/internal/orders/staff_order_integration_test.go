package orders

import (
	"context"
	"fmt"
	"testing"
	"time"

	"bongkey/backend/internal/delivery"
)

// TestStaffOrderPostgres saves a discounted WhatsApp order, finds it by source, and checks the audit log has the
// discount without the free-text reason.
func TestStaffOrderPostgres(t *testing.T) {
	db := localCheckoutDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	productID := checkoutFixtureProduct(t, db, 2)
	fee, err := delivery.Service{Store: delivery.PostgresRepository{DB: db}}.DeliveryFee(ctx, "Dhaka")
	if err != nil {
		t.Fatal(err)
	}
	receipt, err := CheckoutService{Store: PostgresCheckoutStore{DB: db}, OrderTokenSecret: testOrderTokenSecret}.Place(ctx,
		staffRequest(fmt.Sprintf("staff-order-%d", time.Now().UnixNano()), func(r *CheckoutRequest) {
			r.ExpectedDeliveryFee, r.Items[0].ProductID, r.StaffDiscount, r.DiscountReason = &fee, productID, 10, "QA private reason"
		}))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := db.Exec(`DELETE FROM orders WHERE id = $1`, receipt.ID); err != nil {
			t.Error("could not remove staff order fixture")
		}
	})
	reader := PostgresReader{DB: db}
	record, err := reader.Find(ctx, receipt.OrderNumber)
	if err != nil || record.Source != "whatsapp" || record.DiscountReason != "QA private reason" || record.Discount != 10 || record.Total != 90+fee {
		t.Fatalf("saved order %+v, %v", record, err)
	}
	for source, want := range map[string]bool{"whatsapp": true, "website": false} {
		filter, err := NewAdminOrderFilter(receipt.OrderNumber, "", "", source, "", "")
		if err != nil {
			t.Fatal(err)
		}
		list, err := reader.ListAdmin(ctx, 0, filter)
		if err != nil || (len(list) == 1) != want {
			t.Errorf("source %s listed %d orders, %v", source, len(list), err)
		}
	}
	var changes string
	if err := db.QueryRowContext(ctx, `SELECT changes::text FROM audit_log WHERE table_name = 'orders' AND action = 'insert' AND record_id = $1`, fmt.Sprint(receipt.ID)).Scan(&changes); err != nil {
		t.Fatal(err)
	}
	if changes != `{"source": {"to": "whatsapp", "from": null}, "discount": {"to": 10, "from": 0}}` && changes != `{"source": {"to": "whatsapp", "from": null}, "discount": {"to": 10, "from": null}}` {
		t.Errorf("audit entry %s", changes)
	}
}
