package orders

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"unicode/utf8"
)

var (
	// ErrOrderOnHold means a frame of the order is missing, so it can only be cancelled until the frame is found.
	ErrOrderOnHold = errors.New("order waits for a missing frame")
	// ErrMissingClosed means the parcel already left or the order ended, so no frame can be missing from it.
	ErrMissingClosed = errors.New("order can no longer wait for a frame")
	// ErrPaymentWaiting means a bKash payment must be checked before the refund amount can be fixed.
	ErrPaymentWaiting = errors.New("a payment still waits for review")
	// ErrInvalidRefund means the refund reference is empty or too long.
	ErrInvalidRefund = errors.New("invalid refund reference")
	// ErrNoRefundDue means the order has no refund left to send.
	ErrNoRefundDue = errors.New("no refund is due")
)

const (
	stockOrderMissing = "order_missing"
	stockOrderFound   = "order_found"
)

// maxRefundReference matches the orders.refund_reference database check.
const maxRefundReference = 60

// OutOfStockSQL finds orders waiting for a missing frame, and orders cancelled for one whose refund is not sent yet.
const OutOfStockSQL = `((order_status IN ('pending', 'confirmed', 'preparing') AND EXISTS (SELECT 1 FROM order_items x WHERE x.order_id = orders.id AND x.out_of_stock))
	OR (refund_due > 0 AND refund_reference = ''))`

// MissingStockStore saves a missing frame, its return to the shelf, and the refund, each atomically.
type MissingStockStore interface {
	MarkMissing(ctx context.Context, orderID, itemID int) error
	MarkFound(ctx context.Context, orderID, itemID int) error
	SaveRefund(ctx context.Context, orderID int, reference string) error
}

// MissingStockService handles orders whose frame is not really on the shelf.
type MissingStockService struct{ Store MissingStockStore }

// MarkMissing puts the order on hold and the frame's stock at zero.
func (s MissingStockService) MarkMissing(ctx context.Context, orderID, itemID int) error {
	return s.Store.MarkMissing(ctx, orderID, itemID)
}

// MarkFound takes the frame from stock for this order again and ends its hold.
func (s MissingStockService) MarkFound(ctx context.Context, orderID, itemID int) error {
	return s.Store.MarkFound(ctx, orderID, itemID)
}

// SaveRefund records that the whole refund was sent; the reference is the bKash TrxID or a short cash note.
func (s MissingStockService) SaveRefund(ctx context.Context, orderID int, reference string) error {
	reference = strings.TrimSpace(reference)
	if reference == "" || utf8.RuneCountInString(reference) > maxRefundReference {
		return ErrInvalidRefund
	}
	return s.Store.SaveRefund(ctx, orderID, reference)
}

// missingLine locks the order, then reads one of its lines, for an order still in the shop.
func (p postgresFulfillmentTx) missingLine(ctx context.Context, orderID, itemID int) (name string, productID sql.NullInt64, flagged bool, err error) {
	status, err := p.LockOrder(ctx, orderID)
	if err != nil {
		return "", productID, false, err
	}
	switch status {
	case "pending", "confirmed", "preparing":
	default:
		return "", productID, false, ErrMissingClosed
	}
	err = p.Tx.QueryRowContext(ctx, `SELECT product_name, product_id, out_of_stock FROM order_items WHERE id = $2 AND order_id = $1`, orderID, itemID).Scan(&name, &productID, &flagged)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return name, productID, flagged, err
}

// sameFrameSQL matches the chosen line and any other line of the order with the same frame.
const sameFrameSQL = `order_id = $1 AND (id = $2 OR product_id = (SELECT product_id FROM order_items WHERE id = $2))`

// MarkMissing flags every line of that frame and sets its stock to zero in one transaction; a repeat changes nothing.
func (s PostgresFulfillmentStore) MarkMissing(ctx context.Context, orderID, itemID int) error {
	return s.InTransaction(ctx, func(work FulfillmentTx) error {
		p := work.(postgresFulfillmentTx)
		name, productID, flagged, err := p.missingLine(ctx, orderID, itemID)
		if err != nil || flagged {
			return err
		}
		if err := p.prepareStockMove(ctx, orderID, stockOrderMissing); err != nil {
			return err
		}
		if _, err := p.Tx.ExecContext(ctx, `UPDATE products SET stock_quantity = 0, updated_at = NOW() WHERE id = $1 AND stock_quantity > 0`, productID); err != nil {
			return err
		}
		if _, err := p.Tx.ExecContext(ctx, `UPDATE order_items SET out_of_stock = true WHERE `+sameFrameSQL, orderID, itemID); err != nil {
			return err
		}
		return p.AddEvent(ctx, orderID, "not_in_stock", name)
	})
}

// MarkFound reserves the frame again, because flagging it gave up the first reservation; too little stock is ErrNoStockToResend.
func (s PostgresFulfillmentStore) MarkFound(ctx context.Context, orderID, itemID int) error {
	return s.InTransaction(ctx, func(work FulfillmentTx) error {
		p := work.(postgresFulfillmentTx)
		name, productID, flagged, err := p.missingLine(ctx, orderID, itemID)
		if err != nil || !flagged {
			return err
		}
		if err := p.prepareStockMove(ctx, orderID, stockOrderFound); err != nil {
			return err
		}
		result, err := p.Tx.ExecContext(ctx, `
			WITH needed AS (SELECT SUM(quantity)::INTEGER AS quantity FROM order_items WHERE order_id = $1 AND product_id = $2)
			UPDATE products SET stock_quantity = stock_quantity - needed.quantity, updated_at = NOW()
			FROM needed WHERE products.id = $2 AND stock_quantity >= needed.quantity`, orderID, productID)
		if err != nil {
			return err
		}
		if taken, err := result.RowsAffected(); err != nil {
			return err
		} else if taken != 1 {
			return ErrNoStockToResend
		}
		if _, err := p.Tx.ExecContext(ctx, `UPDATE order_items SET out_of_stock = false WHERE `+sameFrameSQL, orderID, itemID); err != nil {
			return err
		}
		return p.AddEvent(ctx, orderID, "stock_found", name)
	})
}

// SaveRefund closes the refund once; a second save cannot replace the first reference.
func (s PostgresFulfillmentStore) SaveRefund(ctx context.Context, orderID int, reference string) error {
	return s.InTransaction(ctx, func(work FulfillmentTx) error {
		p := work.(postgresFulfillmentTx)
		if _, err := p.LockOrder(ctx, orderID); err != nil {
			return err
		}
		result, err := p.Tx.ExecContext(ctx, `
			UPDATE orders SET refund_reference = $2, refunded_at = NOW(), updated_at = NOW()
			WHERE id = $1 AND refund_due > 0 AND refund_reference = ''`, orderID, reference)
		if err != nil {
			return err
		}
		if saved, err := result.RowsAffected(); err != nil {
			return err
		} else if saved != 1 {
			return ErrNoRefundDue
		}
		return p.AddEvent(ctx, orderID, "refunded", reference)
	})
}

// OnHold reports whether a frame of the locked order is missing.
func (p postgresFulfillmentTx) OnHold(ctx context.Context, orderID int) (hold bool, err error) {
	err = p.Tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM order_items WHERE order_id = $1 AND out_of_stock)`, orderID).Scan(&hold)
	return hold, err
}

// SetRefundDue fixes the whole paid amount as the refund. The order is locked, so no payment can arrive or be
// approved in between, and one still waiting for review stops the cancel.
func (p postgresFulfillmentTx) SetRefundDue(ctx context.Context, orderID int) error {
	var waiting bool
	if err := p.Tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM payments WHERE order_id = $1 AND status = 'pending')`, orderID).Scan(&waiting); err != nil {
		return err
	}
	if waiting {
		return ErrPaymentWaiting
	}
	_, err := p.Tx.ExecContext(ctx, `UPDATE orders SET refund_due = amount_paid WHERE id = $1`, orderID)
	return err
}
