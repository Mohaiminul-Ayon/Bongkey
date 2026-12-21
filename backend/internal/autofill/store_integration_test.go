package autofill

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"testing"
	"time"

	"bongkey/backend/internal/config"
	_ "github.com/lib/pq"
)

// TestLearnPostgres proves, on a local database only, that a saved product's changes come back as a correction, that a
// later edit replaces them, and that one suggestion cannot be used for a second product.
func TestLearnPostgres(t *testing.T) {
	if os.Getenv("RUN_LOCAL_DB_QA") != "1" {
		t.Skip("set RUN_LOCAL_DB_QA=1 for local PostgreSQL autofill QA")
	}
	cfg, err := config.Load()
	if err != nil {
		t.Fatal("local app configuration is not ready")
	}
	parsed, err := url.Parse(cfg.DatabaseURL)
	if err != nil || (parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "::1") {
		t.Fatal("autofill QA accepts only a local PostgreSQL URL")
	}
	db, err := sql.Open("postgres", cfg.DatabaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	migration, err := os.ReadFile(filepath.Join(cfg.ProjectRoot, "backend", "migrations", "038_product_autofill.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, string(migration)); err != nil {
		t.Fatal(err)
	}

	store := PostgresStore{DB: db}
	id, before, err := store.Start(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.Exec(`DELETE FROM product_suggestions WHERE id = $1`, id) })
	products := make([]int, 2)
	for i := range products {
		if err := db.QueryRowContext(ctx, `INSERT INTO products (name, slug, price, sku) VALUES ('QA autofill', $1, 100, $1) RETURNING id`, fmt.Sprintf("qa-autofill-%d-%d", i, time.Now().UnixNano())).Scan(&products[i]); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _, _ = db.Exec(`DELETE FROM products WHERE id = $1`, products[i]) })
	}
	if before < 1 {
		t.Fatalf("today = %d, want this request counted", before)
	}
	if err := store.SaveSuggested(ctx, id, Fields{Name: "AI name", Shapes: []string{"round"}}); err != nil {
		t.Fatal(err)
	}
	for _, step := range []struct {
		id      int64
		product int
		name    string
		want    string
	}{
		{id, products[0], "Moderator name", "Moderator name"},
		{id, products[1], "Another product", "Moderator name"},
		{0, products[1], "Edit without a suggestion", "Moderator name"},
		{0, products[0], "Owner name", "Owner name"},
	} {
		if err := store.Learn(ctx, step.id, step.product, Fields{Name: step.name, Shapes: []string{"round"}}); err != nil {
			t.Fatal(err)
		}
		list, err := store.Corrections(ctx, 1)
		if err != nil || len(list) != 1 || list[0].Suggested.Name != "AI name" || list[0].Final.Name != step.want {
			t.Fatalf("after %q: corrections = %+v (%v), want final %q", step.name, list, err, step.want)
		}
	}
	if err := store.Learn(ctx, 0, products[0], Fields{Name: "AI name", Shapes: []string{"round"}}); err != nil {
		t.Fatal(err)
	}
	if list, err := store.Corrections(ctx, 1); err != nil || (len(list) == 1 && list[0].Suggested.Name == "AI name") {
		t.Fatalf("an unchanged answer is not a correction: %+v (%v)", list, err)
	}
}
