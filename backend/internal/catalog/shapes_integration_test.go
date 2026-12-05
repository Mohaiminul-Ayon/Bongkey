package catalog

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

// TestFrameShapesPostgres saves a frame with two shapes, checks a colour option copies them and the database refuses
// an unknown shape, then changes and resets a shape picture, only on the developer's local database.
func TestFrameShapesPostgres(t *testing.T) {
	if os.Getenv("RUN_LOCAL_DB_QA") != "1" {
		t.Skip("set RUN_LOCAL_DB_QA=1 for local PostgreSQL shape QA")
	}
	cfg, err := config.Load()
	if err != nil {
		t.Fatal("local app configuration is not ready")
	}
	parsed, err := url.Parse(cfg.DatabaseURL)
	if err != nil || (parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "::1") {
		t.Fatal("shape QA accepts only a local PostgreSQL URL")
	}
	db, err := sql.Open("postgres", cfg.DatabaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	migration, err := os.ReadFile(filepath.Join(cfg.ProjectRoot, "backend", "migrations", "030_frame_shapes.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, string(migration)); err != nil {
		t.Fatal(err)
	}
	var categoryID int
	if err := db.QueryRowContext(ctx, `SELECT id FROM categories ORDER BY id LIMIT 1`).Scan(&categoryID); err != nil {
		t.Skip("local catalog has no category to test with")
	}

	service := ProductService{Repository: PostgresProductRepository{DB: db}}
	saved, err := service.Save(ctx, 0, ProductInput{CategoryID: categoryID, Name: "QA shape frame", Slug: fmt.Sprintf("qa-shape-%d", time.Now().UnixNano()),
		Price: 100, Color: "Black", Size: "M", Shapes: []string{"oval", "round", "oval"}})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = db.Exec(`DELETE FROM products WHERE parent_product_id = $1`, saved.ID)
		_, _ = db.Exec(`DELETE FROM products WHERE id = $1`, saved.ID)
	})
	if len(saved.Shapes) != 2 || saved.Shapes[0] != "round" || saved.Shapes[1] != "oval" {
		t.Fatalf("saved shapes %v, want [round oval]", saved.Shapes)
	}
	option, err := service.CreateVariant(ctx, saved.ID, VariantInput{SKU: fmt.Sprintf("QA-SHAPE-%d", saved.ID), Color: "Blue", Size: "M", Price: 100})
	if err != nil {
		t.Fatal(err)
	}
	if len(option.Shapes) != 2 {
		t.Fatalf("colour option shapes %v, want the main frame's", option.Shapes)
	}
	if _, err := db.ExecContext(ctx, `UPDATE products SET shapes = '{heart}' WHERE id = $1`, saved.ID); err == nil {
		t.Fatal("the database must refuse an unknown shape")
	}

	shapes := ShapeService{Store: PostgresShapeStore{DB: db}}
	before, err := shapes.List(ctx)
	if err != nil || len(before) != len(FrameShapes) {
		t.Fatalf("shapes %+v %v", before, err)
	}
	t.Cleanup(func() {
		_, _ = db.Exec(`UPDATE frame_shapes SET image_url = $1, sunglass_image_url = $2 WHERE shape = 'wayfarer'`, before[7].ImageURL, before[7].SunglassImageURL)
	})
	if err := shapes.SetImage(ctx, "wayfarer", EyeglassesPicture, "/uploads/products/qa-wayfarer.jpg"); err != nil {
		t.Fatal(err)
	}
	if err := shapes.SetImage(ctx, "wayfarer", SunglassesPicture, "/uploads/products/qa-wayfarer-sun.jpg"); err != nil {
		t.Fatal(err)
	}
	after, err := shapes.List(ctx)
	if err != nil || after[7].Key != "wayfarer" || after[7].ImageURL != "/uploads/products/qa-wayfarer.jpg" || after[7].SunglassImageURL != "/uploads/products/qa-wayfarer-sun.jpg" {
		t.Fatalf("after %+v %v", after, err)
	}
}
