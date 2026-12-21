// Package assistant starts the shop's voice assistant: it checks the limits and gets a short-lived Gemini Live
// token whose setup (model, instructions and tools) is locked on the server, so a browser cannot change them.
package assistant

import (
	"context"
	"errors"
	"time"

	"bongkey/backend/internal/security"
)

var (
	// ErrOff means the owner has not switched the assistant on.
	ErrOff = errors.New("assistant is off")
	// ErrLimited means this visitor started too many conversations in 15 minutes.
	ErrLimited = errors.New("too many assistant conversations")
	// ErrDailyLimit means the whole shop reached today's conversation limit.
	ErrDailyLimit = errors.New("assistant daily limit reached")
	// ErrProvider means Gemini did not give a token; the cause is wrapped for logs, never shown to customers.
	ErrProvider = errors.New("assistant provider failed")
)

// AttemptCounter counts one client's attempts in the shared 15-minute window.
type AttemptCounter interface {
	Count(ctx context.Context, clientKey string) (int, error)
}

// DailyCounter adds one to today's shop-wide count and returns the new total.
type DailyCounter interface {
	StartToday(ctx context.Context) (int, error)
}

// TokenIssuer asks Gemini for a single-use token with the locked setup.
type TokenIssuer interface {
	Issue(ctx context.Context) (Session, error)
}

// Session is what the browser needs to open its own Gemini Live connection.
type Session struct {
	Token     string    `json:"token"`
	ExpiresAt time.Time `json:"expires_at"`
}

// Service decides whether a visitor may start a conversation and gets its token.
type Service struct {
	// HasKey is false when the server has no Gemini key; the assistant then stays off whatever the owner chose.
	HasKey bool
	// Settings reads the owner's switch and how many conversations the whole shop may start today.
	Settings func(context.Context) (on bool, dailyLimit int, err error)
	// VisitorLimit is how many conversations one visitor may start in the shared 15-minute window.
	VisitorLimit int
	Visitors     AttemptCounter
	Daily        DailyCounter
	Tokens       TokenIssuer
	// KeySecret hashes the visitor's IP before the limiter stores it.
	KeySecret string
}

// limit returns today's conversation limit, or ErrOff while the assistant is switched off.
func (s Service) limit(ctx context.Context) (int, error) {
	if !s.HasKey || s.Settings == nil {
		return 0, ErrOff
	}
	on, daily, err := s.Settings(ctx)
	if err == nil && !on {
		err = ErrOff
	}
	return daily, err
}

// On tells the shop pages whether to show the assistant; settings that cannot be read count as off.
func (s Service) On(ctx context.Context) bool {
	_, err := s.limit(ctx)
	return err == nil
}

// Start checks the per-visitor limit first, so one visitor's retries never use up the shop's daily count, then
// the daily limit, then asks Gemini. A Gemini failure after the count still counts, which keeps a broken provider
// from being retried without end.
func (s Service) Start(ctx context.Context, clientIP string) (Session, error) {
	dailyLimit, err := s.limit(ctx)
	if err != nil {
		return Session{}, err
	}
	if s.Visitors == nil || s.Daily == nil || s.Tokens == nil || clientIP == "" {
		return Session{}, errors.New("assistant is not configured")
	}
	starts, err := s.Visitors.Count(ctx, security.EmailKey(s.KeySecret, "assistant-ip", clientIP))
	if err != nil {
		return Session{}, err
	}
	if starts > s.VisitorLimit {
		return Session{}, ErrLimited
	}
	today, err := s.Daily.StartToday(ctx)
	if err != nil {
		return Session{}, err
	}
	if today > dailyLimit {
		return Session{}, ErrDailyLimit
	}
	return s.Tokens.Issue(ctx)
}
