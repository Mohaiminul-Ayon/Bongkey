package orders

import (
	"context"
	"errors"
	"strings"
)

var (
	// ErrInvalidOrderStatus means the requested fulfillment state is unknown.
	ErrInvalidOrderStatus = errors.New("invalid order status")
	// ErrInvalidOrderTransition means the current order cannot move to the requested state.
	ErrInvalidOrderTransition = errors.New("invalid order status transition")
	// ErrFulfillmentConflict means a concurrent write changed the locked order unexpectedly.
	ErrFulfillmentConflict = errors.New("order fulfillment conflict")
	// ErrInvalidFailReason means a failed delivery came without one of the known reasons.
	ErrInvalidFailReason = errors.New("invalid delivery failure reason")
	// ErrNoStockToResend means a lost parcel cannot be replaced because a frame is out of stock.
	ErrNoStockToResend = errors.New("not enough stock to send a replacement")
)

// Stock-change reasons saved by the stock_history trigger.
const (
	stockOrderCancelled = "order_cancelled"
	stockOrderReturned  = "order_returned"
	stockOrderReplaced  = "order_replaced"
)

// StatusChange is one requested fulfillment step with the details only some steps need.
type StatusChange struct {
	Status string
	// Reason says why a delivery failed: not_home, refused, wrong_address or other.
	Reason string
	// SellableItems are the order line IDs staff checked as fit to sell again when a parcel comes back;
	// every other line stays out of stock.
	SellableItems []int
}

// FulfillmentTx persists one status change and any required stock restoration atomically.
type FulfillmentTx interface {
	LockOrder(context.Context, int) (string, error)
	// RestoreStock puts the order's frames back, except ones flagged not in stock; a nil itemIDs means every line, otherwise only those lines.
	RestoreStock(ctx context.Context, orderID int, reason string, itemIDs []int) error
	// ReserveReplacement takes the order's frames out of stock a second time, all or ErrNoStockToResend.
	ReserveReplacement(ctx context.Context, orderID int) error
	// AddEvent writes one line of the order's history.
	AddEvent(ctx context.Context, orderID int, kind, detail string) error
	UpdateStatus(context.Context, int, string, string) error
	// OnHold reports whether a frame of the order is missing from the shelf.
	OnHold(ctx context.Context, orderID int) (bool, error)
	// SetRefundDue records everything paid as owed back, or ErrPaymentWaiting.
	SetRefundDue(ctx context.Context, orderID int) error
	// LensReadiness returns nil, or the first lens step still open: price, prescription, then advance.
	LensReadiness(context.Context, int) error
}

// FulfillmentStore supplies one database transaction for an order status change.
type FulfillmentStore interface {
	InTransaction(context.Context, func(FulfillmentTx) error) error
}

// FulfillmentService enforces the owner fulfillment state machine.
type FulfillmentService struct {
	Store FulfillmentStore
	// Notifier may be nil; it queues the shipped, delivered and invoice emails after a change commits.
	Notifier Notifier
}

// ChangeStatus serializes one transition. Stock comes back once when an order is cancelled or a returned frame
// is fit to sell, and goes out once more when a lost parcel is replaced.
func (s FulfillmentService) ChangeStatus(ctx context.Context, orderID int, change StatusChange) (string, error) {
	next := strings.ToLower(strings.TrimSpace(change.Status))
	if orderID <= 0 || !knownOrderStatus(next) {
		return "", ErrInvalidOrderStatus
	}
	if next == "delivery_failed" && !knownFailReason(change.Reason) {
		return "", ErrInvalidFailReason
	}
	status, changed := "", false
	err := s.Store.InTransaction(ctx, func(tx FulfillmentTx) error {
		current, err := tx.LockOrder(ctx, orderID)
		if err != nil {
			return err
		}
		if current == next {
			status = current
			return nil
		}
		hold, err := tx.OnHold(ctx, orderID)
		if err != nil {
			return err
		}
		// A missing frame may be noticed only while packing, so a waiting order can be cancelled there too.
		if !allowedOrderTransition(current, next) && !(hold && current == "preparing" && next == "cancelled") {
			return ErrInvalidOrderTransition
		}
		if hold && next != "cancelled" {
			return ErrOrderOnHold
		}
		// Lens orders are made to measure, so they are confirmed only after the price, prescription and advance are settled;
		// a frame order paid by bKash is confirmed only after its payment is received.
		if next == "confirmed" {
			if err := tx.LensReadiness(ctx, orderID); err != nil {
				return err
			}
		}
		// The shop's own stock mistake: the customer gets everything back, delivery charge included.
		if hold {
			if err := tx.SetRefundDue(ctx, orderID); err != nil {
				return err
			}
		}
		if next == "cancelled" {
			if err := tx.RestoreStock(ctx, orderID, stockOrderCancelled, nil); err != nil {
				return err
			}
		}
		if err := recordDeliveryProblem(ctx, tx, orderID, current, next, change); err != nil {
			return err
		}
		if err := tx.UpdateStatus(ctx, orderID, current, next); err != nil {
			return err
		}
		status, changed = next, true
		return nil
	})
	if err == nil && changed && s.Notifier != nil {
		s.Notifier.StatusChanged(ctx, orderID, status)
	}
	return status, err
}

// recordDeliveryProblem moves stock and writes history for the steps after a parcel left the shop.
func recordDeliveryProblem(ctx context.Context, tx FulfillmentTx, orderID int, current, next string, change StatusChange) error {
	switch {
	case next == "delivery_failed":
		return tx.AddEvent(ctx, orderID, "delivery_failed", change.Reason)
	case current == "delivery_failed" && next == "shipped":
		return tx.AddEvent(ctx, orderID, "shipped_again", "")
	case next == "lost":
		return tx.AddEvent(ctx, orderID, "lost", "")
	case next == "returned":
		if len(change.SellableItems) > 0 {
			if err := tx.RestoreStock(ctx, orderID, stockOrderReturned, change.SellableItems); err != nil {
				return err
			}
		}
		return tx.AddEvent(ctx, orderID, "returned", "")
	case current == "lost" && next == "preparing":
		if err := tx.ReserveReplacement(ctx, orderID); err != nil {
			return err
		}
		return tx.AddEvent(ctx, orderID, "replacement", "")
	}
	return nil
}

// knownFailReason bounds why a courier could not hand over a parcel.
func knownFailReason(reason string) bool {
	switch reason {
	case "not_home", "refused", "wrong_address", "other":
		return true
	default:
		return false
	}
}

// knownOrderStatus bounds persisted and requested fulfillment values.
func knownOrderStatus(status string) bool {
	switch status {
	case "pending", "confirmed", "preparing", "shipped", "delivered", "cancelled", "delivery_failed", "returned", "lost":
		return true
	default:
		return false
	}
}

// allowedOrderTransition keeps return/refund work out of ordinary fulfillment. A parcel that failed or got lost
// can be sent again, so shipped and preparing are the only steps an order may enter twice.
func allowedOrderTransition(current, next string) bool {
	switch current {
	case "pending":
		return next == "confirmed" || next == "cancelled"
	case "confirmed":
		return next == "preparing" || next == "cancelled"
	case "preparing":
		return next == "shipped"
	case "shipped":
		return next == "delivered" || next == "delivery_failed" || next == "lost"
	case "delivery_failed":
		return next == "shipped" || next == "returned" || next == "lost"
	case "lost":
		// A replacement is packed, or the courier finds the parcel and brings it back.
		return next == "preparing" || next == "returned"
	default:
		return false
	}
}
