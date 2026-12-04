package lensquotes

import (
	"context"
	"errors"
	"testing"
	"time"
)

type storeStub struct {
	created  []Quote
	quote    Quote
	usedBy   string
	locked   bool
	frames   map[string]int
	children map[int]int // colour option -> parent frame
}

func (s *storeStub) Create(_ context.Context, q Quote) (Quote, error) {
	s.created = append(s.created, q)
	q.ID = int64(len(s.created))
	return q, nil
}
func (s *storeStub) List(context.Context, int) ([]Quote, error) { return nil, nil }
func (s *storeStub) SwitchOff(context.Context, int64) error     { return nil }

func (s *storeStub) ProductID(_ context.Context, slug string) (int, error) {
	if id, ok := s.frames[slug]; ok {
		return id, nil
	}
	return 0, ErrFrameNotFound
}

func (s *storeStub) FindByCode(_ context.Context, code string, forUpdate bool) (Quote, error) {
	s.locked = forUpdate
	if code != s.quote.Code || !s.quote.Active {
		return Quote{}, ErrNotFound
	}
	return s.quote, nil
}

func (s *storeStub) UsedBy(context.Context, int64) (string, error) { return s.usedBy, nil }

func (s *storeStub) FitsFrame(_ context.Context, quoteProductID, productID int) (bool, error) {
	return productID == quoteProductID || s.children[productID] == quoteProductID, nil
}

type counterStub struct{ attempts int }

func (c *counterStub) Count(context.Context, string) (int, error) {
	c.attempts++
	return c.attempts, nil
}

// noon on 2026-12-05 in Dhaka.
var testNow = time.Date(2026, 12, 5, 6, 0, 0, 0, time.UTC)

// TestCreateValidatesAndGeneratesCode defaults the expiry to seven days, resolves the frame and refuses bad fields.
func TestCreateValidatesAndGeneratesCode(t *testing.T) {
	store := &storeStub{frames: map[string]int{"noor-gold": 8}}
	service := Service{Store: store, Now: func() time.Time { return testNow }}
	saved, err := service.Create(context.Background(), Quote{Phone: "01712345678", Description: "  -8.50 both, thin  ", Price: 4500}, "noor-gold")
	if err != nil {
		t.Fatal(err)
	}
	if !codePattern.MatchString(saved.Code) || saved.ExpiresOn != "2026-12-12" || saved.ProductID != 8 || saved.Description != "-8.50 both, thin" || !saved.Active {
		t.Fatalf("saved %+v", saved)
	}
	again, _ := service.Create(context.Background(), Quote{Phone: "01712345678", Description: "-8.50 both, thin", Price: 4500}, "")
	if again.Code == saved.Code || again.ProductID != 0 {
		t.Fatalf("second quote %+v reused a code or a frame", again)
	}
	for name, q := range map[string]Quote{
		"no phone":          {Description: "thin lens", Price: 100},
		"short description": {Phone: "01712345678", Description: "thin", Price: 100},
		"free lens":         {Phone: "01712345678", Description: "thin lens", Price: 0},
		"yesterday":         {Phone: "01712345678", Description: "thin lens", Price: 100, ExpiresOn: "2026-12-04"},
		"too far ahead":     {Phone: "01712345678", Description: "thin lens", Price: 100, ExpiresOn: "2027-02-04"},
	} {
		if _, err := service.Create(context.Background(), q, ""); !errors.Is(err, ErrInvalid) {
			t.Fatalf("%s: %v", name, err)
		}
	}
	if _, err := service.Create(context.Background(), Quote{Phone: "01712345678", Description: "thin lens", Price: 100}, "missing"); !errors.Is(err, ErrFrameNotFound) {
		t.Fatalf("unknown frame: %v", err)
	}
	if len(store.created) != 2 {
		t.Fatalf("rejected quotes were saved: %d", len(store.created))
	}
}

// TestForCheckoutRules locks the row and refuses a quote that expired, belongs to another phone or frame, or was used.
func TestForCheckoutRules(t *testing.T) {
	base := Quote{ID: 1, Code: "LQ23456789", Phone: "01712345678", ProductID: 8, Description: "thin", Price: 4500, ExpiresOn: "2026-12-05", Active: true}
	check := func(q Quote, usedBy, code, phone string, productID int, now time.Time) (*storeStub, error) {
		store := &storeStub{quote: q, usedBy: usedBy, children: map[int]int{21: 8}}
		_, err := ForCheckout(context.Background(), store, code, phone, productID, now)
		return store, err
	}
	store, err := check(base, "", " lq-2345 6789 ", "01712345678", 21, testNow)
	if err != nil || !store.locked {
		t.Fatalf("colour option on its last day: err=%v locked=%v", err, store.locked)
	}
	off := base
	off.Active = false
	anyFrame := base
	anyFrame.ProductID = 0
	if _, err := check(anyFrame, "", base.Code, base.Phone, 99, testNow); err != nil {
		t.Fatalf("any-frame quote: %v", err)
	}
	for name, tc := range map[string]struct {
		q       Quote
		usedBy  string
		phone   string
		product int
		now     time.Time
		want    error
	}{
		"day after expiry": {base, "", base.Phone, 8, testNow.Add(24 * time.Hour), ErrExpired},
		"another phone":    {base, "", "01812345678", 8, testNow, ErrWrongPhone},
		"another frame":    {base, "", base.Phone, 9, testNow, ErrWrongFrame},
		"already used":     {base, "ORD-000301", base.Phone, 8, testNow, ErrUsed},
		"switched off":     {off, "", base.Phone, 8, testNow, ErrNotFound},
	} {
		if _, err := check(tc.q, tc.usedBy, base.Code, tc.phone, tc.product, tc.now); !errors.Is(err, tc.want) {
			t.Fatalf("%s: got %v, want %v", name, err, tc.want)
		}
	}
}

// TestCheckIsRateLimitedAndUnlocked previews without a lock or phone, and stops a client guessing codes.
func TestCheckIsRateLimitedAndUnlocked(t *testing.T) {
	store := &storeStub{quote: Quote{ID: 1, Code: "LQ23456789", Phone: "01712345678", ProductID: 8, Price: 4500, ExpiresOn: "2026-12-12", Active: true},
		frames: map[string]int{"noor-gold": 8, "other": 9}}
	counter := &counterStub{}
	service := Service{Store: store, Limiter: counter, KeySecret: "test", Now: func() time.Time { return testNow }}
	if q, err := service.Check(context.Background(), "lq23456789", "noor-gold", "198.51.100.7"); err != nil || q.Price != 4500 || store.locked {
		t.Fatalf("check: %+v %v locked=%v", q, err, store.locked)
	}
	if _, err := service.Check(context.Background(), "LQ23456789", "other", "198.51.100.7"); !errors.Is(err, ErrWrongFrame) {
		t.Fatalf("other frame: %v", err)
	}
	counter.attempts = checksPerClient
	if _, err := service.Check(context.Background(), "LQ23456789", "noor-gold", "198.51.100.7"); !errors.Is(err, ErrLimited) {
		t.Fatalf("limit: %v", err)
	}
	if _, err := (Service{Store: store}).Check(context.Background(), "LQ23456789", "noor-gold", "198.51.100.7"); err == nil {
		t.Fatal("a check without a limiter must fail closed")
	}
}
