package orders

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"bongkey/backend/internal/config"
	"bongkey/backend/internal/delivery"
	"bongkey/backend/internal/security"
	"github.com/lib/pq"
)

// localCheckoutDB opens only the owner's local PostgreSQL for explicit integration QA.
func localCheckoutDB(t *testing.T) *sql.DB {
	t.Helper()
	if os.Getenv("RUN_LOCAL_DB_QA") != "1" {
		t.Skip("set RUN_LOCAL_DB_QA=1 for local PostgreSQL checkout QA")
	}
	cfg, err := config.Load()
	if err != nil {
		t.Fatal("local app configuration is not ready")
	}
	parsed, err := url.Parse(cfg.DatabaseURL)
	if err != nil || (parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "::1") {
		t.Fatal("checkout integration QA accepts only a local PostgreSQL URL")
	}
	db, err := sql.Open("postgres", cfg.DatabaseURL)
	if err != nil {
		t.Fatal("could not open local PostgreSQL")
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error("could not close local PostgreSQL")
		}
	})
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		t.Fatal("local PostgreSQL is not reachable with app credentials")
	}
	// Status changes write the delivery-tracking times, order reads include the email tick and red flags, orders may link a customer, stock changes write history and failed parcels write events, so every order test needs those migrations.
	for _, name := range []string{"005_checkout_idempotency.sql", "016_delivery_tracking.sql", "018_notifications.sql", "019_order_risk_flags.sql", "020_customers.sql", "021_stock_history.sql", "031_delivery_problems.sql", "032_not_in_stock.sql"} {
		migration, err := os.ReadFile(filepath.Join(cfg.ProjectRoot, "backend", "migrations", name))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, string(migration)); err != nil {
			t.Fatalf("could not apply local migration %s", name)
		}
	}
	return db
}

// checkoutFixtureProduct inserts one isolated local product and removes it after the test.
func checkoutFixtureProduct(t *testing.T, db *sql.DB, quantity int) int {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	slug := fmt.Sprintf("qa-stock-%d-%d", os.Getpid(), time.Now().UnixNano())
	var id int
	if err := db.QueryRowContext(ctx, `INSERT INTO products (name, slug, price, stock_quantity, is_active) VALUES ('QA stock fixture', $1, 100, $2, true) RETURNING id`, slug, quantity).Scan(&id); err != nil {
		t.Fatal("could not create local stock fixture")
	}
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		if _, err := db.ExecContext(cleanupCtx, `DELETE FROM products WHERE id = $1`, id); err != nil {
			t.Error("could not remove local stock fixture")
		}
	})
	return id
}

// TestConcurrentCheckoutStockPostgres proves one of two competing reservations wins.
func TestConcurrentCheckoutStockPostgres(t *testing.T) {
	db := localCheckoutDB(t)
	id := checkoutFixtureProduct(t, db, 1)
	store := PostgresCheckoutStore{DB: db}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	start := make(chan struct{})
	results := make(chan error, 2)
	var workers sync.WaitGroup
	workers.Add(2)
	for i := 0; i < 2; i++ {
		// The test owns both workers; context bounds database waits and Wait observes completion.
		go func() {
			defer workers.Done()
			<-start
			results <- store.InTransaction(ctx, func(tx CheckoutTx) error {
				_, err := tx.ReserveProduct(ctx, id, 1)
				return err
			})
		}()
	}
	close(start)
	workers.Wait()
	close(results)
	successes, rejected := 0, 0
	for err := range results {
		switch {
		case err == nil:
			successes++
		case errors.Is(err, ErrUnavailable):
			rejected++
		default:
			t.Fatalf("unexpected checkout error: %v", err)
		}
	}
	var remaining int
	if err := db.QueryRowContext(ctx, `SELECT stock_quantity FROM products WHERE id = $1`, id).Scan(&remaining); err != nil {
		t.Fatal("could not read final stock")
	}
	if successes != 1 || rejected != 1 || remaining != 0 {
		t.Fatalf("successes=%d rejected=%d remaining=%d", successes, rejected, remaining)
	}
	// The losing reservation changed nothing, so it must leave no history row.
	if got := stockHistory(t, db, id); got != "created +1 =1|order_placed -1 =0" {
		t.Fatalf("history after the race = %q", got)
	}
	forced := errors.New("forced rollback")
	if _, err := db.ExecContext(ctx, `UPDATE products SET stock_quantity = 1 WHERE id = $1`, id); err != nil {
		t.Fatal("could not reset local stock fixture")
	}
	if err := store.InTransaction(ctx, func(tx CheckoutTx) error {
		if _, err := tx.ReserveProduct(ctx, id, 1); err != nil {
			return err
		}
		return forced
	}); !errors.Is(err, forced) {
		t.Fatalf("rollback error = %v, want forced failure", err)
	}
	if err := db.QueryRowContext(ctx, `SELECT stock_quantity FROM products WHERE id = $1`, id).Scan(&remaining); err != nil || remaining != 1 {
		t.Fatalf("rollback left stock=%d, read error=%v", remaining, err)
	}
	// The hand-written reset is recorded as unlabelled; the rolled-back reservation left nothing.
	if got := stockHistory(t, db, id); got != "created +1 =1|order_placed -1 =0|unlabelled +1 =1" {
		t.Fatalf("history after rollback = %q", got)
	}
}

// stockHistory summarises one product's history rows oldest first as "reason ±change =after".
func stockHistory(t *testing.T, db *sql.DB, productID int) string {
	t.Helper()
	rows, err := db.Query(`SELECT reason, change, stock_after FROM stock_history WHERE product_id = $1 ORDER BY id`, productID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var parts []string
	for rows.Next() {
		var reason string
		var change, after int
		if err := rows.Scan(&reason, &change, &after); err != nil {
			t.Fatal(err)
		}
		parts = append(parts, fmt.Sprintf("%s %+d =%d", reason, change, after))
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return strings.Join(parts, "|")
}

// TestCheckoutOrderPostgres verifies checkout, rejected writes and receipt replay with one database connection.
func TestCheckoutOrderPostgres(t *testing.T) {
	db := localCheckoutDB(t)
	// One connection makes a nested pooled lookup fail deterministically at the request deadline.
	db.SetMaxOpenConns(1)
	id := checkoutFixtureProduct(t, db, 2)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	const emailSecret = "synthetic-email-proof-secret-at-least-32-characters"
	proof, err := security.IssueEmailProof(emailSecret, "qa-buyer@example.invalid")
	if err != nil {
		t.Fatal(err)
	}
	settings := delivery.Service{Store: delivery.PostgresRepository{DB: db}}
	fee, err := settings.DeliveryFee(ctx, "Dhaka")
	if err != nil {
		t.Fatal("could not load the saved local delivery setting")
	}
	service := CheckoutService{Store: PostgresCheckoutStore{DB: db}, EmailProofSecret: emailSecret, OrderTokenSecret: testOrderTokenSecret}
	request := CheckoutRequest{
		IdempotencyKey: "checkout-postgres-0001", CustomerName: "QA", CustomerPhone: "01712345678", ShippingAddress: "Local", City: "Dhaka",
		CustomerEmail: "qa-buyer@example.invalid", EmailProof: proof, ExpectedDeliveryFee: &fee,
		Items: []CheckoutItem{{ProductID: id, Quantity: 1}},
	}
	receipt, err := service.Place(ctx, request)
	if err != nil {
		t.Fatal("local checkout could not persist an order")
	}
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		if _, err := db.ExecContext(cleanupCtx, `DELETE FROM orders WHERE id = $1`, receipt.ID); err != nil {
			t.Error("could not remove local order fixture")
		}
	})
	var remaining, itemCount, invoiceCount int
	var orderFee, orderTotal, invoiceFee, invoiceTotal int
	var tokenHash string
	var emailVerified bool
	if err := db.QueryRowContext(ctx, `SELECT stock_quantity FROM products WHERE id = $1`, id).Scan(&remaining); err != nil {
		t.Fatal("could not read checkout stock")
	}
	if err := db.QueryRowContext(ctx, `SELECT guest_token_hash, email_verified FROM orders WHERE id = $1`, receipt.ID).Scan(&tokenHash, &emailVerified); err != nil {
		t.Fatal("could not read local order")
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM order_items WHERE order_id = $1`, receipt.ID).Scan(&itemCount); err != nil {
		t.Fatal("could not read local order items")
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM invoices WHERE order_id = $1`, receipt.ID).Scan(&invoiceCount); err != nil {
		t.Fatal("could not read local invoice")
	}
	if err := db.QueryRowContext(ctx, `SELECT o.delivery_fee, o.total, i.delivery_fee, i.total FROM orders o JOIN invoices i ON i.order_id = o.id WHERE o.id = $1`, receipt.ID).Scan(&orderFee, &orderTotal, &invoiceFee, &invoiceTotal); err != nil {
		t.Fatal("could not read accepted delivery snapshots")
	}
	if remaining != 1 || itemCount != 1 || invoiceCount != 1 || receipt.Total != 100+fee || orderFee != fee || invoiceFee != fee || orderTotal != receipt.Total || invoiceTotal != receipt.Total || !security.MatchesOrderToken(receipt.GuestAccessToken, tokenHash) || !emailVerified {
		t.Fatal("accepted checkout did not persist stock, order, invoice, and private access together")
	}
	var historyOrder int
	if err := db.QueryRowContext(ctx, `SELECT order_id FROM stock_history WHERE product_id = $1 AND reason = 'order_placed'`, id).Scan(&historyOrder); err != nil || historyOrder != receipt.ID {
		t.Fatalf("checkout history order = %d (%v), want %d", historyOrder, err, receipt.ID)
	}
	changedFee := fee + 1
	request.IdempotencyKey = "checkout-postgres-stale-delivery"
	request.ExpectedDeliveryFee = &changedFee
	if _, err := service.Place(ctx, request); !errors.Is(err, ErrDeliveryFeeChanged) {
		t.Fatal("checkout did not reject a stale delivery estimate")
	}
	request.IdempotencyKey = "checkout-postgres-0001"
	request.ExpectedDeliveryFee = &fee
	retry, err := service.Place(ctx, request)
	if err != nil || retry != receipt {
		t.Fatalf("identical retry did not return the original receipt: retry=%+v err=%v", retry, err)
	}
	if err := db.QueryRowContext(ctx, `SELECT stock_quantity FROM products WHERE id = $1`, id).Scan(&remaining); err != nil || remaining != 1 {
		t.Fatal("identical retry changed stock")
	}
	// A changed displayed fee cannot alter the accepted replay's saved snapshot.
	request.ExpectedDeliveryFee = &changedFee
	if replay, err := service.Place(ctx, request); err != nil || replay != receipt {
		t.Fatalf("replay after fee change altered the order: replay=%+v err=%v", replay, err)
	}
	request.ExpectedDeliveryFee = &fee
	access := AccessService{Reader: PostgresReader{DB: db}, EmailProofSecret: emailSecret}
	orderID := fmt.Sprint(receipt.ID)
	order, err := access.GuestDetail(ctx, orderID, proof)
	if err != nil || order.InvoiceNumber != receipt.InvoiceNumber {
		t.Fatal("verified email could not access its stored invoice summary")
	}
	if len(order.Items) != 1 || order.Items[0].Quantity != 1 || order.Items[0].LensOption != frameOnlyLens || order.Items[0].TotalPrice != receipt.Subtotal ||
		!order.Items[0].LensPriceFinal || order.LensPricePending {
		t.Fatalf("order detail did not include its item snapshot: %+v", order.Items)
	}
	if byNumber, err := access.Guest(ctx, receipt.OrderNumber, proof); err != nil || byNumber.ID != receipt.ID {
		t.Fatal("order number lookup did not find the same order")
	}
	if _, err := access.Admin(ctx, "0"); !errors.Is(err, ErrNotFound) {
		t.Fatal("non-positive order ID must not match")
	}
	newest, err := (PostgresReader{DB: db}).ListAdmin(ctx, 0, AdminOrderFilter{})
	if err != nil || len(newest) == 0 || len(newest) > AdminOrderPageSize || newest[0].ID != receipt.ID {
		t.Fatal("newest admin page did not start with the new order")
	}
	older, err := (PostgresReader{DB: db}).ListAdmin(ctx, receipt.ID, AdminOrderFilter{})
	if err != nil {
		t.Fatal("older admin page failed")
	}
	for _, listed := range older {
		if listed.ID >= receipt.ID {
			t.Fatal("older admin page repeated a newer order")
		}
	}
	today := time.Now().In(shopZone).Format("2006-01-02")
	for _, search := range []string{receipt.OrderNumber, strings.ToLower(receipt.OrderNumber), request.CustomerPhone} {
		filter, err := NewAdminOrderFilter(search, "pending", "", "", today, today)
		if err != nil {
			t.Fatal(err)
		}
		found, err := (PostgresReader{DB: db}).ListAdmin(ctx, 0, filter)
		if err != nil || len(found) == 0 || found[0].ID != receipt.ID {
			t.Fatalf("search %q did not find the new order: %v", search, err)
		}
	}
	for _, search := range []string{"' OR '1'='1", "%"} {
		found, err := (PostgresReader{DB: db}).ListAdmin(ctx, 0, AdminOrderFilter{Search: search})
		if err != nil || len(found) != 0 {
			t.Fatalf("search %q must match literally, got %d orders, err %v", search, len(found), err)
		}
	}
	exact, err := (PostgresReader{DB: db}).ListAdmin(ctx, 0, AdminOrderFilter{Search: receipt.OrderNumber})
	if err != nil || len(exact) != 1 {
		t.Fatalf("full order number found %d orders, err %v", len(exact), err)
	}
	otherProof, err := security.IssueEmailProof(emailSecret, "someone-else@example.invalid")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := access.Guest(ctx, orderID, otherProof); !errors.Is(err, ErrNotFound) {
		t.Fatal("another email accessed the invoice summary")
	}
	guestInvoice, err := access.GuestDetail(ctx, orderID, proof)
	if err != nil || guestInvoice.InvoiceNumber != receipt.InvoiceNumber || guestInvoice.InvoiceIssuedAt == "" || len(guestInvoice.Items) != 1 || guestInvoice.Items[0].UnitPrice != 100 {
		t.Fatalf("verified guest could not read saved invoice lines: %+v, %v", guestInvoice, err)
	}
	if _, err := access.GuestDetail(ctx, orderID, otherProof); !errors.Is(err, ErrNotFound) {
		t.Fatal("another email accessed saved invoice lines")
	}
	adminDetail, err := access.Admin(ctx, orderID)
	if err != nil || len(adminDetail.Items) != 1 || adminDetail.Items[0].ProductName != "QA stock fixture" || adminDetail.Items[0].UnitPrice != 100 {
		t.Fatalf("admin did not receive saved item snapshots: detail=%+v err=%v", adminDetail, err)
	}
	if newest[0].LensOrder || newest[0].PaymentStatus == "" {
		t.Fatalf("frame-only list row: lens %v, payment %q", newest[0].LensOrder, newest[0].PaymentStatus)
	}
	notes := StaffNoteService{Store: PostgresFulfillmentStore{DB: db}}
	if err := notes.SetStaffNote(ctx, receipt.ID, " deliver after 5pm "); err != nil {
		t.Fatal(err)
	}
	if noted, err := access.Admin(ctx, orderID); err != nil || noted.StaffNote != "deliver after 5pm" {
		t.Fatalf("staff note not saved: %q %v", noted.StaffNote, err)
	}
	if err := notes.SetStaffNote(ctx, 1<<30, "x"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("note on a missing order: %v", err)
	}
	request.Items[0].Quantity = 2
	request.IdempotencyKey = "checkout-postgres-0002"
	if _, err := service.Place(ctx, request); !errors.Is(err, ErrUnavailable) {
		t.Fatal("checkout accepted more stock than remained")
	}
	if err := db.QueryRowContext(ctx, `SELECT stock_quantity FROM products WHERE id = $1`, id).Scan(&remaining); err != nil || remaining != 1 {
		t.Fatal("rejected checkout changed stock")
	}
	outsideFee, err := settings.DeliveryFee(ctx, "Chattogram")
	if err != nil {
		t.Fatal("could not load outside-Dhaka fee")
	}
	request.City = "Chattogram"
	request.IdempotencyKey = "checkout-postgres-outside-dhaka"
	request.Items[0].Quantity = 1
	wrongOutsideFee := outsideFee + 1
	request.ExpectedDeliveryFee = &wrongOutsideFee
	if _, err := service.Place(ctx, request); !errors.Is(err, ErrDeliveryFeeChanged) {
		t.Fatal("outside-Dhaka checkout accepted a stale fee")
	}
	request.ExpectedDeliveryFee = &outsideFee
	outsideReceipt, err := service.Place(ctx, request)
	if err != nil || outsideReceipt.DeliveryFee != outsideFee || outsideReceipt.Total != 100+outsideFee {
		t.Fatalf("outside-Dhaka checkout receipt=%+v err=%v", outsideReceipt, err)
	}
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		if _, err := db.ExecContext(cleanupCtx, `DELETE FROM orders WHERE id = $1`, outsideReceipt.ID); err != nil {
			t.Error("could not remove outside-Dhaka checkout fixture")
		}
	})
	if err := db.QueryRowContext(ctx, `SELECT o.delivery_fee, i.delivery_fee FROM orders o JOIN invoices i ON i.order_id = o.id WHERE o.id = $1`, outsideReceipt.ID).Scan(&orderFee, &invoiceFee); err != nil || orderFee != outsideFee || invoiceFee != outsideFee {
		t.Fatalf("outside-Dhaka order/invoice fee=%d/%d err=%v", orderFee, invoiceFee, err)
	}
}

// TestConcurrentIdempotentCheckoutPostgres proves equal retries create one order and reserve stock once.
func TestConcurrentIdempotentCheckoutPostgres(t *testing.T) {
	db := localCheckoutDB(t)
	productID := checkoutFixtureProduct(t, db, 2)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	proof, err := security.IssueEmailProof(testEmailProofSecret, "qa-buyer@example.invalid")
	if err != nil {
		t.Fatal(err)
	}
	service := CheckoutService{Store: PostgresCheckoutStore{DB: db}, EmailProofSecret: testEmailProofSecret, OrderTokenSecret: testOrderTokenSecret}
	fee, err := (delivery.Service{Store: delivery.PostgresRepository{DB: db}}).DeliveryFee(ctx, "Dhaka")
	if err != nil {
		t.Fatal("could not load the saved local delivery setting")
	}
	request := CheckoutRequest{
		IdempotencyKey: fmt.Sprintf("checkout-concurrent-%d-%d", os.Getpid(), time.Now().UnixNano()), CustomerName: "QA", CustomerPhone: "01712345678", ShippingAddress: "Local", City: "Dhaka",
		CustomerEmail: "qa-buyer@example.invalid", EmailProof: proof, ExpectedDeliveryFee: &fee,
		Items: []CheckoutItem{{ProductID: productID, Quantity: 1}},
	}
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		if _, err := db.ExecContext(cleanupCtx, `DELETE FROM orders WHERE idempotency_key_hash = $1 AND customer_name = 'QA'`, textHash(request.IdempotencyKey)); err != nil {
			t.Error("could not remove concurrent checkout fixture")
		}
	})
	start := make(chan struct{})
	results := make(chan CheckoutReceipt, 2)
	errorsFound := make(chan error, 2)
	var workers sync.WaitGroup
	workers.Add(2)
	for i := 0; i < 2; i++ {
		// The test owns both workers; the timeout bounds lock waits and Wait observes completion.
		go func() {
			defer workers.Done()
			<-start
			receipt, err := service.Place(ctx, request)
			if err != nil {
				errorsFound <- err
				return
			}
			results <- receipt
		}()
	}
	close(start)
	workers.Wait()
	close(results)
	close(errorsFound)
	for err := range errorsFound {
		t.Fatalf("concurrent idempotent checkout failed: %v", err)
	}
	var receipts []CheckoutReceipt
	for receipt := range results {
		receipts = append(receipts, receipt)
	}
	if len(receipts) != 2 || receipts[0] != receipts[1] {
		t.Fatalf("concurrent retries returned different receipts: %+v", receipts)
	}
	var remaining, orderCount, invoiceCount int
	if err := db.QueryRowContext(ctx, `SELECT stock_quantity FROM products WHERE id = $1`, productID).Scan(&remaining); err != nil {
		t.Fatal("could not read stock after concurrent retry")
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM orders WHERE idempotency_key_hash = $1`, textHash(request.IdempotencyKey)).Scan(&orderCount); err != nil {
		t.Fatal("could not count concurrent retry orders")
	}
	if err := db.QueryRowContext(ctx, `SELECT COUNT(*) FROM invoices WHERE order_id = $1`, receipts[0].ID).Scan(&invoiceCount); err != nil {
		t.Fatal("could not count concurrent retry invoices")
	}
	if remaining != 1 || orderCount != 1 || invoiceCount != 1 {
		t.Fatalf("remaining=%d orders=%d invoices=%d, want one stock reservation, order and invoice", remaining, orderCount, invoiceCount)
	}
}

// TestNonnegativeStockConstraintPostgres checks the migrated database guard.
func TestNonnegativeStockConstraintPostgres(t *testing.T) {
	db := localCheckoutDB(t)
	id := checkoutFixtureProduct(t, db, 1)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, err := db.ExecContext(ctx, `UPDATE products SET stock_quantity = -1 WHERE id = $1`, id)
	var pgErr *pq.Error
	if !errors.As(err, &pgErr) || string(pgErr.Code) != "23514" {
		t.Fatalf("negative stock should violate CHECK constraint, got %T", err)
	}
}

// TestSignedInCheckoutLinksCustomerPostgres checks a signed-in order is saved with its customer, so it shows in "My orders".
func TestSignedInCheckoutLinksCustomerPostgres(t *testing.T) {
	db := localCheckoutDB(t)
	id := checkoutFixtureProduct(t, db, 1)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var customerID int64
	if err := db.QueryRowContext(ctx, `INSERT INTO customers (google_sub, email) VALUES ('qa-signed-in-checkout', 'qa@example.test') RETURNING id`).Scan(&customerID); err != nil {
		t.Fatal("could not create local customer fixture")
	}
	// Cleanups run last-first: the order goes before the customer it references.
	t.Cleanup(func() {
		if _, err := db.ExecContext(context.Background(), `DELETE FROM customers WHERE id = $1`, customerID); err != nil {
			t.Error("could not remove local customer fixture")
		}
	})
	settings := delivery.Service{Store: delivery.PostgresRepository{DB: db}}
	fee, err := settings.DeliveryFee(ctx, "Dhaka")
	if err != nil {
		t.Fatal("could not load the saved local delivery setting")
	}
	service := CheckoutService{Store: PostgresCheckoutStore{DB: db}, OrderTokenSecret: testOrderTokenSecret}
	receipt, err := service.Place(ctx, CheckoutRequest{
		IdempotencyKey: "checkout-signed-in-0001", CustomerID: customerID, CustomerName: "QA", CustomerPhone: "01712345678", CustomerEmail: "qa@example.test",
		ShippingAddress: "Local", City: "Dhaka", ExpectedDeliveryFee: &fee, Items: []CheckoutItem{{ProductID: id, Quantity: 1}},
	})
	if err != nil {
		t.Fatal("local signed-in checkout could not persist an order")
	}
	t.Cleanup(func() {
		if _, err := db.ExecContext(context.Background(), `DELETE FROM orders WHERE id = $1`, receipt.ID); err != nil {
			t.Error("could not remove local order fixture")
		}
	})
	var saved sql.NullInt64
	if err := db.QueryRowContext(ctx, `SELECT customer_id FROM orders WHERE id = $1`, receipt.ID).Scan(&saved); err != nil || saved.Int64 != customerID {
		t.Fatalf("order customer = %v, want %d", saved, customerID)
	}
}

// TestOptionalEmailAndOrderNumbersPostgres saves a guest order without an email and finds an order by its email.
func TestOptionalEmailAndOrderNumbersPostgres(t *testing.T) {
	db := localCheckoutDB(t)
	id := checkoutFixtureProduct(t, db, 2)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	settings := delivery.Service{Store: delivery.PostgresRepository{DB: db}}
	fee, err := settings.DeliveryFee(ctx, "Dhaka")
	if err != nil {
		t.Fatal("could not load the saved local delivery setting")
	}
	service := CheckoutService{Store: PostgresCheckoutStore{DB: db}, OrderTokenSecret: testOrderTokenSecret}
	numbers := map[string]string{}
	for key, email := range map[string]string{"checkout-no-email-0001": "", "checkout-numbers-0001": " QA-Numbers@Example.test "} {
		receipt, err := service.Place(ctx, CheckoutRequest{
			IdempotencyKey: key, CustomerName: "QA", CustomerPhone: "01712345678", CustomerEmail: email,
			ShippingAddress: "Local", City: "Dhaka", ExpectedDeliveryFee: &fee, Items: []CheckoutItem{{ProductID: id, Quantity: 1}},
		})
		if err != nil {
			t.Fatalf("checkout with email %q failed: %v", email, err)
		}
		numbers[email] = receipt.OrderNumber
		t.Cleanup(func() {
			if _, err := db.ExecContext(context.Background(), `DELETE FROM orders WHERE id = $1`, receipt.ID); err != nil {
				t.Error("could not remove local order fixture")
			}
		})
	}
	list, err := (PostgresReader{DB: db}).OrdersByEmail(ctx, "qa-numbers@example.test", 10)
	if err != nil || len(list) != 1 || list[0].OrderNumber != numbers[" QA-Numbers@Example.test "] || list[0].PlacedAt.IsZero() {
		t.Fatalf("orders by email = %+v, err=%v", list, err)
	}
}
