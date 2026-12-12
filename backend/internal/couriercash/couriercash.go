// Package couriercash records the cash couriers collect from customers and when they pay it to the shop.
package couriercash

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"
	"unicode/utf8"
)

var (
	// ErrInvalidPayout means the payout has no orders, a negative amount, a long note or a future date.
	ErrInvalidPayout = errors.New("invalid courier payout")
	// ErrNotOwed means an order is not delivered, has nothing to collect, or is already in another payout.
	ErrNotOwed = errors.New("order has no cash with the courier")
	// ErrTooMuch means the payout is larger than the cash the courier collected for these orders.
	ErrTooMuch = errors.New("payout is more than the collected cash")
	// ErrNotFound means the payout does not exist.
	ErrNotFound = errors.New("courier payout not found")
)

const (
	// maxOrders bounds one payout; couriers settle far fewer parcels at a time.
	maxOrders = 200
	// maxNote matches the courier_payouts database check.
	maxNote = 200
)

// OwedSQL is the condition for an order whose cash the courier still holds; the dashboard total uses it too.
const OwedSQL = `order_status = 'delivered' AND courier_payout_id IS NULL AND total > amount_paid`

// OwedOrder is one delivered order whose cash has not reached the shop yet.
type OwedOrder struct {
	ID          int        `json:"id"`
	OrderNumber string     `json:"order_number"`
	Courier     string     `json:"courier"`
	Cash        int        `json:"cash"`
	DeliveredAt *time.Time `json:"delivered_at"`
}

// Payout is one transfer from a courier; Expected minus Received is the charge the courier kept.
type Payout struct {
	ID       int64  `json:"id"`
	Expected int    `json:"expected"`
	Received int    `json:"received"`
	Note     string `json:"note"`
	// PaidOn is the day the money arrived, as YYYY-MM-DD.
	PaidOn string   `json:"paid_on"`
	Orders []string `json:"orders"`
}

// NewPayout is what staff type from the courier's payment statement.
type NewPayout struct {
	OrderIDs []int
	Received int
	Note     string
	PaidOn   time.Time
}

// Store reads owed orders and saves payouts; Record must refuse an order that is no longer owed.
type Store interface {
	Owed(ctx context.Context) ([]OwedOrder, error)
	Recent(ctx context.Context) ([]Payout, error)
	Record(ctx context.Context, payout NewPayout) error
	Remove(ctx context.Context, id int64) error
}

// Service checks courier payouts before they are saved.
type Service struct{ Store Store }

// Owed lists the delivered orders whose cash is still with the courier, oldest delivery first.
func (s Service) Owed(ctx context.Context) ([]OwedOrder, error) { return s.Store.Owed(ctx) }

// Recent lists the latest payouts, newest first.
func (s Service) Recent(ctx context.Context) ([]Payout, error) { return s.Store.Recent(ctx) }

// Record saves one payout for one or more orders. Duplicate IDs count once, and IDs are sorted so two payouts
// saved at the same moment lock orders in the same sequence.
func (s Service) Record(ctx context.Context, payout NewPayout) error {
	payout.Note = strings.TrimSpace(payout.Note)
	seen := make(map[int]bool, len(payout.OrderIDs))
	ids := make([]int, 0, len(payout.OrderIDs))
	for _, id := range payout.OrderIDs {
		if id <= 0 {
			return ErrInvalidPayout
		}
		if !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 || len(ids) > maxOrders || payout.Received < 0 || utf8.RuneCountInString(payout.Note) > maxNote || payout.PaidOn.IsZero() || payout.PaidOn.After(time.Now()) {
		return ErrInvalidPayout
	}
	sort.Ints(ids)
	payout.OrderIDs = ids
	return s.Store.Record(ctx, payout)
}

// Remove deletes a payout typed by mistake; its orders count as owed again and the audit log keeps the old numbers.
func (s Service) Remove(ctx context.Context, id int64) error {
	if id <= 0 {
		return ErrNotFound
	}
	return s.Store.Remove(ctx, id)
}
