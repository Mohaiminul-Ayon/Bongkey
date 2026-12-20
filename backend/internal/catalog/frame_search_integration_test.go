package catalog

import (
	"context"
	"database/sql"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"bongkey/backend/internal/config"
	_ "github.com/lib/pq"
)

// TestSearchFramesPostgres proves the assistant search reads colour options, option prices and stock, and
// respects type, gender, shape and hidden frames in local PostgreSQL.
func TestSearchFramesPostgres(t *testing.T) {
	if os.Getenv("RUN_LOCAL_DB_QA") != "1" {
		t.Skip("set RUN_LOCAL_DB_QA=1 for local PostgreSQL frame search QA")
	}
	cfg, err := config.Load()
	if err != nil {
		t.Fatal("local app configuration is not ready")
	}
	parsed, err := url.Parse(cfg.DatabaseURL)
	if err != nil || (parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "::1") {
		t.Fatal("frame search QA accepts only a local PostgreSQL URL")
	}
	db, err := sql.Open("postgres", cfg.DatabaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		t.Fatal("local PostgreSQL is not reachable")
	}
	for _, name := range []string{"008_product_variants.sql", "026_product_gallery.sql", "030_frame_shapes.sql"} {
		migration, err := os.ReadFile(filepath.Join(cfg.ProjectRoot, "backend", "migrations", name))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, string(migration)); err != nil {
			t.Fatal(err)
		}
	}

	prefix := fmt.Sprintf("qa-search-%d-%d", os.Getpid(), time.Now().UnixNano())
	var created []int
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		for _, id := range created {
			if _, err := db.ExecContext(cleanupCtx, `DELETE FROM products WHERE parent_product_id = $1`, id); err != nil {
				t.Error(err)
			}
			if _, err := db.ExecContext(cleanupCtx, `DELETE FROM products WHERE id = $1`, id); err != nil {
				t.Error(err)
			}
		}
	})
	// insert adds one featured main frame, so it sorts ahead of the sample catalog.
	insert := func(suffix, frameType, gender, shape, colour string, price, stock int, active bool) int {
		var id int
		if err := db.QueryRowContext(ctx, `
			INSERT INTO products (name, slug, price, frame_type, gender, shapes, color, size, stock_quantity, is_featured, is_active)
			VALUES ($1, $1, $2, $3, $4, ARRAY[$5]::TEXT[], $6, 'M', $7, true, $8) RETURNING id`,
			prefix+"-"+suffix, price, frameType, gender, shape, colour, stock, active).Scan(&id); err != nil {
			t.Fatal(err)
		}
		created = append(created, id)
		return id
	}
	// The brown main frame is sold out; only its black option can be sold.
	menRoundID := insert("men-round", "prescription_ready", "men", "round", "Brown", 1000, 0, true)
	insert("women-sun", "sunglass", "women", "aviator", "Crystal Clear", 2000, 3, true)
	insert("hidden", "prescription_ready", "unisex", "round", "Black", 900, 5, false)
	repo := PostgresProductRepository{DB: db}
	if _, err := repo.CreateVariant(ctx, menRoundID, VariantInput{SKU: fmt.Sprintf("QA-SEARCH-%d", menRoundID), Color: "Matte Black", Size: "M", Price: 1400, StockQuantity: 2}); err != nil {
		t.Fatal(err)
	}
	service := ProductService{Repository: repo}
	find := func(search FrameSearch) FrameSearchResult {
		result, err := service.SearchFrames(ctx, search)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	frame := func(result FrameSearchResult, suffix string) *FrameMatch {
		for i := range result.Frames {
			if result.Frames[i].Slug == prefix+"-"+suffix {
				return &result.Frames[i]
			}
		}
		return nil
	}

	result := find(FrameSearch{Type: "eyeglasses", Gender: "men", Shape: "round", Colour: "black"})
	menRound := frame(result, "men-round")
	if menRound == nil || len(menRound.Options) != 1 || menRound.Options[0].Colour != "Matte Black" || menRound.Options[0].Price != 1400 {
		t.Fatalf("men round frame = %+v, want only its in-stock black option at 1400", menRound)
	}
	if menRound.Type != "eyeglasses" || !slices.Equal(menRound.Shapes, []string{"round"}) {
		t.Fatalf("frame details = %+v", menRound)
	}
	if frame(result, "hidden") != nil || frame(result, "women-sun") != nil {
		t.Fatalf("hidden or sunglass frame returned: %+v", result.Frames)
	}

	if frame(find(FrameSearch{Gender: "men", Shape: "round", MaxPrice: 1200}), "men-round") != nil {
		t.Fatal("price must come from the in-stock option (1400), not the sold-out main frame (1000)")
	}
	if frame(find(FrameSearch{Gender: "men", Shape: "aviator"}), "women-sun") != nil {
		t.Fatal("a women's frame was offered to men")
	}

	result = find(FrameSearch{Type: "sunglasses", Gender: "women", Shape: "aviator", Colour: "white"})
	if frame(result, "women-sun") != nil {
		t.Fatal("white matched Crystal Clear by name")
	}
	if len(result.Frames) == 0 && !slices.Contains(result.OtherColours, "Crystal Clear") {
		t.Fatalf("other colours = %v, want Crystal Clear offered", result.OtherColours)
	}
}
