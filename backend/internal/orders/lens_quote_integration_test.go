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
	"bongkey/backend/internal/delivery"
	"bongkey/backend/internal/lensquotes"
	"bongkey/backend/internal/security"
)

// TestLensQuoteOneUsePostgres races two orders for one lens quote, checks the saved line takes the quote's lens and
// price, refuses another phone, and proves a cancelled order gives the quote back.
func TestLensQuoteOneUsePostgres(t *testing.T) {
	db := localCheckoutDB(t)
	cfg, err := config.Load()
	if err != nil {
		t.Fatal("local app configuration is not ready")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	for _, name := range []string{"022_audit_log.sql", "029_lens_quotes.sql"} {
		migration, err := os.ReadFile(filepath.Join(cfg.ProjectRoot, "backend", "migrations", name))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, string(migration)); err != nil {
			t.Fatalf("could not apply local migration %s: %v", name, err)
		}
	}
	productID := checkoutFixtureProduct(t, db, 3)
	letters, err := security.ReadableCode(8)
	if err != nil {
		t.Fatal(err)
	}
	code := "LQ" + letters
	var quoteID int64
	if err := db.QueryRowContext(ctx, `
		INSERT INTO lens_quotes (code, phone, product_id, description, price, expires_on)
		VALUES ($1, '01712345601', $2, 'QA -9.00 both, thin 1.67', 4500, CURRENT_DATE + 1) RETURNING id`, code, productID).Scan(&quoteID); err != nil {
		t.Fatalf("could not create lens quote fixture: %v", err)
	}
	// The log can never be cleaned, so a customer's phone must not enter it.
	var priceLogged, phoneLogged bool
	if err := db.QueryRowContext(ctx, `
		SELECT changes ? 'price', changes::text LIKE '%01712345601%' FROM audit_log
		WHERE table_name = 'lens_quotes' AND record_id = $1 AND action = 'insert'`, fmt.Sprint(quoteID)).Scan(&priceLogged, &phoneLogged); err != nil {
		t.Fatalf("could not read the lens quote audit entry: %v", err)
	}
	if !priceLogged || phoneLogged {
		t.Errorf("audit entry: price logged %v, phone logged %v; want the price without the phone", priceLogged, phoneLogged)
	}
	// Registered before any order exists, so it runs after the order cleanup below (cleanups run last-in first-out).
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		if _, err := db.ExecContext(cleanupCtx, `DELETE FROM lens_quotes WHERE id = $1`, quoteID); err != nil {
			t.Error("could not remove lens quote fixture")
		}
	})
	var orderIDs []int
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		for _, id := range orderIDs {
			if _, err := db.ExecContext(cleanupCtx, `DELETE FROM orders WHERE id = $1`, id); err != nil {
				t.Error("could not remove lens quote order fixture")
			}
		}
	})

	fee, err := delivery.Service{Store: delivery.PostgresRepository{DB: db}}.DeliveryFee(ctx, "Dhaka")
	if err != nil {
		t.Fatal("could not load the saved local delivery setting")
	}
	service := CheckoutService{Store: PostgresCheckoutStore{DB: db}, OrderTokenSecret: testOrderTokenSecret}
	request := func(key, phone string) CheckoutRequest {
		return CheckoutRequest{IdempotencyKey: fmt.Sprintf("%s-%d", key, time.Now().UnixNano()), CustomerName: "QA", CustomerPhone: phone, ShippingAddress: "Local", City: "Dhaka",
			ExpectedDeliveryFee: &fee, Items: []CheckoutItem{{ProductID: productID, Quantity: 1, LensKind: LensKindCustom, LensQuoteCode: code}}}
	}

	if _, err := service.Place(ctx, request("lens-quote-other-phone", "01712345699")); !errors.Is(err, lensquotes.ErrWrongPhone) {
		t.Fatalf("another phone: %v", err)
	}

	start := make(chan struct{})
	type result struct {
		receipt CheckoutReceipt
		err     error
	}
	results := make(chan result, 2)
	var workers sync.WaitGroup
	workers.Add(2)
	for i := range 2 {
		// The test owns both workers; the shared timeout bounds the quote row-lock wait and Wait observes completion.
		go func() {
			defer workers.Done()
			<-start
			receipt, err := service.Place(ctx, request(fmt.Sprintf("lens-quote-race-%d", i), "01712345601"))
			results <- result{receipt, err}
		}()
	}
	close(start)
	workers.Wait()
	close(results)
	var winner CheckoutReceipt
	used := 0
	for r := range results {
		switch {
		case r.err == nil:
			winner = r.receipt
			orderIDs = append(orderIDs, r.receipt.ID)
		case errors.Is(r.err, lensquotes.ErrUsed):
			used++
		default:
			t.Fatalf("unexpected checkout error: %v", r.err)
		}
	}
	if winner.ID == 0 || used != 1 {
		t.Fatalf("winner=%d used=%d, want one order and one rejection", winner.ID, used)
	}
	var savedQuote int64
	var description string
	var lensPrice, total int
	var final bool
	if err := db.QueryRowContext(ctx, `
		SELECT i.lens_quote_id, i.lens_request, i.lens_price, i.lens_price_final, o.total
		FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.id = $1`, winner.ID).Scan(&savedQuote, &description, &lensPrice, &final, &total); err != nil {
		t.Fatal(err)
	}
	if savedQuote != quoteID || description != "QA -9.00 both, thin 1.67" || lensPrice != 4500 || !final || total != 100+4500+fee {
		t.Fatalf("saved quote=%d description=%q lens=%d final=%v total=%d", savedQuote, description, lensPrice, final, total)
	}

	if order, err := (AccessService{Reader: PostgresReader{DB: db}}).Admin(ctx, fmt.Sprint(winner.ID)); err != nil || !order.LensOrder || !order.LensAgreed {
		t.Fatalf("a lens code order is agreed: lens=%v agreed=%v err=%v", order.LensOrder, order.LensAgreed, err)
	}

	if _, err := (FulfillmentService{Store: PostgresFulfillmentStore{DB: db}}).ChangeStatus(ctx, winner.ID, StatusChange{Status: "cancelled"}); err != nil {
		t.Fatalf("cancel: %v", err)
	}
	again, err := service.Place(ctx, request("lens-quote-again", "01712345601"))
	if err != nil {
		t.Fatalf("a cancelled order must give its lens quote back: %v", err)
	}
	orderIDs = append(orderIDs, again.ID)
}
