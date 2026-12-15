package handlers

import (
	"errors"
	"net"
	"net/http"
	"strconv"

	"bongkey/backend/internal/auth"
	"bongkey/backend/internal/middleware"
	"github.com/gin-gonic/gin"
)

// StaffHandler serves the owner's Staff page and the public "set your password" page a link opens.
type StaffHandler struct{ Service auth.StaffService }

// List returns the current moderators.
func (h StaffHandler) List(c *gin.Context) {
	list, err := h.Service.List(c.Request.Context())
	if err != nil {
		staffError(c, err)
		return
	}
	c.JSON(http.StatusOK, list)
}

// Add creates a moderator and answers with the link's secret, the only time it is shown.
func (h StaffHandler) Add(c *gin.Context) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var req struct {
		Name  string `json:"name"`
		Email string `json:"email"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		staffError(c, auth.ErrInvalidStaff)
		return
	}
	invite, err := h.Service.Add(c.Request.Context(), req.Name, req.Email)
	if err != nil {
		staffError(c, err)
		return
	}
	c.Set(middleware.ActionRecordKey, strconv.FormatInt(invite.ID, 10))
	c.JSON(http.StatusCreated, invite)
}

// NewLink replaces a moderator's link, for an expired one or a forgotten password.
func (h StaffHandler) NewLink(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 32)
	if err != nil {
		staffError(c, auth.ErrStaffNotFound)
		return
	}
	invite, err := h.Service.NewLink(c.Request.Context(), id)
	if err != nil {
		staffError(c, err)
		return
	}
	c.JSON(http.StatusCreated, invite)
}

// Remove ends a moderator's access.
func (h StaffHandler) Remove(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 32)
	if err != nil {
		staffError(c, auth.ErrStaffNotFound)
		return
	}
	if err := h.Service.Remove(c.Request.Context(), id); err != nil {
		staffError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"removed": true})
}

// Accept sets a moderator's password from a link. It is public: the link's secret is the proof.
func (h StaffHandler) Accept(c *gin.Context) {
	c.Header("Cache-Control", "no-store")
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 4<<10)
	var req struct {
		Token    string `json:"token"`
		Password string `json:"password"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		staffError(c, auth.ErrInviteInvalid)
		return
	}
	// RemoteAddr ignores untrusted forwarded headers until the proxy boundary is configured.
	ip, _, err := net.SplitHostPort(c.Request.RemoteAddr)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request source"})
		return
	}
	email, err := h.Service.Accept(c.Request.Context(), req.Token, req.Password, ip)
	if err != nil {
		staffError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"email": email})
}

// staffError maps expected outcomes to safe messages.
func staffError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, auth.ErrInvalidStaff):
		c.JSON(http.StatusBadRequest, gin.H{"error": "enter a name and a valid email"})
	case errors.Is(err, auth.ErrStaffExists):
		c.JSON(http.StatusConflict, gin.H{"error": "this email already has an account"})
	case errors.Is(err, auth.ErrStaffNotFound):
		c.JSON(http.StatusNotFound, gin.H{"error": "staff account not found"})
	case errors.Is(err, auth.ErrInviteInvalid):
		c.JSON(http.StatusBadRequest, gin.H{"error": "this link was already used or has expired; ask the owner for a new one"})
	case errors.Is(err, auth.ErrStaffPassword):
		c.JSON(http.StatusBadRequest, gin.H{"error": "use a password of 12 to 72 characters"})
	case errors.Is(err, auth.ErrLoginLimited):
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "too many attempts; wait 15 minutes"})
	default:
		c.JSON(http.StatusInternalServerError, gin.H{"error": "staff accounts are unavailable"})
	}
}
