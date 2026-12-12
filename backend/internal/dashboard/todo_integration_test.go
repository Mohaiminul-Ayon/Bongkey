package dashboard

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"testing"
	"time"

	"bongkey/backend/internal/config"
	_ "github.com/lib/pq"
)

// TestTodoCountsPostgres runs the count query against the real tables and checks that a new call-back
// raises its count by one, only on the developer's local database (RUN_LOCAL_DB_QA=1).
func TestTodoCountsPostgres(t *testing.T) {
	if os.Getenv("RUN_LOCAL_DB_QA") != "1" {
		t.Skip("set RUN_LOCAL_DB_QA=1 for local PostgreSQL to-do QA")
	}
	cfg, err := config.Load()
	if err != nil {
		t.Fatal("local app configuration is not ready")
	}
	parsed, err := url.Parse(cfg.DatabaseURL)
	if err != nil || (parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "::1") {
		t.Fatal("to-do QA accepts only a local PostgreSQL URL")
	}
	db, err := sql.Open("postgres", cfg.DatabaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	reader := Reader{DB: db}
	before, err := reader.Todo(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var id int64
	if err := db.QueryRowContext(ctx, `INSERT INTO callback_requests (name, phone, message) VALUES ('QA Todo', '01700000000', 'to-do count check') RETURNING id`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.Exec(`DELETE FROM callback_requests WHERE id = $1`, id) })
	after, err := reader.Todo(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if after.CallbacksOpen != before.CallbacksOpen+1 {
		t.Fatalf("call-backs before %d, after %d", before.CallbacksOpen, after.CallbacksOpen)
	}
}

// TestTotalsPostgres adds a delivered and a waiting order, plus a cancelled, a returned and a lost one, placed today and checks how each moves the
// sums, only on the developer's local database (RUN_LOCAL_DB_QA=1).
func TestTotalsPostgres(t *testing.T) {
	if os.Getenv("RUN_LOCAL_DB_QA") != "1" {
		t.Skip("set RUN_LOCAL_DB_QA=1 for local PostgreSQL totals QA")
	}
	cfg, err := config.Load()
	if err != nil {
		t.Fatal("local app configuration is not ready")
	}
	parsed, err := url.Parse(cfg.DatabaseURL)
	if err != nil || (parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "::1") {
		t.Fatal("totals QA accepts only a local PostgreSQL URL")
	}
	db, err := sql.Open("postgres", cfg.DatabaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	reader := Reader{DB: db}
	before, err := reader.Totals(ctx, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	var ids []int
	t.Cleanup(func() {
		for _, id := range ids {
			_, _ = db.Exec(`DELETE FROM orders WHERE id = $1`, id)
		}
	})
	stamp := time.Now().UnixNano()
	// subtotal, discount, delivery, total, paid, status
	for i, o := range [][]any{{2000, 200, 80, 1880, 80, "delivered"}, {5000, 0, 130, 5130, 5130, "pending"}, {9000, 0, 80, 9080, 9080, "cancelled"}, {700, 0, 80, 780, 80, "returned"}, {700, 0, 80, 780, 80, "lost"}} {
		var id int
		if err := db.QueryRowContext(ctx, `
			INSERT INTO orders (order_number, customer_name, customer_phone, shipping_address, city, subtotal, discount, delivery_fee, total, amount_paid, order_status)
			VALUES ($1, 'QA Totals', '01700000000', 'Local', 'Dhaka', $2, $3, $4, $5, $6, $7) RETURNING id`,
			fmt.Sprintf("QA-TOT-%d-%d", stamp, i), o[0], o[1], o[2], o[3], o[4], o[5]).Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	if _, err := db.ExecContext(ctx, `
		INSERT INTO return_requests (order_id, kind, message, status, outcome, refund_amount, refund_method, refunded_at, closed_at)
		VALUES ($1, 'defect', 'QA totals refund', 'closed', 'refunded', 500, 'cash', NOW(), NOW())`, ids[0]); err != nil {
		t.Fatal(err)
	}
	after, err := reader.Totals(ctx, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	for _, period := range []struct {
		name          string
		before, after Totals
	}{{"today", before.Today, after.Today}, {"last 7 days", before.Last7Days, after.Last7Days}, {"this month", before.ThisMonth, after.ThisMonth}} {
		b, a := period.before, period.after
		got := Totals{Orders: a.Orders - b.Orders, Sales: a.Sales - b.Sales, Discount: a.Discount - b.Discount, Delivery: a.Delivery - b.Delivery,
			Received: a.Received - b.Received, CollectedOnDelivery: a.CollectedOnDelivery - b.CollectedOnDelivery, ToCollect: a.ToCollect - b.ToCollect, Refunded: a.Refunded - b.Refunded}
		want := Totals{Orders: 2, Sales: 1800 + 5000, Discount: 200, Delivery: 210, Received: 80 + 5130, CollectedOnDelivery: 1800, ToCollect: 0, Refunded: 500}
		if got != want {
			t.Fatalf("%s changed by %+v, want %+v", period.name, got, want)
		}
	}
}

// TestBestSellerRowsPostgres adds an order with a colour option bought frame-only and its main frame bought with a
// lens package, plus a cancelled copy, and checks both rows land under the main frame and the package, only on the
// developer's local database (RUN_LOCAL_DB_QA=1).
func TestBestSellerRowsPostgres(t *testing.T) {
	if os.Getenv("RUN_LOCAL_DB_QA") != "1" {
		t.Skip("set RUN_LOCAL_DB_QA=1 for local PostgreSQL best-seller QA")
	}
	cfg, err := config.Load()
	if err != nil {
		t.Fatal("local app configuration is not ready")
	}
	parsed, err := url.Parse(cfg.DatabaseURL)
	if err != nil || (parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "::1") {
		t.Fatal("best-seller QA accepts only a local PostgreSQL URL")
	}
	db, err := sql.Open("postgres", cfg.DatabaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()

	var parentID, variantID, packageID int
	if err := db.QueryRowContext(ctx, `SELECT parent_product_id, id FROM products WHERE parent_product_id IS NOT NULL ORDER BY id LIMIT 1`).Scan(&parentID, &variantID); err != nil {
		t.Skip("local catalog has no colour option to test with")
	}
	if err := db.QueryRowContext(ctx, `SELECT id FROM lens_packages ORDER BY id LIMIT 1`).Scan(&packageID); err != nil {
		t.Skip("local catalog has no lens package to test with")
	}
	reader := Reader{DB: db}
	since := time.Now().Add(-time.Hour)
	count := func() (framePairs, frameSales, packagePairs, packageSales, frameOnly int) {
		frames, err := reader.frameRows(ctx, since)
		if err != nil {
			t.Fatal(err)
		}
		for _, f := range frames {
			if f.FrameID == parentID {
				framePairs, frameSales = framePairs+f.Pairs, frameSales+f.Sales
			}
		}
		lenses, err := reader.lensRows(ctx, since)
		if err != nil {
			t.Fatal(err)
		}
		for _, l := range lenses {
			switch {
			case l.Kind == "package" && l.PackageID == packageID:
				packagePairs, packageSales = packagePairs+l.Pairs, packageSales+l.Sales
			case l.Kind == "none":
				frameOnly += l.Pairs
			}
		}
		return
	}
	fp0, fs0, pp0, ps0, fo0 := count()

	var ids []int
	t.Cleanup(func() {
		for _, id := range ids {
			_, _ = db.Exec(`DELETE FROM orders WHERE id = $1`, id)
		}
	})
	stamp := time.Now().UnixNano()
	for i, status := range []string{"pending", "cancelled"} {
		var id int
		if err := db.QueryRowContext(ctx, `
			INSERT INTO orders (order_number, customer_name, customer_phone, shipping_address, city, subtotal, delivery_fee, total, order_status)
			VALUES ($1, 'QA Best', '01700000000', 'Local', 'Dhaka', 5500, 80, 5580, $2) RETURNING id`, fmt.Sprintf("QA-BEST-%d-%d", stamp, i), status).Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
		if _, err := db.ExecContext(ctx, `
			INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, total_price) VALUES ($1, $2, 'QA colour', 2, 1000, 2000);
			`, id, variantID); err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, `
			INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, total_price, lens_kind, lens_package_id, lens_name, lens_power, lens_price)
			VALUES ($1, $2, 'QA main', 1, 1500, 3500, 'package', $3, 'QA package', 'no_power', 2000)`, id, parentID, packageID); err != nil {
			t.Fatal(err)
		}
	}
	fp, fs, pp, ps, fo := count()
	if fp-fp0 != 3 || fs-fs0 != 3500 || pp-pp0 != 1 || ps-ps0 != 2000 || fo-fo0 != 2 {
		t.Fatalf("frame +%d pairs +%d taka, package +%d pairs +%d taka, frame only +%d; want 3, 3500, 1, 2000, 2",
			fp-fp0, fs-fs0, pp-pp0, ps-ps0, fo-fo0)
	}
}
