package security

import (
	"errors"
	"strconv"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const adminIssuer = "bongkey-api"
const adminAudience = "bongkey-admin"
const adminSessionLifetime = 24 * time.Hour

// The two admin roles. What each may do is decided by the routes, from the role in the database.
const (
	RoleOwner     = "owner"
	RoleModerator = "moderator"
)

var errInvalidAdminToken = errors.New("invalid admin token")

type adminClaims struct {
	Role string `json:"role"`
	jwt.RegisteredClaims
}

// AdminSession is what a verified token says; the caller must still compare it with the current account.
type AdminSession struct {
	ID       int64
	Role     string
	IssuedAt time.Time
}

// validAdminRole reports whether role may hold an admin session.
func validAdminRole(role string) bool { return role == RoleOwner || role == RoleModerator }

// IssueAdminToken creates a short-lived owner or moderator session after credentials are checked.
func IssueAdminToken(secret string, id int64, role string) (string, error) {
	if len(secret) < 32 || id <= 0 || !validAdminRole(role) {
		return "", errInvalidAdminToken
	}
	now := time.Now()
	claims := adminClaims{
		Role: role,
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    adminIssuer,
			Subject:   strconv.FormatInt(id, 10),
			Audience:  jwt.ClaimStrings{adminAudience},
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(adminSessionLifetime)),
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(secret))
}

// VerifyAdminToken accepts only signed, unexpired owner or moderator tokens for this API.
func VerifyAdminToken(secret, raw string) (AdminSession, error) {
	if len(secret) < 32 {
		return AdminSession{}, errInvalidAdminToken
	}
	claims := &adminClaims{}
	token, err := jwt.ParseWithClaims(raw, claims, func(*jwt.Token) (any, error) {
		return []byte(secret), nil
	}, jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}), jwt.WithExpirationRequired(),
		jwt.WithIssuer(adminIssuer), jwt.WithAudience(adminAudience), jwt.WithIssuedAt())
	if err != nil || !token.Valid || !validAdminRole(claims.Role) || claims.IssuedAt == nil {
		return AdminSession{}, errInvalidAdminToken
	}
	id, err := strconv.ParseInt(claims.Subject, 10, 64)
	if err != nil || id <= 0 {
		return AdminSession{}, errInvalidAdminToken
	}
	return AdminSession{ID: id, Role: claims.Role, IssuedAt: claims.IssuedAt.Time}, nil
}
