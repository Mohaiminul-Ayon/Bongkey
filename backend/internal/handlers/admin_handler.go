package handlers

import (
	"errors"
	"net"
	"net/http"

	"bongkey/backend/internal/auth"

	"github.com/gin-gonic/gin"
)

type AdminHandler struct {
	Service   auth.Service
	Passwords auth.PasswordService
}

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

// Login parses bounded credentials, passes the direct peer IP for rate limiting, and maps the result to HTTP.
func (h AdminHandler) Login(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var req loginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "email and password are required"})
		return
	}

	// RemoteAddr ignores untrusted forwarded headers until the proxy boundary is configured.
	ip, _, err := net.SplitHostPort(c.Request.RemoteAddr)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request source"})
		return
	}
	admin, token, err := h.Service.Login(c.Request.Context(), req.Email, req.Password, ip)
	if errors.Is(err, auth.ErrLoginLimited) {
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "too many login attempts; wait 15 minutes"})
		return
	}
	if errors.Is(err, auth.ErrInvalidCredentials) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid email or password"})
		return
	}
	if err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "login unavailable"})
		return
	}

	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{
		"token": token,
		"admin": gin.H{"id": admin.ID, "name": admin.Name, "email": admin.Email},
	})
}

// Me confirms the session and says who it is, so the page can show only what the role allows.
func (h AdminHandler) Me(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{"authenticated": true, "name": c.GetString("admin_name"), "role": c.GetString("admin_role")})
}

// ChangePassword replaces the signed-in person's own password and answers with a new session.
func (h AdminHandler) ChangePassword(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var req struct {
		Current  string `json:"current"`
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request"})
		return
	}
	token, err := h.Passwords.Change(c.Request.Context(), c.GetInt64("admin_id"), req.Current, req.Password)
	respondNewPassword(c, token, err)
}

// ResetPassword is "forgot password" for the owner and moderators; the email-code proof replaces the old password.
func (h AdminHandler) ResetPassword(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var req struct {
		EmailProof string `json:"email_proof"`
		Password   string `json:"password"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request"})
		return
	}
	token, err := h.Passwords.Reset(c.Request.Context(), req.EmailProof, req.Password)
	respondNewPassword(c, token, err)
}

// respondNewPassword maps both ways of setting a password to safe messages.
func respondNewPassword(c *gin.Context, token string, err error) {
	c.Header("Cache-Control", "no-store")
	switch {
	case err == nil:
		c.JSON(http.StatusOK, gin.H{"token": token})
	case errors.Is(err, auth.ErrInvalidCredentials):
		c.JSON(http.StatusBadRequest, gin.H{"error": "your current password is not right"})
	case errors.Is(err, auth.ErrEmailProof):
		c.JSON(http.StatusBadRequest, gin.H{"error": "your email code has expired; please ask for a new one"})
	default:
		staffError(c, err)
	}
}
