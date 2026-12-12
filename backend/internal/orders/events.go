package orders

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"bongkey/backend/internal/delivery"
)

var (
	// ErrInvalidCall means the call result is not one staff can record.
	ErrInvalidCall = errors.New("invalid call result")
	// ErrInvalidAddress means the corrected phone, address or district is missing or too long.
	ErrInvalidAddress = errors.New("invalid delivery details")
	// ErrAddressClosed means the parcel already left, or the order ended, so its address cannot change.
	ErrAddressClosed = errors.New("order address can no longer change")
	// ErrDeliveryZone means the new district has a different delivery charge than the one the customer accepted.
	ErrDeliveryZone = errors.New("new district changes the delivery charge")
)

// A new order is stale, and probably worth cancelling because it holds stock, after this many calls in a row
// without reaching the customer or this many hours unconfirmed.
const (
	unansweredCallLimit = 3
	staleOrderHours     = 48
)

// lateParcelDays is how long a parcel may be on the way before staff should chase the courier.
const lateParcelDays = 5

// maxAddressLength bounds a corrected address; the database keeps the old one in the order's history.
const maxAddressLength = 500

// Event is one line of an order's staff history, such as an unanswered call or a failed delivery.
type Event struct {
	Kind      string    `json:"kind"`
	Detail    string    `json:"detail"`
	CreatedAt time.Time `json:"created_at"`
}

// AddressChange is the delivery contact corrected on the confirmation call or after a failed delivery.
type AddressChange struct {
	Phone   string
	Address string
	City    string
}

// EventStore reads and writes order history and the corrected address.
type EventStore interface {
	Events(ctx context.Context, orderID int) ([]Event, error)
	RecordCall(ctx context.Context, orderID int, kind string) error
	UpdateAddress(ctx context.Context, orderID int, change AddressChange) error
}

// ContactService records what staff learn while reaching the customer.
type ContactService struct{ Store EventStore }

// Events returns one order's history, oldest first.
func (s ContactService) Events(ctx context.Context, orderID int) ([]Event, error) {
	return s.Store.Events(ctx, orderID)
}

// RecordCall saves the result of one confirmation call: no_answer, wrong_number or reached.
func (s ContactService) RecordCall(ctx context.Context, orderID int, result string) error {
	switch result {
	case "no_answer", "wrong_number", "reached":
		return s.Store.RecordCall(ctx, orderID, "call_"+result)
	default:
		return ErrInvalidCall
	}
}

// UpdateAddress checks the corrected details before the store applies them under the order lock.
func (s ContactService) UpdateAddress(ctx context.Context, orderID int, change AddressChange) error {
	change = AddressChange{Phone: NormalizeMobile(change.Phone), Address: strings.TrimSpace(change.Address), City: strings.TrimSpace(change.City)}
	if !ValidMobile(change.Phone) || change.Address == "" || utf8.RuneCountInString(change.Address) > maxAddressLength || !delivery.ValidDistrict(change.City) {
		return ErrInvalidAddress
	}
	return s.Store.UpdateAddress(ctx, orderID, change)
}

// checkAddressChange allows a correction only while the parcel is in the shop, and only inside the same delivery
// zone, so the total and invoice the customer accepted never change.
func checkAddressChange(status, oldCity, newCity string) error {
	switch status {
	case "pending", "confirmed", "preparing", "delivery_failed":
	default:
		return ErrAddressClosed
	}
	if delivery.InsideDhaka(oldCity) != delivery.InsideDhaka(newCity) {
		return ErrDeliveryZone
	}
	return nil
}

// Events lists one order's history, oldest first.
func (s PostgresFulfillmentStore) Events(ctx context.Context, orderID int) ([]Event, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT kind, detail, created_at FROM order_events WHERE order_id = $1 ORDER BY id`, orderID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	events := []Event{}
	for rows.Next() {
		var event Event
		if err := rows.Scan(&event.Kind, &event.Detail, &event.CreatedAt); err != nil {
			return nil, err
		}
		events = append(events, event)
	}
	return events, rows.Err()
}

// RecordCall adds one call to the history; an unknown order is ErrNotFound.
func (s PostgresFulfillmentStore) RecordCall(ctx context.Context, orderID int, kind string) error {
	result, err := s.DB.ExecContext(ctx, `INSERT INTO order_events (order_id, kind) SELECT id, $2 FROM orders WHERE id = $1`, orderID, kind)
	if err != nil {
		return err
	}
	if saved, err := result.RowsAffected(); err != nil || saved == 1 {
		return err
	}
	return ErrNotFound
}

// UpdateAddress locks the order, checks the rule and saves the new details with the old ones kept in its history,
// all in one transaction, so a parcel shipped at the same moment cannot get a different address than its label.
func (s PostgresFulfillmentStore) UpdateAddress(ctx context.Context, orderID int, change AddressChange) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	// After a commit this only returns sql.ErrTxDone.
	defer tx.Rollback()
	var status, phone, address, city string
	err = tx.QueryRowContext(ctx, `SELECT order_status, customer_phone, shipping_address, city FROM orders WHERE id = $1 FOR UPDATE`, orderID).Scan(&status, &phone, &address, &city)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if err := checkAddressChange(status, city, change.City); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE orders SET customer_phone = $2, shipping_address = $3, city = $4, updated_at = NOW() WHERE id = $1`, orderID, change.Phone, change.Address, change.City); err != nil {
		return err
	}
	old := []rune(fmt.Sprintf("Before: %s, %s, %s", phone, address, city))
	// Old orders may hold a longer address than the history column; the start of it is enough to recognise.
	if len(old) > 1000 {
		old = old[:1000]
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO order_events (order_id, kind, detail) VALUES ($1, 'address_changed', $2)`, orderID, string(old)); err != nil {
		return err
	}
	return tx.Commit()
}
