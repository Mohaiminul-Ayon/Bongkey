package auth

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"bongkey/backend/internal/security"
)

// ErrInvalidCredentials hides whether the email or password was wrong.
var ErrInvalidCredentials = errors.New("invalid email or password")

// ErrLoginLimited means this client made too many login attempts and must wait.
var ErrLoginLimited = errors.New("too many admin login attempts")

// loginAttemptsPerWindow bounds password guessing per client IP across all backend instances.
const loginAttemptsPerWindow = 10

// ErrInvalidSession hides whether a token or its admin account was invalid.
var ErrInvalidSession = errors.New("invalid admin session")

// Admin is one owner or moderator account. Sessions issued before SessionsValidFrom are refused.
type Admin struct {
	ID           int64
	Name         string
	Email        string
	PasswordHash string
	Role         string

	SessionsValidFrom time.Time
}

// AdminRepository supplies identities without exposing SQL to business rules.
type AdminRepository interface {
	ByEmail(context.Context, string) (Admin, error)
	ByID(context.Context, int64) (Admin, error)
}

// PostgresRepository reads current admin identity and role from PostgreSQL.
type PostgresRepository struct{ DB *sql.DB }

// ByEmail loads the account needed for a password login, ignoring letter case; a removed account counts as missing.
func (r PostgresRepository) ByEmail(ctx context.Context, email string) (Admin, error) {
	var admin Admin
	err := r.DB.QueryRowContext(ctx, `SELECT id, name, email, password_hash, role FROM admins WHERE LOWER(email) = LOWER($1) AND removed_at IS NULL`, email).
		Scan(&admin.ID, &admin.Name, &admin.Email, &admin.PasswordHash, &admin.Role)
	return admin, err
}

// ByID reads the current account on every protected request, so a removal or a new password takes effect at once.
func (r PostgresRepository) ByID(ctx context.Context, id int64) (Admin, error) {
	var admin Admin
	var validFrom sql.NullTime
	err := r.DB.QueryRowContext(ctx, `SELECT id, name, email, role, sessions_valid_from FROM admins WHERE id = $1 AND removed_at IS NULL`, id).
		Scan(&admin.ID, &admin.Name, &admin.Email, &admin.Role, &validFrom)
	admin.SessionsValidFrom = validFrom.Time
	return admin, err
}

// LoginLimiter counts one login attempt for a hashed client key and returns the attempts in its window.
type LoginLimiter interface {
	Count(context.Context, string) (int, error)
}

// PostgresLoginLimiter keeps login attempt windows in PostgreSQL so every instance shares one budget.
type PostgresLoginLimiter struct{ DB *sql.DB }

// Count increments the client's 15-minute window atomically and prunes a bounded batch of stale rows.
func (l PostgresLoginLimiter) Count(ctx context.Context, clientKey string) (int, error) {
	if _, err := l.DB.ExecContext(ctx, `DELETE FROM admin_login_limits WHERE client_key IN (SELECT client_key FROM admin_login_limits WHERE window_start < NOW() - INTERVAL '1 day' LIMIT 100)`); err != nil {
		return 0, err
	}
	var attempts int
	err := l.DB.QueryRowContext(ctx, `
		INSERT INTO admin_login_limits (client_key, window_start, attempt_count)
		VALUES ($1, NOW(), 1)
		ON CONFLICT (client_key) DO UPDATE SET
			attempt_count = CASE WHEN admin_login_limits.window_start < NOW() - INTERVAL '15 minutes' THEN 1 ELSE admin_login_limits.attempt_count + 1 END,
			window_start = CASE WHEN admin_login_limits.window_start < NOW() - INTERVAL '15 minutes' THEN NOW() ELSE admin_login_limits.window_start END
		RETURNING attempt_count
	`, clientKey).Scan(&attempts)
	return attempts, err
}

// Service owns password and current-role checks for admin sessions.
type Service struct {
	Repository AdminRepository
	Limiter    LoginLimiter
	JWTSecret  string
}

// Login rate-limits the client, then checks the stored password before issuing a session for the
// account's role. An unknown email costs the same hashing work, so timing does not reveal who has an account.
func (s Service) Login(ctx context.Context, email, password, remoteIP string) (Admin, string, error) {
	if s.Limiter == nil || remoteIP == "" {
		return Admin{}, "", errors.New("admin login limiter is not configured")
	}
	attempts, err := s.Limiter.Count(ctx, security.EmailKey(s.JWTSecret, "admin-login-ip", remoteIP))
	if err != nil {
		return Admin{}, "", err
	}
	if attempts > loginAttemptsPerWindow {
		return Admin{}, "", ErrLoginLimited
	}
	admin, err := s.Repository.ByEmail(ctx, email)
	if errors.Is(err, sql.ErrNoRows) {
		security.CheckPassword("", password)
		return Admin{}, "", ErrInvalidCredentials
	}
	if err != nil {
		return Admin{}, "", err
	}
	if !security.CheckPassword(admin.PasswordHash, password) || (admin.Role != security.RoleOwner && admin.Role != security.RoleModerator) {
		return Admin{}, "", ErrInvalidCredentials
	}
	token, err := security.IssueAdminToken(s.JWTSecret, admin.ID, admin.Role)
	if err != nil {
		return Admin{}, "", err
	}
	return admin, token, nil
}

// Authenticate requires a valid token whose account still exists with the same role and has not been signed out since.
func (s Service) Authenticate(ctx context.Context, token string) (Admin, error) {
	session, err := security.VerifyAdminToken(s.JWTSecret, token)
	if err != nil {
		return Admin{}, ErrInvalidSession
	}
	admin, err := s.Repository.ByID(ctx, session.ID)
	if errors.Is(err, sql.ErrNoRows) {
		return Admin{}, ErrInvalidSession
	}
	if err != nil {
		return Admin{}, err
	}
	// Token times are whole seconds, so the cut-off is compared in whole seconds too.
	if admin.ID != session.ID || admin.Role != session.Role || session.IssuedAt.Unix() < admin.SessionsValidFrom.Unix() {
		return Admin{}, ErrInvalidSession
	}
	return admin, nil
}
