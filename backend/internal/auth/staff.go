package auth

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"bongkey/backend/internal/mail"
	"bongkey/backend/internal/security"
	"github.com/lib/pq"
)

const (
	// inviteLifetime is how long a link works; it opens an account, so it should not lie around in a chat for long.
	inviteLifetime = 48 * time.Hour
	// minStaffPassword matches the first owner's rule: staff see customer phones, addresses and prescriptions.
	minStaffPassword = 12
)

var (
	// ErrInvalidStaff means the name or email cannot be used.
	ErrInvalidStaff = errors.New("invalid staff name or email")
	// ErrStaffExists means this email already has an account.
	ErrStaffExists = errors.New("staff email already used")
	// ErrStaffNotFound means there is no such current moderator; the owner's own account counts as not found.
	ErrStaffNotFound = errors.New("staff account not found")
	// ErrInviteInvalid hides whether a link was wrong, used, replaced or expired.
	ErrInviteInvalid = errors.New("invalid or expired invite")
	// ErrStaffPassword means the chosen password is too short or too long.
	ErrStaffPassword = errors.New("staff password must be 12 to 72 characters")
)

// StaffMember is one moderator on the owner's Staff page. HasPassword is false until the first link is used.
type StaffMember struct {
	ID              int64      `json:"id"`
	Name            string     `json:"name"`
	Email           string     `json:"email"`
	HasPassword     bool       `json:"has_password"`
	InviteExpiresAt *time.Time `json:"invite_expires_at"`
}

// Invite is a new link's secret. It is shown to the owner once; only its hash is stored.
type Invite struct {
	ID        int64     `json:"id"`
	Token     string    `json:"token"`
	ExpiresAt time.Time `json:"expires_at"`
}

// StaffStore persists moderator accounts.
type StaffStore interface {
	ListStaff(context.Context) ([]StaffMember, error)
	AddStaff(ctx context.Context, name, email, inviteHash string, expires time.Time) (int64, error)
	RenewInvite(ctx context.Context, id int64, inviteHash string, expires time.Time) error
	RemoveStaff(ctx context.Context, id int64) error
	AcceptInvite(ctx context.Context, inviteHash, passwordHash string) (string, error)
}

// StaffService lets the owner invite and remove moderators, and lets a moderator set a password from a link.
type StaffService struct {
	Store   StaffStore
	Limiter LoginLimiter
	Secret  string
}

// List returns the current moderators.
func (s StaffService) List(ctx context.Context) ([]StaffMember, error) { return s.Store.ListStaff(ctx) }

// Add creates a moderator without a password and returns the link's secret.
func (s StaffService) Add(ctx context.Context, name, email string) (Invite, error) {
	name, email = strings.TrimSpace(name), strings.ToLower(strings.TrimSpace(email))
	if length := len([]rune(name)); length < 2 || length > 80 || !mail.ValidAddress(email) {
		return Invite{}, ErrInvalidStaff
	}
	invite, hash, err := newInvite()
	if err != nil {
		return Invite{}, err
	}
	invite.ID, err = s.Store.AddStaff(ctx, name, email, hash, invite.ExpiresAt)
	if err != nil {
		return Invite{}, err
	}
	return invite, nil
}

// NewLink replaces a moderator's link, for one that expired or a forgotten password. The old link stops working;
// the old password works until the new one is set.
func (s StaffService) NewLink(ctx context.Context, id int64) (Invite, error) {
	invite, hash, err := newInvite()
	if err != nil {
		return Invite{}, err
	}
	invite.ID = id
	if err := s.Store.RenewInvite(ctx, id, hash, invite.ExpiresAt); err != nil {
		return Invite{}, err
	}
	return invite, nil
}

// Remove ends a moderator's access at once: password, link and open sessions.
func (s StaffService) Remove(ctx context.Context, id int64) error {
	return s.Store.RemoveStaff(ctx, id)
}

// Accept sets a moderator's own password from a link, once, and returns the email to sign in with.
// The caller is public, so attempts are limited per client before any password hashing.
func (s StaffService) Accept(ctx context.Context, token, password, remoteIP string) (string, error) {
	if s.Limiter == nil || remoteIP == "" {
		return "", errors.New("staff invite limiter is not configured")
	}
	attempts, err := s.Limiter.Count(ctx, security.EmailKey(s.Secret, "staff-invite-ip", remoteIP))
	if err != nil {
		return "", err
	}
	if attempts > loginAttemptsPerWindow {
		return "", ErrLoginLimited
	}
	if token == "" || len(token) > 128 {
		return "", ErrInviteInvalid
	}
	hash, err := hashStaffPassword(password)
	if err != nil {
		return "", err
	}
	return s.Store.AcceptInvite(ctx, security.SessionTokenHash(token), hash)
}

// hashStaffPassword applies the staff password rule and returns the hash to store.
func hashStaffPassword(password string) (string, error) {
	if len([]rune(password)) < minStaffPassword {
		return "", ErrStaffPassword
	}
	hash, err := security.HashPassword(password)
	if errors.Is(err, security.ErrWeakPassword) {
		return "", ErrStaffPassword
	}
	return hash, err
}

// newInvite makes an unguessable link secret and the hash to store.
func newInvite() (Invite, string, error) {
	token, hash, err := security.NewSessionToken()
	return Invite{Token: token, ExpiresAt: time.Now().Add(inviteLifetime)}, hash, err
}

// ListStaff reads moderators who still have access, oldest first.
func (r PostgresRepository) ListStaff(ctx context.Context) ([]StaffMember, error) {
	rows, err := r.DB.QueryContext(ctx, `
		SELECT id, name, email, password_hash <> '', invite_expires_at FROM admins
		WHERE role = 'moderator' AND removed_at IS NULL ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []StaffMember{}
	for rows.Next() {
		var m StaffMember
		if err := rows.Scan(&m.ID, &m.Name, &m.Email, &m.HasPassword, &m.InviteExpiresAt); err != nil {
			return nil, err
		}
		list = append(list, m)
	}
	return list, rows.Err()
}

// AddStaff inserts a moderator, or brings a removed one back without the old password. An email in use by the owner
// or a current moderator is refused.
func (r PostgresRepository) AddStaff(ctx context.Context, name, email, inviteHash string, expires time.Time) (int64, error) {
	var id int64
	err := r.DB.QueryRowContext(ctx, `
		INSERT INTO admins (name, email, password_hash, role, invite_hash, invite_expires_at)
		VALUES ($1, $2, '', 'moderator', $3, $4)
		ON CONFLICT (LOWER(email)) DO UPDATE SET name = EXCLUDED.name, password_hash = '', removed_at = NULL,
			invite_hash = EXCLUDED.invite_hash, invite_expires_at = EXCLUDED.invite_expires_at, updated_at = NOW()
		WHERE admins.role = 'moderator' AND admins.removed_at IS NOT NULL
		RETURNING id`, name, email, inviteHash, expires).Scan(&id)
	var pqErr *pq.Error
	if errors.Is(err, sql.ErrNoRows) || (errors.As(err, &pqErr) && pqErr.Code == "23505") {
		return 0, ErrStaffExists
	}
	return id, err
}

// RenewInvite stores a new link for a current moderator.
func (r PostgresRepository) RenewInvite(ctx context.Context, id int64, inviteHash string, expires time.Time) error {
	result, err := r.DB.ExecContext(ctx, `
		UPDATE admins SET invite_hash = $2, invite_expires_at = $3, updated_at = NOW()
		WHERE id = $1 AND role = 'moderator' AND removed_at IS NULL`, id, inviteHash, expires)
	return oneStaffRow(result, err)
}

// RemoveStaff clears the credentials. sessions_valid_from keeps an old session dead even if the person is invited again.
func (r PostgresRepository) RemoveStaff(ctx context.Context, id int64) error {
	result, err := r.DB.ExecContext(ctx, `
		UPDATE admins SET removed_at = NOW(), password_hash = '', invite_hash = '', invite_expires_at = NULL,
			sessions_valid_from = NOW(), updated_at = NOW()
		WHERE id = $1 AND role = 'moderator' AND removed_at IS NULL`, id)
	return oneStaffRow(result, err)
}

// AcceptInvite uses the link and sets the password in one statement, so two people with the same link cannot both win.
func (r PostgresRepository) AcceptInvite(ctx context.Context, inviteHash, passwordHash string) (string, error) {
	var email string
	err := r.DB.QueryRowContext(ctx, `
		UPDATE admins SET password_hash = $2, invite_hash = '', invite_expires_at = NULL,
			sessions_valid_from = NOW(), updated_at = NOW()
		WHERE invite_hash = $1 AND invite_hash <> '' AND invite_expires_at > NOW()
			AND role = 'moderator' AND removed_at IS NULL
		RETURNING email`, inviteHash, passwordHash).Scan(&email)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrInviteInvalid
	}
	return email, err
}

// oneStaffRow turns "no such moderator" into ErrStaffNotFound.
func oneStaffRow(result sql.Result, err error) error {
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err == nil && count == 0 {
		return ErrStaffNotFound
	}
	return err
}
