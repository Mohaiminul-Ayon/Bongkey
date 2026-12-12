package orders

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"bongkey/backend/internal/config"
	"bongkey/backend/internal/coupons"
	"bongkey/backend/internal/delivery"
)

// TestCouponLastUsePostgres races two orders for a coupon's only use, then proves a cancelled order gives the use
// back and a later lens price change keeps the discount fixed at checkout.
func TestCouponLastUsePostgres(t *testing.T) {
	db := localCheckoutDB(t)
	cfg, err := config.Load()
	if err != nil {
		t.Fatal("local app configuration is not ready")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	for _, name := range []string{"022_audit_log.sql", "028_coupons.sql"} {
		migration, err := os.ReadFile(filepath.Join(cfg.ProjectRoot, "backend", "migrations", name))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, string(migration)); err != nil {
			t.Fatalf("could not apply local migration %s: %v", name, err)
		}
	}
	productID := checkoutFixtureProduct(t, db, 2)
	code := fmt.Sprintf("QA%d", time.Now().UnixNano()%1e15)
	var couponID int
	if err := db.QueryRowContext(ctx, `
		INSERT INTO coupons (code, kind, value, starts_on, ends_on, usage_limit)
		VALUES ($1, 'amount', 30, CURRENT_DATE - 1, CURRENT_DATE + 1, 1) RETURNING id`, code).Scan(&couponID); err != nil {
		t.Fatalf("could not create coupon fixture: %v", err)
	}
	// Registered before any order exists, so it runs after the order cleanups below (cleanups run last-in first-out).
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		if _, err := db.ExecContext(cleanupCtx, `DELETE FROM coupons WHERE id = $1`, couponID); err != nil {
			t.Error("could not remove coupon fixture")
		}
	})
	var orderIDs []int
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		for _, id := range orderIDs {
			if _, err := db.ExecContext(cleanupCtx, `DELETE FROM orders WHERE id = $1`, id); err != nil {
				t.Error("could not remove coupon order fixture")
			}
		}
	})

	fee, err := delivery.Service{Store: delivery.PostgresRepository{DB: db}}.DeliveryFee(ctx, "Dhaka")
	if err != nil {
		t.Fatal("could not load the saved local delivery setting")
	}
	service := CheckoutService{Store: PostgresCheckoutStore{DB: db}, OrderTokenSecret: testOrderTokenSecret}
	discount := 30
	request := func(key, phone string) CheckoutRequest {
		return CheckoutRequest{IdempotencyKey: key, CustomerName: "QA", CustomerPhone: phone, ShippingAddress: "Local", City: "Dhaka",
			ExpectedDeliveryFee: &fee, Items: []CheckoutItem{{ProductID: productID, Quantity: 1}}, CouponCode: code, ExpectedDiscount: &discount}
	}

	start := make(chan struct{})
	type result struct {
		receipt CheckoutReceipt
		err     error
	}
	results := make(chan result, 2)
	var workers sync.WaitGroup
	workers.Add(2)
	for i, phone := range []string{"01712345601", "01712345602"} {
		// The test owns both workers; the shared timeout bounds the coupon row-lock wait and Wait observes completion.
		go func() {
			defer workers.Done()
			<-start
			receipt, err := service.Place(ctx, request(fmt.Sprintf("checkout-coupon-race-%d-%d", i, time.Now().UnixNano()), phone))
			results <- result{receipt, err}
		}()
	}
	close(start)
	workers.Wait()
	close(results)
	var winner CheckoutReceipt
	usedUp := 0
	for r := range results {
		switch {
		case r.err == nil:
			winner = r.receipt
			orderIDs = append(orderIDs, r.receipt.ID)
		case errors.Is(r.err, coupons.ErrUsedUp):
			usedUp++
		default:
			t.Fatalf("unexpected checkout error: %v", r.err)
		}
	}
	if winner.ID == 0 || usedUp != 1 {
		t.Fatalf("winner=%d usedUp=%d, want one order and one rejection", winner.ID, usedUp)
	}
	var savedCode string
	var savedDiscount, savedTotal, invoiceDiscount, stock int
	if err := db.QueryRowContext(ctx, `
		SELECT o.coupon_code, o.discount, o.total, i.discount, p.stock_quantity
		FROM orders o JOIN invoices i ON i.order_id = o.id JOIN products p ON p.id = $2
		WHERE o.id = $1`, winner.ID, productID).Scan(&savedCode, &savedDiscount, &savedTotal, &invoiceDiscount, &stock); err != nil {
		t.Fatal(err)
	}
	// The losing order rolled back, so it reserved no stock.
	if savedCode != code || savedDiscount != 30 || savedTotal != 100-30+fee || invoiceDiscount != 30 || stock != 1 {
		t.Fatalf("saved code=%q discount=%d total=%d invoice discount=%d stock=%d", savedCode, savedDiscount, savedTotal, invoiceDiscount, stock)
	}

	if _, err := (FulfillmentService{Store: PostgresFulfillmentStore{DB: db}}).ChangeStatus(ctx, winner.ID, StatusChange{Status: "cancelled"}); err != nil {
		t.Fatalf("cancel: %v", err)
	}
	again, err := service.Place(ctx, request(fmt.Sprintf("checkout-coupon-again-%d", time.Now().UnixNano()), "01712345602"))
	if err != nil {
		t.Fatalf("a cancelled order must give its coupon use back: %v", err)
	}
	orderIDs = append(orderIDs, again.ID)
	if again.Discount != 30 {
		t.Fatalf("discount after release = %d", again.Discount)
	}

	// A lens price set later recomputes the totals; the coupon discount stays as it was at checkout.
	var itemID int
	if err := db.QueryRowContext(ctx, `
		UPDATE order_items SET lens_kind = 'custom', lens_price_final = false WHERE order_id = $1 RETURNING id`, again.ID).Scan(&itemID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE orders SET payment_status = 'advance_due' WHERE id = $1`, again.ID); err != nil {
		t.Fatal(err)
	}
	if err := (PostgresLensReviewStore{DB: db}).SetLensPrice(ctx, again.ID, itemID, 500, "QA lens"); err != nil {
		t.Fatalf("set lens price: %v", err)
	}
	if err := db.QueryRowContext(ctx, `
		SELECT o.discount, o.total, i.discount FROM orders o JOIN invoices i ON i.order_id = o.id WHERE o.id = $1`, again.ID).Scan(&savedDiscount, &savedTotal, &invoiceDiscount); err != nil {
		t.Fatal(err)
	}
	if savedDiscount != 30 || savedTotal != 600-30+fee || invoiceDiscount != 30 {
		t.Fatalf("after lens price: discount=%d total=%d invoice discount=%d", savedDiscount, savedTotal, invoiceDiscount)
	}
}
