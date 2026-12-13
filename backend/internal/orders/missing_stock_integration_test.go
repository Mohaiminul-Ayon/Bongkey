package orders

import (
	"context"
	"errors"
	"testing"
)

// TestMissingStockPostgres reports one of two frames missing, finds it, loses it again, cancels and refunds the order.
func TestMissingStockPostgres(t *testing.T) {
	db := localCheckoutDB(t)
	ctx := context.Background()
	missing, present := checkoutFixtureProduct(t, db, 4), checkoutFixtureProduct(t, db, 4)
	orderID := parcelFixture(t, db, "preparing")
	var line, other int
	for productID, id := range map[int]*int{missing: &line, present: &other} {
		if err := db.QueryRowContext(ctx, `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, total_price) VALUES ($1, $2, 'QA frame', 1, 100, 100) RETURNING id`, orderID, productID).Scan(id); err != nil {
			t.Fatal(err)
		}
	}
	store := PostgresFulfillmentStore{DB: db}
	service, fulfillment := MissingStockService{Store: store}, FulfillmentService{Store: store}
	check := func(step string, err, want error, wantMissing, wantPresent int) {
		t.Helper()
		var gotMissing, gotPresent int
		if scanErr := db.QueryRowContext(ctx, `SELECT (SELECT stock_quantity FROM products WHERE id = $1), (SELECT stock_quantity FROM products WHERE id = $2)`, missing, present).Scan(&gotMissing, &gotPresent); scanErr != nil {
			t.Fatal(scanErr)
		}
		if !errors.Is(err, want) || gotMissing != wantMissing || gotPresent != wantPresent {
			t.Fatalf("%s: err=%v stock=%d,%d want %v %d,%d", step, err, gotMissing, gotPresent, want, wantMissing, wantPresent)
		}
	}
	queued := func() (yes bool) {
		if err := db.QueryRowContext(ctx, `SELECT `+OutOfStockSQL+` FROM orders WHERE id = $1`, orderID).Scan(&yes); err != nil {
			t.Fatal(err)
		}
		return yes
	}
	move := func(status string) error {
		_, err := fulfillment.ChangeStatus(ctx, orderID, StatusChange{Status: status})
		return err
	}
	check("line of another order", service.MarkMissing(ctx, orderID, 1<<30), ErrNotFound, 4, 4)
	check("cancel while packing", move("cancelled"), ErrInvalidOrderTransition, 4, 4)
	check("missing", service.MarkMissing(ctx, orderID, line), nil, 0, 4)
	check("ship on hold", move("shipped"), ErrOrderOnHold, 0, 4)
	check("found without stock", service.MarkFound(ctx, orderID, line), ErrNoStockToResend, 0, 4)
	if _, err := db.ExecContext(ctx, `UPDATE products SET stock_quantity = 3 WHERE id = $1`, missing); err != nil {
		t.Fatal(err)
	}
	check("second report changes nothing", service.MarkMissing(ctx, orderID, line), nil, 3, 4)
	check("found", service.MarkFound(ctx, orderID, line), nil, 2, 4)
	if queued() {
		t.Fatal("a found frame still waits")
	}
	check("missing again", service.MarkMissing(ctx, orderID, line), nil, 0, 4)
	if _, err := db.ExecContext(ctx, `INSERT INTO payments (order_id, method, trx_id, sender_number, amount) VALUES ($1, 'bkash', 'QAHOLD0001', '01712345678', 100)`, orderID); err != nil {
		t.Fatal(err)
	}
	check("cancel with a payment waiting", move("cancelled"), ErrPaymentWaiting, 0, 4)
	if _, err := db.ExecContext(ctx, `DELETE FROM payments WHERE order_id = $1`, orderID); err != nil {
		t.Fatal(err)
	}
	check("early refund", service.SaveRefund(ctx, orderID, "QAREFUND01"), ErrNoRefundDue, 0, 4)
	check("cancel restores only the real frame", move("cancelled"), nil, 0, 5)
	var due int
	if err := db.QueryRowContext(ctx, `SELECT refund_due FROM orders WHERE id = $1`, orderID).Scan(&due); err != nil || due != 80 || !queued() {
		t.Fatalf("refund due=%d queued=%v err=%v", due, queued(), err)
	}
	check("empty reference", service.SaveRefund(ctx, orderID, "  "), ErrInvalidRefund, 0, 5)
	check("refund", service.SaveRefund(ctx, orderID, " QAREFUND01 "), nil, 0, 5)
	check("second refund", service.SaveRefund(ctx, orderID, "QAREFUND02"), ErrNoRefundDue, 0, 5)
	check("missing after cancel", service.MarkMissing(ctx, orderID, other), ErrMissingClosed, 0, 5)
	if queued() {
		t.Fatal("a refunded order still waits")
	}
}
