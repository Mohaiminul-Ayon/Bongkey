package assistant

import (
	"context"
	"database/sql"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"

	"bongkey/backend/internal/config"
	_ "github.com/lib/pq"
)

// TestDailyCounterPostgres proves parallel starts each get their own number, so two servers cannot both let the
// last allowed conversation through.
func TestDailyCounterPostgres(t *testing.T) {
	if os.Getenv("RUN_LOCAL_DB_QA") != "1" {
		t.Skip("set RUN_LOCAL_DB_QA=1 for local PostgreSQL assistant counter QA")
	}
	cfg, err := config.Load()
	if err != nil {
		t.Fatal("local app configuration is not ready")
	}
	parsed, err := url.Parse(cfg.DatabaseURL)
	if err != nil || (parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "::1") {
		t.Fatal("assistant counter QA accepts only a local PostgreSQL URL")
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
	migration, err := os.ReadFile(filepath.Join(cfg.ProjectRoot, "backend", "migrations", "035_assistant_sessions.sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, string(migration)); err != nil {
		t.Fatal(err)
	}

	const starts = 20
	counter := PostgresDailyCounter{DB: db}
	// Take the starts back off today's count afterwards, so the local shop's real count is unchanged.
	t.Cleanup(func() {
		cleanupCtx, cleanupCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cleanupCancel()
		if _, err := db.ExecContext(cleanupCtx, `UPDATE assistant_daily_sessions SET started = started - $1 WHERE day = (NOW() AT TIME ZONE 'Asia/Dhaka')::DATE`, starts); err != nil {
			t.Error(err)
		}
	})
	numbers := make([]int, starts)
	errs := make([]error, starts)
	var wg sync.WaitGroup
	for i := range starts {
		wg.Add(1)
		// Each goroutine is owned by this test, writes only its own slot, and ends after one statement.
		go func() {
			defer wg.Done()
			numbers[i], errs[i] = counter.StartToday(ctx)
		}()
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			t.Fatal(err)
		}
	}
	slices.Sort(numbers)
	for i := 1; i < starts; i++ {
		if numbers[i] != numbers[i-1]+1 {
			t.Fatalf("numbers %v: every start must get its own count", numbers)
		}
	}
}
