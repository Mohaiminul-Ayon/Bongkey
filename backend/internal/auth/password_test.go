package auth

import (
	"context"
	"errors"
	"testing"

	"bongkey/backend/internal/security"

	"golang.org/x/crypto/bcrypt"
)

// passwordStub remembers which account got a new password.
type passwordStub struct{ email string }

// SetAdminPassword accepts only the owner's email.
func (s *passwordStub) SetAdminPassword(_ context.Context, email, _ string) (Admin, error) {
	if email != "owner@example.test" {
		return Admin{}, ErrStaffNotFound
	}
	s.email = email
	return Admin{ID: 3, Role: security.RoleOwner}, nil
}

// TestChangeAndResetPassword needs the current password or a fresh email proof, applies the length rule and limits
// guessing of the current password.
func TestChangeAndResetPassword(t *testing.T) {
	hash, err := bcrypt.GenerateFromPassword([]byte("old-test-password"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	store := &passwordStub{}
	service := PasswordService{Accounts: fakeRepository{admin: Admin{ID: 3, Email: "owner@example.test", PasswordHash: string(hash), Role: security.RoleOwner}}, Store: store, Limiter: &countingLimiter{}, Secret: testSecret}
	if _, err := service.Change(ctx, 3, "wrong", "new-test-password"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("wrong current password: %v", err)
	}
	if _, err := service.Change(ctx, 3, "old-test-password", "short"); !errors.Is(err, ErrStaffPassword) || store.email != "" {
		t.Fatalf("short password: %v", err)
	}
	token, err := service.Change(ctx, 3, "old-test-password", "new-test-password")
	if err != nil || store.email == "" {
		t.Fatalf("change: %v", err)
	}
	if session, err := security.VerifyAdminToken(testSecret, token); err != nil || session.ID != 3 {
		t.Fatalf("new session = %+v %v", session, err)
	}
	for range loginAttemptsPerWindow {
		_, err = service.Change(ctx, 3, "wrong", "new-test-password")
	}
	if !errors.Is(err, ErrLoginLimited) {
		t.Fatalf("guessing was not limited: %v", err)
	}

	if _, err := service.Reset(ctx, "made-up", "new-test-password"); !errors.Is(err, ErrEmailProof) {
		t.Fatalf("made-up proof: %v", err)
	}
	for email, want := range map[string]error{"owner@example.test": nil, "customer@example.test": ErrStaffNotFound} {
		proof, err := security.IssueEmailProof(testSecret, email)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := service.Reset(ctx, proof, "new-test-password"); !errors.Is(err, want) {
			t.Fatalf("%s: %v, want %v", email, err, want)
		}
	}
}
