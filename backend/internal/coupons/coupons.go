// Package coupons owns coupon codes: the admin's rules for each code and the one formula that turns a code into a
// discount. Checkout applies the result inside its own transaction; this package never writes orders.
package coupons

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"bongkey/backend/internal/security"
)

// Coupon kinds: a percentage of the products subtotal, or a fixed taka amount.
const (
	KindPercent = "percent"
	KindAmount  = "amount"
)

// maxMoney bounds every admin-entered taka value, matching the delivery and lens limits.
const maxMoney = 1000000

// maxLimit bounds the usage counters an admin can type.
const maxLimit = 1000000

// checksPerClient is how many coupon checks one client may make in the shared 15-minute window, so codes
// cannot be guessed by trying many in a row.
const checksPerClient = 20

var (
	// ErrInvalid means the admin's coupon fields break a rule; nothing is saved.
	ErrInvalid = errors.New("invalid coupon")
	// ErrDuplicateCode means another coupon already uses this code.
	ErrDuplicateCode = errors.New("coupon code already exists")
	// ErrNotFound means no switched-on coupon has this code; a switched-off one looks the same to customers.
	ErrNotFound = errors.New("coupon not found")
	// ErrInUse means a coupon that orders already used cannot be deleted, only switched off.
	ErrInUse = errors.New("coupon already used")
	// ErrNotStarted and ErrExpired mean today is outside the coupon's dates (Bangladesh time).
	ErrNotStarted = errors.New("coupon not started")
	ErrExpired    = errors.New("coupon expired")
	// ErrUsedUp means the coupon reached its total number of uses.
	ErrUsedUp = errors.New("coupon used up")
	// ErrAlreadyUsed means this phone number reached the coupon's per-customer uses.
	ErrAlreadyUsed = errors.New("coupon already used by this phone")
	// ErrLimited means one client checked too many codes in a short time.
	ErrLimited = errors.New("too many coupon checks")
)

// MinimumError means the products subtotal is below the coupon's minimum order.
type MinimumError struct{ Min int }

// Error describes the missing minimum without customer data.
func (e MinimumError) Error() string {
	return fmt.Sprintf("coupon needs a subtotal of at least %d", e.Min)
}

// Coupon is one admin-defined code. StartsOn and EndsOn are inclusive Bangladesh dates (YYYY-MM-DD).
// Zero MaxDiscount, MinSubtotal, UsageLimit or PerPhoneLimit means "no limit".
type Coupon struct {
	ID            int    `json:"id"`
	Code          string `json:"code"`
	Kind          string `json:"kind"`
	Value         int    `json:"value"`
	MaxDiscount   int    `json:"max_discount"`
	MinSubtotal   int    `json:"min_subtotal"`
	StartsOn      string `json:"starts_on"`
	EndsOn        string `json:"ends_on"`
	UsageLimit    int    `json:"usage_limit"`
	PerPhoneLimit int    `json:"per_phone_limit"`
	Active        bool   `json:"active"`
	// Used counts orders that are not cancelled; it is read-only and shown in the admin list.
	Used int `json:"used"`
}

var codePattern = regexp.MustCompile(`^[A-Z0-9-]{3,20}$`)

// NormalizeCode makes codes case-insensitive: customers may type "eid10" for EID10.
func NormalizeCode(code string) string { return strings.ToUpper(strings.TrimSpace(code)) }

// dhaka is Bangladesh time; the country has no daylight saving.
var dhaka = time.FixedZone("Asia/Dhaka", 6*60*60)

// Today is the current Bangladesh date in the coupon date format.
func Today(now time.Time) string { return now.In(dhaka).Format(time.DateOnly) }

// Validate normalizes the code and checks every admin field before a save.
func Validate(c Coupon) (Coupon, error) {
	c.Code = NormalizeCode(c.Code)
	start, startErr := time.Parse(time.DateOnly, c.StartsOn)
	end, endErr := time.Parse(time.DateOnly, c.EndsOn)
	switch {
	case !codePattern.MatchString(c.Code):
		return Coupon{}, ErrInvalid
	case c.Kind == KindPercent && (c.Value < 1 || c.Value > 100):
		return Coupon{}, ErrInvalid
	case c.Kind == KindAmount && (c.Value < 1 || c.Value > maxMoney || c.MaxDiscount != 0):
		return Coupon{}, ErrInvalid
	case c.Kind != KindPercent && c.Kind != KindAmount:
		return Coupon{}, ErrInvalid
	case c.MaxDiscount < 0 || c.MaxDiscount > maxMoney || c.MinSubtotal < 0 || c.MinSubtotal > 10*maxMoney:
		return Coupon{}, ErrInvalid
	case c.UsageLimit < 0 || c.UsageLimit > maxLimit || c.PerPhoneLimit < 0 || c.PerPhoneLimit > maxLimit:
		return Coupon{}, ErrInvalid
	case startErr != nil || endErr != nil || end.Before(start):
		return Coupon{}, ErrInvalid
	}
	return c, nil
}

// Discount is the one coupon formula. It applies to the products subtotal only, never the delivery charge, and
// never exceeds that subtotal. A percentage rounds down to whole taka, so the shop never gives more than promised.
// used counts the coupon's non-cancelled orders and usedByPhone those with this order's phone.
func Discount(c Coupon, subtotal int, today string, used, usedByPhone int) (int, error) {
	switch {
	case !c.Active:
		return 0, ErrNotFound
	case today < c.StartsOn:
		return 0, ErrNotStarted
	case today > c.EndsOn:
		return 0, ErrExpired
	case c.UsageLimit > 0 && used >= c.UsageLimit:
		return 0, ErrUsedUp
	case c.PerPhoneLimit > 0 && usedByPhone >= c.PerPhoneLimit:
		return 0, ErrAlreadyUsed
	case subtotal < c.MinSubtotal:
		return 0, MinimumError{Min: c.MinSubtotal}
	}
	amount := c.Value
	if c.Kind == KindPercent {
		amount = int(int64(subtotal) * int64(c.Value) / 100)
		if c.MaxDiscount > 0 {
			amount = min(amount, c.MaxDiscount)
		}
	}
	return max(0, min(amount, subtotal)), nil
}

// Store reads and saves coupons; PostgresRepository is the production implementation.
type Store interface {
	List(context.Context) ([]Coupon, error)
	Create(context.Context, Coupon) (Coupon, error)
	Update(context.Context, Coupon) (Coupon, error)
	Delete(context.Context, int) error
	FindByCode(ctx context.Context, code string, forUpdate bool) (Coupon, error)
	Usage(ctx context.Context, couponID int, phone string) (used, usedByPhone int, err error)
}

// AttemptCounter counts one client's attempts in the shared 15-minute window.
type AttemptCounter interface {
	Count(ctx context.Context, clientKey string) (int, error)
}

// Service validates admin changes and answers the customer's "Apply" check.
type Service struct {
	Store Store
	// Limiter and KeySecret rate-limit Check per client; the limiter stores an HMAC, never the IP address.
	Limiter   AttemptCounter
	KeySecret string
}

// List returns every coupon with its use count for the admin page.
func (s Service) List(ctx context.Context) ([]Coupon, error) { return s.Store.List(ctx) }

// Create validates and saves a new coupon.
func (s Service) Create(ctx context.Context, c Coupon) (Coupon, error) {
	c, err := Validate(c)
	if err != nil {
		return Coupon{}, err
	}
	return s.Store.Create(ctx, c)
}

// Update validates and saves an existing coupon. Orders keep the code and discount they were placed with,
// so editing a used coupon changes only future orders.
func (s Service) Update(ctx context.Context, c Coupon) (Coupon, error) {
	if c.ID <= 0 {
		return Coupon{}, ErrNotFound
	}
	c, err := Validate(c)
	if err != nil {
		return Coupon{}, err
	}
	return s.Store.Update(ctx, c)
}

// Delete removes a coupon no order has used; a used one returns ErrInUse.
func (s Service) Delete(ctx context.Context, id int) error {
	if id <= 0 {
		return ErrNotFound
	}
	return s.Store.Delete(ctx, id)
}

// Check previews a code's discount for the checkout page. The subtotal comes from the browser and the phone is
// not known yet, so this is only a preview: checkout recalculates everything from server prices, including the
// per-phone limit, and rejects the order if the discount differs from what the customer saw.
func (s Service) Check(ctx context.Context, code string, subtotal int, clientIP string) (Coupon, int, error) {
	if s.Limiter == nil || clientIP == "" {
		return Coupon{}, 0, errors.New("coupon check limiter is not configured")
	}
	attempts, err := s.Limiter.Count(ctx, security.EmailKey(s.KeySecret, "coupon-check-ip", clientIP))
	if err != nil {
		return Coupon{}, 0, err
	}
	if attempts > checksPerClient {
		return Coupon{}, 0, ErrLimited
	}
	code = NormalizeCode(code)
	if !codePattern.MatchString(code) || subtotal < 0 || subtotal > 10*maxMoney {
		return Coupon{}, 0, ErrNotFound
	}
	c, err := s.Store.FindByCode(ctx, code, false)
	if err != nil {
		return Coupon{}, 0, err
	}
	used, _, err := s.Store.Usage(ctx, c.ID, "")
	if err != nil {
		return Coupon{}, 0, err
	}
	discount, err := Discount(c, subtotal, Today(time.Now()), used, 0)
	return c, discount, err
}

// ForCheckout locks the coupon row and returns its discount for one order. The row lock is held until the
// checkout transaction ends, so two orders racing for a coupon's last use are counted one after the other.
func ForCheckout(ctx context.Context, store Store, code, phone string, subtotal int, now time.Time) (Coupon, int, error) {
	code = NormalizeCode(code)
	if !codePattern.MatchString(code) {
		return Coupon{}, 0, ErrNotFound
	}
	c, err := store.FindByCode(ctx, code, true)
	if err != nil {
		return Coupon{}, 0, err
	}
	used, usedByPhone, err := store.Usage(ctx, c.ID, phone)
	if err != nil {
		return Coupon{}, 0, err
	}
	discount, err := Discount(c, subtotal, Today(now), used, usedByPhone)
	return c, discount, err
}
