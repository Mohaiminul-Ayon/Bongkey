package auth

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"bongkey/backend/internal/config"
	"bongkey/backend/internal/security"
	_ "github.com/lib/pq"
)

// TestStaffAccountsPostgres proves the rules only the database can hold: one winner per link, no second account on an
// email, the owner out of reach, and a removal that ends everything.
func TestStaffAccountsPostgres(t *testing.T) {
	if os.Getenv("RUN_LOCAL_DB_QA") != "1" {
		t.Skip("set RUN_LOCAL_DB_QA=1 for local PostgreSQL staff QA")
	}
	cfg, err := config.Load()
	if err != nil {
		t.Fatal("local app configuration is not ready")
	}
	parsed, err := url.Parse(cfg.DatabaseURL)
	if err != nil || (parsed.Hostname() != "localhost" && parsed.Hostname() != "127.0.0.1" && parsed.Hostname() != "::1") {
		t.Fatal("staff QA accepts only a local PostgreSQL URL")
	}
	db, err := sql.Open("postgres", cfg.DatabaseURL)
	if err != nil {
		t.Fatal("could not open local PostgreSQL")
	}
	t.Cleanup(func() { _ = db.Close() })
	migration, err := os.ReadFile(filepath.Join(cfg.ProjectRoot, "backend", "migrations", "034_staff_accounts.sql"))
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	// Twice, because the app applies every migration on each start.
	for range 2 {
		if _, err := db.ExecContext(ctx, string(migration)); err != nil {
			t.Fatal(err)
		}
	}
	email := fmt.Sprintf("qa-staff-%d@example.test", time.Now().UnixNano())
	t.Cleanup(func() { _, _ = db.Exec(`DELETE FROM admins WHERE email = $1`, email) })

	repo := PostgresRepository{DB: db}
	limiter := &countingLimiter{}
	staff := StaffService{Store: repo, Limiter: limiter, Secret: testSecret}
	login := Service{Repository: repo, Limiter: limiter, JWTSecret: testSecret}

	invite, err := staff.Add(ctx, "QA Arman", email)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := staff.Add(ctx, "QA Copy", "QA-"+email[3:]); !errors.Is(err, ErrStaffExists) {
		t.Fatalf("same email in other letters: %v", err)
	}

	// Five people open the same link at once; the statement lets exactly one set the password.
	var wg sync.WaitGroup
	results := make(chan error, 5)
	// The test owns these workers; each sends one result and exits, and Wait bounds their lifetime.
	for i := range 5 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := staff.Accept(ctx, invite.Token, "qa-own-password", fmt.Sprintf("192.0.2.%d", i+1))
			results <- err
		}()
	}
	wg.Wait()
	close(results)
	won := 0
	for err := range results {
		if err == nil {
			won++
		} else if !errors.Is(err, ErrInviteInvalid) {
			t.Fatal(err)
		}
	}
	if won != 1 {
		t.Fatalf("%d people used one link", won)
	}

	_, token, err := login.Login(ctx, "QA-"+email[3:], "qa-own-password", "192.0.2.50")
	if err != nil {
		t.Fatalf("login with other letter case: %v", err)
	}
	if got, err := login.Authenticate(ctx, token); err != nil || got.Role != security.RoleModerator || got.Name != "QA Arman" {
		t.Fatalf("session = %+v %v", got, err)
	}

	// An expired link is refused.
	renewed, err := staff.NewLink(ctx, invite.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `UPDATE admins SET invite_expires_at = NOW() - INTERVAL '1 second' WHERE id = $1`, invite.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := staff.Accept(ctx, renewed.Token, "qa-new-password", "192.0.2.60"); !errors.Is(err, ErrInviteInvalid) {
		t.Fatalf("expired link: %v", err)
	}

	// Removal ends the session and the password, and inviting again does not bring either back.
	if err := staff.Remove(ctx, invite.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := login.Authenticate(ctx, token); !errors.Is(err, ErrInvalidSession) {
		t.Fatalf("session after removal: %v", err)
	}
	if err := staff.Remove(ctx, invite.ID); !errors.Is(err, ErrStaffNotFound) {
		t.Fatalf("second removal: %v", err)
	}
	if _, err := staff.NewLink(ctx, invite.ID); !errors.Is(err, ErrStaffNotFound) {
		t.Fatalf("link for a removed person: %v", err)
	}
	again, err := staff.Add(ctx, "QA Arman", email)
	if err != nil || again.ID != invite.ID {
		t.Fatalf("invite again = %+v %v", again, err)
	}
	if _, _, err := login.Login(ctx, email, "qa-own-password", "192.0.2.50"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("old password after coming back: %v", err)
	}

	// The owner's account can be neither removed nor taken over through this page.
	var ownerID int64
	var ownerEmail string
	if err := db.QueryRowContext(ctx, `SELECT id, email FROM admins WHERE role = 'owner' ORDER BY id LIMIT 1`).Scan(&ownerID, &ownerEmail); err != nil {
		t.Fatal(err)
	}
	if err := staff.Remove(ctx, ownerID); !errors.Is(err, ErrStaffNotFound) {
		t.Fatalf("removed the owner: %v", err)
	}
	if _, err := staff.NewLink(ctx, ownerID); !errors.Is(err, ErrStaffNotFound) {
		t.Fatalf("link for the owner: %v", err)
	}
	if _, err := staff.Add(ctx, "QA Fake owner", ownerEmail); !errors.Is(err, ErrStaffExists) {
		t.Fatalf("second account on the owner's email: %v", err)
	}
}
