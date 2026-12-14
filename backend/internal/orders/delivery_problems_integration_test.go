package orders

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"testing"
	"time"

	"bongkey/backend/internal/couriercash"
)

// parcelFixture inserts one order with a status and returns its ID; the test removes it at the end.
func parcelFixture(t *testing.T, db *sql.DB, status string) int {
	t.Helper()
	var id int
	if err := db.QueryRow(`
		INSERT INTO orders (order_number, customer_name, customer_phone, shipping_address, city, subtotal, delivery_fee, total, amount_paid, order_status, shipped_at, delivered_at)
		VALUES ($1, 'QA parcel', '01712345678', 'House 5, Road 2', 'Dhaka', 300, 80, 380, 80, $2, NOW() - INTERVAL '6 days', CASE WHEN $2 = 'delivered' THEN NOW() END)
		RETURNING id`, fmt.Sprintf("QA-PARCEL-%d", time.Now().UnixNano()), status).Scan(&id); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Exec(`DELETE FROM orders WHERE id = $1`, id) })
	return id
}

// TestDeliveryProblemsPostgres loses, replaces, fails and returns one real parcel and checks the stock after each step.
func TestDeliveryProblemsPostgres(t *testing.T) {
	db := localCheckoutDB(t)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	good, scratched := checkoutFixtureProduct(t, db, 2), checkoutFixtureProduct(t, db, 2)
	orderID := parcelFixture(t, db, "shipped")
	lines := map[int]int{}
	for productID, quantity := range map[int]int{good: 2, scratched: 1} {
		var line int
		if err := db.QueryRowContext(ctx, `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, total_price) VALUES ($1, $2, 'QA frame', $3, 100, 100) RETURNING id`, orderID, productID, quantity).Scan(&line); err != nil {
			t.Fatal(err)
		}
		lines[productID] = line
	}
	stock := func(productID int) (n int) {
		if err := db.QueryRowContext(ctx, `SELECT stock_quantity FROM products WHERE id = $1`, productID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	store := PostgresFulfillmentStore{DB: db}
	service := FulfillmentService{Store: store}
	move := func(change StatusChange) error {
		_, err := service.ChangeStatus(ctx, orderID, change)
		return err
	}
	late := func(queue string) bool {
		filter, err := NewAdminOrderFilter("", "", queue, "", "", "")
		if err != nil {
			t.Fatal(err)
		}
		list, err := PostgresReader{DB: db}.ListAdmin(ctx, 0, filter)
		if err != nil {
			t.Fatal(err)
		}
		return slices.ContainsFunc(list, func(o AdminOrder) bool { return o.ID == orderID })
	}
	if !late("late") {
		t.Fatal("a parcel shipped 6 days ago is not on the late list")
	}

	if err := move(StatusChange{Status: "lost"}); err != nil {
		t.Fatal(err)
	}
	if err := move(StatusChange{Status: "preparing"}); err != nil || stock(good) != 0 || stock(scratched) != 1 {
		t.Fatalf("replacement: %v stock=%d,%d want 0,1", err, stock(good), stock(scratched))
	}
	if err := move(StatusChange{Status: "shipped"}); err != nil {
		t.Fatal(err)
	}
	if late("late") {
		t.Fatal("sending again must restart the late count")
	}
	if err := move(StatusChange{Status: "lost"}); err != nil {
		t.Fatal(err)
	}
	// One frame is sold out now, so nothing at all may be reserved.
	if err := move(StatusChange{Status: "preparing"}); !errors.Is(err, ErrNoStockToResend) || stock(good) != 0 || stock(scratched) != 1 {
		t.Fatalf("half replacement: %v stock=%d,%d", err, stock(good), stock(scratched))
	}
	// The courier finds the parcel; only the undamaged line goes back on sale.
	if err := move(StatusChange{Status: "returned", SellableItems: []int{lines[good]}}); err != nil || stock(good) != 2 || stock(scratched) != 1 {
		t.Fatalf("return: %v stock=%d,%d want 2,1", err, stock(good), stock(scratched))
	}
	var labelled int
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM stock_history WHERE order_id = $1 AND reason IN ('order_replaced', 'order_returned')`, orderID).Scan(&labelled); err != nil || labelled != 3 {
		t.Fatalf("labelled stock changes = %d %v", labelled, err)
	}
	events, err := store.Events(ctx, orderID)
	if err != nil || len(events) != 4 || events[3].Kind != "returned" {
		t.Fatalf("history = %+v %v", events, err)
	}
	// The next order from this phone warns staff.
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	history, err := postgresCheckoutTx{Tx: tx}.PhoneHistory(ctx, "01712345678", "QA parcel", time.Now())
	if err != nil || !history.ReturnedBefore {
		t.Fatalf("phone history = %+v %v", history, err)
	}
}

// TestOrderContactPostgres logs calls until the order is stale, then corrects its address and keeps the old one.
func TestOrderContactPostgres(t *testing.T) {
	db := localCheckoutDB(t)
	ctx := context.Background()
	orderID := parcelFixture(t, db, "pending")
	service := ContactService{Store: PostgresFulfillmentStore{DB: db}}
	stale := func() (yes bool) {
		if err := db.QueryRowContext(ctx, `SELECT `+StaleOrderSQL+` FROM orders WHERE id = $1`, orderID).Scan(&yes); err != nil {
			t.Fatal(err)
		}
		return yes
	}
	for _, step := range []struct {
		result string
		stale  bool
	}{{"no_answer", false}, {"no_answer", false}, {"wrong_number", true}, {"reached", false}, {"no_answer", false}} {
		if err := service.RecordCall(ctx, orderID, step.result); err != nil || stale() != step.stale {
			t.Fatalf("after %s: stale=%v err=%v", step.result, !step.stale, err)
		}
	}
	if err := service.RecordCall(ctx, 1<<30, "reached"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("call on an unknown order: %v", err)
	}
	if err := service.UpdateAddress(ctx, orderID, AddressChange{Phone: "01712345678", Address: "House 9", City: "Sylhet"}); !errors.Is(err, ErrDeliveryZone) {
		t.Fatalf("zone change: %v", err)
	}
	if err := service.UpdateAddress(ctx, orderID, AddressChange{Phone: "+8801812345678", Address: " House 9 ", City: "Dhaka"}); err != nil {
		t.Fatal(err)
	}
	var phone, address string
	if err := db.QueryRowContext(ctx, `SELECT customer_phone, shipping_address FROM orders WHERE id = $1`, orderID).Scan(&phone, &address); err != nil || phone != "01812345678" || address != "House 9" {
		t.Fatalf("saved %q %q %v", phone, address, err)
	}
	events, err := service.Events(ctx, orderID)
	if last := events[len(events)-1]; err != nil || last.Kind != "address_changed" || last.Detail != "Before: 01712345678, House 5, Road 2, Dhaka" {
		t.Fatalf("history = %+v %v", events, err)
	}
}

// TestCourierCashPostgres settles one delivered order once, refuses a second or too large payout, and undoes it.
func TestCourierCashPostgres(t *testing.T) {
	db := localCheckoutDB(t)
	ctx := context.Background()
	delivered, shipped := parcelFixture(t, db, "delivered"), parcelFixture(t, db, "shipped")
	service := couriercash.Service{Store: couriercash.PostgresStore{DB: db}}
	owed := func() bool {
		list, err := service.Owed(ctx)
		if err != nil {
			t.Fatal(err)
		}
		return slices.ContainsFunc(list, func(o couriercash.OwedOrder) bool { return o.ID == delivered && o.Cash == 300 })
	}
	if !owed() {
		t.Fatal("delivered cash is not listed")
	}
	pay := func(received int, ids ...int) error {
		return service.Record(ctx, couriercash.NewPayout{OrderIDs: ids, Received: received, Note: "QA payout", PaidOn: time.Now().Add(-time.Minute)})
	}
	if err := pay(300, delivered, shipped); !errors.Is(err, couriercash.ErrNotOwed) {
		t.Fatalf("a parcel on the way was settled: %v", err)
	}
	if err := pay(301, delivered); !errors.Is(err, couriercash.ErrTooMuch) {
		t.Fatalf("too much: %v", err)
	}
	if err := pay(240, delivered); err != nil || owed() {
		t.Fatalf("payout: %v still owed=%v", err, owed())
	}
	payouts, err := service.Recent(ctx)
	if err != nil || len(payouts) == 0 || payouts[0].Expected != 300 || payouts[0].Received != 240 || len(payouts[0].Orders) != 1 {
		t.Fatalf("payouts = %+v %v", payouts, err)
	}
	t.Cleanup(func() { db.Exec(`DELETE FROM courier_payouts WHERE id = $1`, payouts[0].ID) })
	if err := pay(300, delivered); !errors.Is(err, couriercash.ErrNotOwed) {
		t.Fatalf("second payout: %v", err)
	}
	if err := service.Remove(ctx, payouts[0].ID); err != nil || !owed() {
		t.Fatalf("undo: %v owed=%v", err, owed())
	}
	if err := service.Remove(ctx, payouts[0].ID); !errors.Is(err, couriercash.ErrNotFound) {
		t.Fatalf("undo twice: %v", err)
	}
}
