// Package lensquotes owns lens quote codes: a customized lens and its price, agreed by phone or chat, saved by staff
// as a one-time code for one customer. Checkout prices the lens from the quote inside its own transaction; this
// package never writes orders.
package lensquotes

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"bongkey/backend/internal/security"
)

// Field limits match the database checks.
const (
	minDescription, maxDescription = 5, 500
	maxPrice                       = 1000000
	// defaultDays is how long a code works when staff leave the date empty; maxDays bounds a typed date.
	defaultDays = 7
	maxDays     = 60
	// codeLetters random characters follow the "LQ" prefix.
	codeLetters = 8
	// checksPerClient is how many codes one client may check per 15-minute window, so codes cannot be guessed.
	checksPerClient = 20
	// maxListed bounds the admin list; older quotes stay in the table.
	maxListed = 200
)

var (
	// ErrInvalid means a staff field breaks a rule; nothing is saved.
	ErrInvalid = errors.New("invalid lens quote")
	// ErrNotFound means no switched-on quote has this code; a switched-off one looks the same to customers.
	ErrNotFound = errors.New("lens quote not found")
	// ErrExpired means the quote's last day has passed (Bangladesh time).
	ErrExpired = errors.New("lens quote expired")
	// ErrUsed means an order that is not cancelled already used the quote.
	ErrUsed = errors.New("lens quote already used")
	// ErrWrongFrame means the quote is for another frame.
	ErrWrongFrame = errors.New("lens quote is for another frame")
	// ErrWrongPhone means the order's phone is not the phone the quote was made for.
	ErrWrongPhone = errors.New("lens quote is for another phone")
	// ErrFrameNotFound means staff named a frame that does not exist.
	ErrFrameNotFound = errors.New("frame not found")
	// ErrLimited means one client checked too many codes in a short time.
	ErrLimited = errors.New("too many lens code checks")
)

// codePattern is "LQ" plus readable characters (no 0/O, 1/I/L), matching security.ReadableCode and the database check.
var codePattern = regexp.MustCompile(`^LQ[2-9A-HJKMNP-Z]{8}$`)

// phonePattern is a normalized Bangladesh mobile; callers normalize what staff typed first.
var phonePattern = regexp.MustCompile(`^01[3-9][0-9]{8}$`)

// Quote is one saved lens quote. ExpiresOn is the inclusive last day (YYYY-MM-DD, Bangladesh time).
// ProductID 0 means any frame. ProductName and UsedBy are read-only and shown on the admin list.
type Quote struct {
	ID          int64     `json:"id"`
	Code        string    `json:"code"`
	Phone       string    `json:"phone"`
	ProductID   int       `json:"product_id"`
	ProductName string    `json:"product_name"`
	Description string    `json:"description"`
	Price       int       `json:"price"`
	ExpiresOn   string    `json:"expires_on"`
	Active      bool      `json:"active"`
	CreatedAt   time.Time `json:"created_at"`
	// UsedBy is the order number of the order that is not cancelled and used this quote; empty while unused.
	UsedBy string `json:"used_by"`
}

// NormalizeCode lets customers type the code in any case, with spaces or dashes from a chat message.
func NormalizeCode(code string) string {
	return strings.Map(func(r rune) rune {
		if r == ' ' || r == '-' {
			return -1
		}
		return r
	}, strings.ToUpper(strings.TrimSpace(code)))
}

// dhaka is Bangladesh time; the country has no daylight saving.
var dhaka = time.FixedZone("Asia/Dhaka", 6*60*60)

// today is the current Bangladesh date, as the inclusive expiry date compares it.
func today(now time.Time) time.Time {
	local := now.In(dhaka)
	return time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, time.UTC)
}

// Store reads and saves quotes; PostgresRepository is the production implementation.
type Store interface {
	Create(ctx context.Context, q Quote) (Quote, error)
	List(ctx context.Context, limit int) ([]Quote, error)
	SwitchOff(ctx context.Context, id int64) error
	// ProductID resolves a frame's slug; ErrFrameNotFound when there is none.
	ProductID(ctx context.Context, slug string) (int, error)
	// FindByCode loads a switched-on quote; forUpdate locks it until the caller's transaction ends.
	FindByCode(ctx context.Context, code string, forUpdate bool) (Quote, error)
	// UsedBy is the order number of a non-cancelled order line using the quote, or "".
	UsedBy(ctx context.Context, quoteID int64) (string, error)
	// FitsFrame reports whether productID is the quote's frame or one of its colour options.
	FitsFrame(ctx context.Context, quoteProductID, productID int) (bool, error)
}

// AttemptCounter counts one client's attempts in the shared 15-minute window.
type AttemptCounter interface {
	Count(ctx context.Context, clientKey string) (int, error)
}

// Service validates staff quotes and answers the customer's code check.
type Service struct {
	Store Store
	// Limiter and KeySecret rate-limit Check per client; the limiter stores an HMAC, never the IP address.
	Limiter   AttemptCounter
	KeySecret string
	// Now is the clock; nil means time.Now.
	Now func() time.Time
}

// now reads the service clock, so tests can fix "today".
func (s Service) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

// Create validates a quote, generates its code and saves it. phone must already be normalized; productSlug "" means
// any frame. An empty ExpiresOn becomes seven days from today.
func (s Service) Create(ctx context.Context, q Quote, productSlug string) (Quote, error) {
	q.Description = strings.TrimSpace(q.Description)
	day := today(s.now())
	if q.ExpiresOn == "" {
		q.ExpiresOn = day.AddDate(0, 0, defaultDays).Format(time.DateOnly)
	}
	expires, err := time.Parse(time.DateOnly, q.ExpiresOn)
	description := utf8.RuneCountInString(q.Description)
	if err != nil || expires.Before(day) || expires.After(day.AddDate(0, 0, maxDays)) || !phonePattern.MatchString(q.Phone) ||
		description < minDescription || description > maxDescription || q.Price < 1 || q.Price > maxPrice {
		return Quote{}, ErrInvalid
	}
	q.ProductID = 0
	if slug := strings.TrimSpace(productSlug); slug != "" {
		if q.ProductID, err = s.Store.ProductID(ctx, slug); err != nil {
			return Quote{}, err
		}
	}
	letters, err := security.ReadableCode(codeLetters)
	if err != nil {
		return Quote{}, err
	}
	// 31^8 codes make a clash practically impossible; the unique index still refuses one rather than reuse a code.
	q.Code, q.Active = "LQ"+letters, true
	return s.Store.Create(ctx, q)
}

// List returns the newest quotes with their frame and use for the admin page.
func (s Service) List(ctx context.Context) ([]Quote, error) { return s.Store.List(ctx, maxListed) }

// SwitchOff stops a quote from being used; an order already placed with it keeps its lens and price.
func (s Service) SwitchOff(ctx context.Context, id int64) error {
	if id <= 0 {
		return ErrNotFound
	}
	return s.Store.SwitchOff(ctx, id)
}

// Check shows a code's lens and price in the lens panel for one frame. The phone is not known yet, so checkout checks
// it again with the phone and a row lock; this is only a preview.
func (s Service) Check(ctx context.Context, code, productSlug, clientIP string) (Quote, error) {
	if s.Limiter == nil || clientIP == "" {
		return Quote{}, errors.New("lens code limiter is not configured")
	}
	attempts, err := s.Limiter.Count(ctx, security.EmailKey(s.KeySecret, "lens-quote-ip", clientIP))
	if err != nil {
		return Quote{}, err
	}
	if attempts > checksPerClient {
		return Quote{}, ErrLimited
	}
	code = NormalizeCode(code)
	if !codePattern.MatchString(code) {
		return Quote{}, ErrNotFound
	}
	productID, err := s.Store.ProductID(ctx, strings.TrimSpace(productSlug))
	if errors.Is(err, ErrFrameNotFound) {
		return Quote{}, ErrWrongFrame
	}
	if err != nil {
		return Quote{}, err
	}
	q, err := s.Store.FindByCode(ctx, code, false)
	if err != nil {
		return Quote{}, err
	}
	return q, usable(ctx, s.Store, q, "", productID, s.now())
}

// ForCheckout locks the quote and checks it for one order line. The row lock is held until the checkout transaction
// ends, so two orders racing for the same quote are checked one after the other and only one uses it.
func ForCheckout(ctx context.Context, store Store, code, phone string, productID int, now time.Time) (Quote, error) {
	code = NormalizeCode(code)
	if !codePattern.MatchString(code) {
		return Quote{}, ErrNotFound
	}
	q, err := store.FindByCode(ctx, code, true)
	if err != nil {
		return Quote{}, err
	}
	return q, usable(ctx, store, q, phone, productID, now)
}

// usable applies the quote rules: not expired, made for this phone (skipped when phone is ""), fits the frame,
// and not used by an order that is not cancelled.
func usable(ctx context.Context, store Store, q Quote, phone string, productID int, now time.Time) error {
	expires, err := time.Parse(time.DateOnly, q.ExpiresOn)
	if err != nil {
		return err
	}
	if today(now).After(expires) {
		return ErrExpired
	}
	if phone != "" && phone != q.Phone {
		return ErrWrongPhone
	}
	if q.ProductID != 0 {
		fits, err := store.FitsFrame(ctx, q.ProductID, productID)
		if err != nil {
			return err
		}
		if !fits {
			return ErrWrongFrame
		}
	}
	usedBy, err := store.UsedBy(ctx, q.ID)
	if err != nil {
		return err
	}
	if usedBy != "" {
		return ErrUsed
	}
	return nil
}
