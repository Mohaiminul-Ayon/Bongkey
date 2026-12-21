package auth

import (
	"context"
	"database/sql"
	"errors"
	"strconv"

	"bongkey/backend/internal/security"
)

// ErrEmailProof means the email code's proof is wrong or older than ten minutes.
var ErrEmailProof = errors.New("invalid email proof")

// PasswordStore saves a new password for a current account and returns whose it is.
type PasswordStore interface {
	SetAdminPassword(ctx context.Context, email, passwordHash string) (Admin, error)
}

// PasswordService lets the owner and moderators replace their own password. Both ways end every older session and
// hand back a new one.
type PasswordService struct {
	Accounts AdminRepository
	Store    PasswordStore
	Limiter  LoginLimiter
	Secret   string
}

// Change replaces the signed-in person's password after checking the current one, so an open computer is not enough.
// Attempts are limited per account.
func (s PasswordService) Change(ctx context.Context, id int64, current, next string) (string, error) {
	attempts, err := s.Limiter.Count(ctx, security.EmailKey(s.Secret, "admin-password", strconv.FormatInt(id, 10)))
	if err != nil {
		return "", err
	}
	if attempts > loginAttemptsPerWindow {
		return "", ErrLoginLimited
	}
	admin, err := s.Accounts.ByID(ctx, id)
	if err != nil {
		return "", err
	}
	if admin, err = s.Accounts.ByEmail(ctx, admin.Email); err != nil {
		return "", err
	}
	if !security.CheckPassword(admin.PasswordHash, current) {
		return "", ErrInvalidCredentials
	}
	return s.set(ctx, admin.Email, next)
}

// Reset is "forgot password": the email-code proof shows the person owns the account's email.
func (s PasswordService) Reset(ctx context.Context, emailProof, next string) (string, error) {
	email, err := security.VerifyEmailProof(s.Secret, emailProof)
	if err != nil {
		return "", ErrEmailProof
	}
	return s.set(ctx, email, next)
}

// set stores the password and signs the person in again.
func (s PasswordService) set(ctx context.Context, email, password string) (string, error) {
	hash, err := hashStaffPassword(password)
	if err != nil {
		return "", err
	}
	admin, err := s.Store.SetAdminPassword(ctx, email, hash)
	if err != nil {
		return "", err
	}
	return security.IssueAdminToken(s.Secret, admin.ID, admin.Role)
}

// SetAdminPassword replaces the password, ends older sessions and drops an unused invite link.
func (r PostgresRepository) SetAdminPassword(ctx context.Context, email, passwordHash string) (Admin, error) {
	var admin Admin
	err := r.DB.QueryRowContext(ctx, `
		UPDATE admins SET password_hash = $2, invite_hash = '', invite_expires_at = NULL, sessions_valid_from = NOW(), updated_at = NOW()
		WHERE LOWER(email) = LOWER($1) AND removed_at IS NULL
		RETURNING id, role`, email, passwordHash).Scan(&admin.ID, &admin.Role)
	if errors.Is(err, sql.ErrNoRows) {
		return Admin{}, ErrStaffNotFound
	}
	return admin, err
}
