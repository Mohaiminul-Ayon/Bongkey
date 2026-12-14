package auth

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"bongkey/backend/internal/security"
	"golang.org/x/crypto/bcrypt"
)

// staffStub keeps what the service stores, so a test can see that only hashes reach storage.
type staffStub struct {
	StaffStore
	inviteHash, passwordHash string
	expires                  time.Time
}

// AddStaff records the link's hash.
func (s *staffStub) AddStaff(_ context.Context, _, _, hash string, expires time.Time) (int64, error) {
	s.inviteHash, s.expires = hash, expires
	return 7, nil
}

// AcceptInvite works once for the stored hash.
func (s *staffStub) AcceptInvite(_ context.Context, inviteHash, passwordHash string) (string, error) {
	if s.inviteHash == "" || inviteHash != s.inviteHash {
		return "", ErrInviteInvalid
	}
	s.inviteHash, s.passwordHash = "", passwordHash
	return "arman@example.test", nil
}

// TestInviteThenPassword covers the link's whole life: bad input, hashed storage, one use, and the attempt limit.
func TestInviteThenPassword(t *testing.T) {
	ctx := context.Background()
	store := &staffStub{}
	service := StaffService{Store: store, Limiter: &countingLimiter{}, Secret: testSecret}
	for _, bad := range [][2]string{{"", "arman@example.test"}, {"A", "arman@example.test"}, {"Arman", "not-an-email"}, {strings.Repeat("x", 81), "arman@example.test"}} {
		if _, err := service.Add(ctx, bad[0], bad[1]); !errors.Is(err, ErrInvalidStaff) {
			t.Fatalf("%v: %v", bad, err)
		}
	}
	invite, err := service.Add(ctx, " Arman ", "Arman@Example.test")
	if err != nil || invite.ID != 7 || len(invite.Token) != 64 || store.inviteHash == invite.Token || store.inviteHash != security.SessionTokenHash(invite.Token) {
		t.Fatalf("invite = %+v %v, stored %q", invite, err, store.inviteHash)
	}
	if left := time.Until(store.expires); left > inviteLifetime || left < inviteLifetime-time.Minute {
		t.Fatalf("link lasts %v", left)
	}
	if _, err := service.Accept(ctx, invite.Token, "short-pass1", "192.0.2.1"); !errors.Is(err, ErrStaffPassword) {
		t.Fatalf("11 characters: %v", err)
	}
	if _, err := service.Accept(ctx, invite.Token, strings.Repeat("x", 73), "192.0.2.1"); !errors.Is(err, ErrStaffPassword) {
		t.Fatalf("73 characters: %v", err)
	}
	if _, err := service.Accept(ctx, "wrong", "arman-own-password", "192.0.2.1"); !errors.Is(err, ErrInviteInvalid) {
		t.Fatalf("wrong link: %v", err)
	}
	email, err := service.Accept(ctx, invite.Token, "arman-own-password", "192.0.2.1")
	if err != nil || email != "arman@example.test" || !security.CheckPassword(store.passwordHash, "arman-own-password") {
		t.Fatalf("accept = %q %v", email, err)
	}
	if _, err := service.Accept(ctx, invite.Token, "another-password", "192.0.2.1"); !errors.Is(err, ErrInviteInvalid) {
		t.Fatalf("second use: %v", err)
	}
	for i := 0; i < loginAttemptsPerWindow; i++ {
		_, err = service.Accept(ctx, "guess", "arman-own-password", "192.0.2.9")
	}
	if !errors.Is(err, ErrInviteInvalid) {
		t.Fatalf("last allowed attempt: %v", err)
	}
	if _, err := service.Accept(ctx, "guess", "arman-own-password", "192.0.2.9"); !errors.Is(err, ErrLoginLimited) {
		t.Fatalf("over the limit: %v", err)
	}
	if _, err := (StaffService{Store: store, Secret: testSecret}).Accept(ctx, "guess", "arman-own-password", "192.0.2.9"); err == nil {
		t.Fatal("accept without a limiter must fail closed")
	}
}

// TestModeratorSession signs a moderator in, then ends the session by a role change and by a new password.
func TestModeratorSession(t *testing.T) {
	hash, err := bcrypt.GenerateFromPassword([]byte("arman-own-password"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	admin := Admin{ID: 5, Name: "Arman", PasswordHash: string(hash), Role: security.RoleModerator}
	service := Service{Repository: fakeRepository{admin: admin}, Limiter: &countingLimiter{}, JWTSecret: testSecret}
	_, token, err := service.Login(ctx, "arman@example.test", "arman-own-password", "192.0.2.1")
	if err != nil {
		t.Fatal(err)
	}
	if got, err := service.Authenticate(ctx, token); err != nil || got.Role != security.RoleModerator {
		t.Fatalf("session = %+v %v", got, err)
	}
	// The account became an owner's: the old moderator token must not carry over.
	service.Repository = fakeRepository{admin: Admin{ID: 5, Role: security.RoleOwner}}
	if _, err := service.Authenticate(ctx, token); !errors.Is(err, ErrInvalidSession) {
		t.Fatalf("token with another role: %v", err)
	}
	service.Repository = fakeRepository{admin: Admin{ID: 5, Role: security.RoleModerator, SessionsValidFrom: time.Now().Add(2 * time.Second)}}
	if _, err := service.Authenticate(ctx, token); !errors.Is(err, ErrInvalidSession) {
		t.Fatalf("session from before the new password: %v", err)
	}
	// Invited but no password yet: nothing signs in, not even an empty password.
	service.Repository = fakeRepository{admin: Admin{ID: 5, Role: security.RoleModerator}}
	if _, _, err := service.Login(ctx, "arman@example.test", "", "192.0.2.2"); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("login without a password set: %v", err)
	}
}
