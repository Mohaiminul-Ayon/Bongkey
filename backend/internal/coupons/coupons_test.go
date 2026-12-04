package coupons

import (
	"context"
	"errors"
	"testing"
	"time"
)

// active is a switched-on percent coupon running through April 2027.
func active(change func(*Coupon)) Coupon {
	c := Coupon{ID: 1, Code: "EID10", Kind: KindPercent, Value: 10, StartsOn: "2027-04-01", EndsOn: "2027-04-10", Active: true}
	if change != nil {
		change(&c)
	}
	return c
}

// TestDiscountRules covers the formula and every reason a coupon cannot be used.
func TestDiscountRules(t *testing.T) {
	for name, tc := range map[string]struct {
		coupon            Coupon
		subtotal          int
		today             string
		used, usedByPhone int
		want              int
		err               error
	}{
		"percent rounds down":         {active(nil), 2995, "2027-04-05", 0, 0, 299, nil},
		"percent capped":              {active(func(c *Coupon) { c.MaxDiscount = 200 }), 5000, "2027-04-05", 0, 0, 200, nil},
		"hundred percent is subtotal": {active(func(c *Coupon) { c.Value = 100 }), 3000, "2027-04-05", 0, 0, 3000, nil},
		"amount":                      {active(func(c *Coupon) { c.Kind, c.Value = KindAmount, 300 }), 3000, "2027-04-05", 0, 0, 300, nil},
		"amount never above subtotal": {active(func(c *Coupon) { c.Kind, c.Value = KindAmount, 500 }), 400, "2027-04-05", 0, 0, 400, nil},
		"first day counts":            {active(nil), 1000, "2027-04-01", 0, 0, 100, nil},
		"last day counts":             {active(nil), 1000, "2027-04-10", 0, 0, 100, nil},
		"before start":                {active(nil), 1000, "2027-03-31", 0, 0, 0, ErrNotStarted},
		"after end":                   {active(nil), 1000, "2027-04-11", 0, 0, 0, ErrExpired},
		"switched off":                {active(func(c *Coupon) { c.Active = false }), 1000, "2027-04-05", 0, 0, 0, ErrNotFound},
		"last use left":               {active(func(c *Coupon) { c.UsageLimit = 5 }), 1000, "2027-04-05", 4, 0, 100, nil},
		"used up":                     {active(func(c *Coupon) { c.UsageLimit = 5 }), 1000, "2027-04-05", 5, 0, 0, ErrUsedUp},
		"phone already used":          {active(func(c *Coupon) { c.PerPhoneLimit = 1 }), 1000, "2027-04-05", 3, 1, 0, ErrAlreadyUsed},
		"other phones do not count":   {active(func(c *Coupon) { c.PerPhoneLimit = 1 }), 1000, "2027-04-05", 3, 0, 100, nil},
		"exact minimum":               {active(func(c *Coupon) { c.MinSubtotal = 1000 }), 1000, "2027-04-05", 0, 0, 100, nil},
	} {
		got, err := Discount(tc.coupon, tc.subtotal, tc.today, tc.used, tc.usedByPhone)
		if got != tc.want || !errors.Is(err, tc.err) {
			t.Fatalf("%s: got %d, %v; want %d, %v", name, got, err, tc.want, tc.err)
		}
	}
	var minimum MinimumError
	if _, err := Discount(active(func(c *Coupon) { c.MinSubtotal = 2000 }), 1999, "2027-04-05", 0, 0); !errors.As(err, &minimum) || minimum.Min != 2000 {
		t.Fatalf("below minimum: %v", err)
	}
}

// TestValidateCoupon normalizes the code and refuses fields the shop cannot honour.
func TestValidateCoupon(t *testing.T) {
	c, err := Validate(active(func(c *Coupon) { c.Code = " eid-10 " }))
	if err != nil || c.Code != "EID-10" {
		t.Fatalf("valid coupon: %+v %v", c, err)
	}
	for name, change := range map[string]func(*Coupon){
		"short code":           func(c *Coupon) { c.Code = "AB" },
		"space in code":        func(c *Coupon) { c.Code = "EID 10" },
		"zero percent":         func(c *Coupon) { c.Value = 0 },
		"over 100 percent":     func(c *Coupon) { c.Value = 101 },
		"unknown kind":         func(c *Coupon) { c.Kind = "free" },
		"amount with cap":      func(c *Coupon) { c.Kind, c.Value, c.MaxDiscount = KindAmount, 300, 100 },
		"negative cap":         func(c *Coupon) { c.MaxDiscount = -1 },
		"negative minimum":     func(c *Coupon) { c.MinSubtotal = -1 },
		"negative usage limit": func(c *Coupon) { c.UsageLimit = -1 },
		"negative phone limit": func(c *Coupon) { c.PerPhoneLimit = -1 },
		"end before start":     func(c *Coupon) { c.EndsOn = "2027-03-31" },
		"bad date":             func(c *Coupon) { c.StartsOn = "1 April" },
	} {
		if _, err := Validate(active(change)); !errors.Is(err, ErrInvalid) {
			t.Fatalf("%s: accepted (%v)", name, err)
		}
	}
}

// TestTodayUsesBangladeshTime moves to the next date at Dhaka midnight, which is 18:00 UTC.
func TestTodayUsesBangladeshTime(t *testing.T) {
	if got := Today(time.Date(2027, 4, 10, 17, 59, 0, 0, time.UTC)); got != "2027-04-10" {
		t.Fatal(got)
	}
	if got := Today(time.Date(2027, 4, 10, 18, 0, 0, 0, time.UTC)); got != "2027-04-11" {
		t.Fatal(got)
	}
}

type storeStub struct {
	coupon            Coupon
	used, usedByPhone int
	locked            bool
	phone             string
}

func (s *storeStub) List(context.Context) ([]Coupon, error)             { return nil, nil }
func (s *storeStub) Create(_ context.Context, c Coupon) (Coupon, error) { return c, nil }
func (s *storeStub) Update(_ context.Context, c Coupon) (Coupon, error) { return c, nil }
func (s *storeStub) Delete(context.Context, int) error                  { return nil }

// FindByCode returns the coupon only for its exact (normalized) code and notes whether it was locked.
func (s *storeStub) FindByCode(_ context.Context, code string, forUpdate bool) (Coupon, error) {
	s.locked = forUpdate
	if code != s.coupon.Code {
		return Coupon{}, ErrNotFound
	}
	return s.coupon, nil
}

// Usage returns the prepared counts and notes the phone asked about.
func (s *storeStub) Usage(_ context.Context, _ int, phone string) (int, int, error) {
	s.phone = phone
	return s.used, s.usedByPhone, nil
}

type counterStub struct{ count int }

func (c *counterStub) Count(context.Context, string) (int, error) {
	c.count++
	return c.count, nil
}

// TestForCheckoutLocksAndCountsThePhone uses the row lock and the order's phone, unlike the preview.
func TestForCheckoutLocksAndCountsThePhone(t *testing.T) {
	now := time.Date(2027, 4, 5, 6, 0, 0, 0, time.UTC)
	store := &storeStub{coupon: active(func(c *Coupon) { c.PerPhoneLimit = 1 })}
	if _, discount, err := ForCheckout(context.Background(), store, " eid10", "01712345678", 1000, now); err != nil || discount != 100 || !store.locked || store.phone != "01712345678" {
		t.Fatalf("checkout: %d %v locked=%v phone=%q", discount, err, store.locked, store.phone)
	}
	store.usedByPhone = 1
	if _, _, err := ForCheckout(context.Background(), store, "EID10", "01712345678", 1000, now); !errors.Is(err, ErrAlreadyUsed) {
		t.Fatalf("second use by phone: %v", err)
	}
}

// TestCheckIsRateLimitedAndUnlocked previews without a row lock and stops a client guessing many codes.
func TestCheckIsRateLimitedAndUnlocked(t *testing.T) {
	store := &storeStub{coupon: active(func(c *Coupon) { c.StartsOn, c.EndsOn = "2000-01-01", "2999-12-31" })}
	limiter := &counterStub{}
	service := Service{Store: store, Limiter: limiter, KeySecret: "test-secret"}
	if _, discount, err := service.Check(context.Background(), "eid10", 1000, "203.0.113.5"); err != nil || discount != 100 || store.locked {
		t.Fatalf("check: %d %v locked=%v", discount, err, store.locked)
	}
	if _, _, err := service.Check(context.Background(), "NOPE1", 1000, "203.0.113.5"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown code: %v", err)
	}
	limiter.count = checksPerClient
	if _, _, err := service.Check(context.Background(), "EID10", 1000, "203.0.113.5"); !errors.Is(err, ErrLimited) {
		t.Fatalf("limit: %v", err)
	}
	if _, _, err := (Service{Store: store}).Check(context.Background(), "EID10", 1000, "203.0.113.5"); err == nil {
		t.Fatal("check without a limiter must fail closed")
	}
}
