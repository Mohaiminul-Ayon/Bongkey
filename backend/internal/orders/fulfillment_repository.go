package orders

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/lib/pq"
)

// PostgresFulfillmentStore persists fulfillment changes in PostgreSQL.
type PostgresFulfillmentStore struct {
	DB *sql.DB
}

type postgresFulfillmentTx struct {
	Tx *sql.Tx
}

// InTransaction commits the status and stock effects together or rolls both back.
func (s PostgresFulfillmentStore) InTransaction(ctx context.Context, work func(FulfillmentTx) error) (resultErr error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		if err := tx.Rollback(); err != nil && !errors.Is(err, sql.ErrTxDone) {
			resultErr = errors.Join(resultErr, fmt.Errorf("rollback fulfillment: %w", err))
		}
	}()
	if err := work(postgresFulfillmentTx{Tx: tx}); err != nil {
		return err
	}
	return tx.Commit()
}

// LockOrder returns the current state while blocking competing fulfillment writes.
func (p postgresFulfillmentTx) LockOrder(ctx context.Context, orderID int) (string, error) {
	var status string
	err := p.Tx.QueryRowContext(ctx, `SELECT order_status FROM orders WHERE id = $1 FOR UPDATE`, orderID).Scan(&status)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	return status, err
}

// prepareStockMove locks the order's product rows and labels the coming change for the stock_history trigger.
func (p postgresFulfillmentTx) prepareStockMove(ctx context.Context, orderID int, reason string) error {
	// Lock product rows in ascending ID order, the same order checkout reserves them, so a cancel
	// racing a checkout of the same products waits instead of deadlocking.
	if _, err := p.Tx.ExecContext(ctx, `
		SELECT id FROM products
		WHERE id IN (SELECT product_id FROM order_items WHERE order_id = $1 AND product_id IS NOT NULL)
		ORDER BY id FOR UPDATE
	`, orderID); err != nil {
		return err
	}
	// The settings end with this transaction.
	_, err := p.Tx.ExecContext(ctx, `SELECT set_config('bongkey.stock_reason', $2, true), set_config('bongkey.stock_order', $1::TEXT, true)`, orderID, reason)
	return err
}

// RestoreStock returns each surviving product's aggregated order quantity once inside the locked transaction.
// Line IDs of another order match nothing here, so they can never move its stock, and a line flagged not in stock
// holds no real frame to put back.
func (p postgresFulfillmentTx) RestoreStock(ctx context.Context, orderID int, reason string, itemIDs []int) error {
	if err := p.prepareStockMove(ctx, orderID, reason); err != nil {
		return err
	}
	_, err := p.Tx.ExecContext(ctx, `
		WITH restored AS (
			SELECT product_id, SUM(quantity)::INTEGER AS quantity
			FROM order_items
			WHERE order_id = $1 AND product_id IS NOT NULL AND NOT out_of_stock AND ($2::INTEGER[] IS NULL OR id = ANY($2))
			GROUP BY product_id
		)
		UPDATE products AS product
		SET stock_quantity = product.stock_quantity + restored.quantity, updated_at = NOW()
		FROM restored
		WHERE product.id = restored.product_id
	`, orderID, pq.Array(itemIDs))
	return err
}

// ReserveReplacement takes every line's quantity out of stock again, or changes nothing when any frame is short
// or no longer exists.
func (p postgresFulfillmentTx) ReserveReplacement(ctx context.Context, orderID int) error {
	if err := p.prepareStockMove(ctx, orderID, stockOrderReplaced); err != nil {
		return err
	}
	var wanted, reserved int
	err := p.Tx.QueryRowContext(ctx, `
		WITH needed AS (
			SELECT product_id, SUM(quantity)::INTEGER AS quantity
			FROM order_items WHERE order_id = $1 GROUP BY product_id
		), taken AS (
			UPDATE products AS product
			SET stock_quantity = product.stock_quantity - needed.quantity, updated_at = NOW()
			FROM needed
			WHERE product.id = needed.product_id AND product.stock_quantity >= needed.quantity
			RETURNING product.id
		)
		SELECT (SELECT COUNT(*) FROM needed), (SELECT COUNT(*) FROM taken)`, orderID).Scan(&wanted, &reserved)
	if err != nil {
		return err
	}
	if reserved != wanted {
		// The caller rolls the transaction back, so a half-reserved order never stays.
		return ErrNoStockToResend
	}
	return nil
}

// AddEvent writes one history line in the same transaction as the change it describes.
func (p postgresFulfillmentTx) AddEvent(ctx context.Context, orderID int, kind, detail string) error {
	_, err := p.Tx.ExecContext(ctx, `INSERT INTO order_events (order_id, kind, detail) VALUES ($1, $2, $3)`, orderID, kind, detail)
	return err
}

// LensReadiness checks a lens order's open steps while the order row is locked.
func (p postgresFulfillmentTx) LensReadiness(ctx context.Context, orderID int) error {
	var method, payment string
	var openPrice, openPrescription bool
	err := p.Tx.QueryRowContext(ctx, `
		SELECT o.payment_method, o.payment_status,
			EXISTS (SELECT 1 FROM order_items WHERE order_id = o.id AND NOT lens_price_final),
			EXISTS (SELECT 1 FROM order_items WHERE order_id = o.id AND prescription_status IN ('pending', 'needs_new'))
		FROM orders o WHERE o.id = $1`, orderID).Scan(&method, &payment, &openPrice, &openPrescription)
	switch {
	case err != nil:
		return err
	case openPrice:
		return ErrLensPriceNotFinal
	case openPrescription:
		return ErrPrescriptionNotAccepted
	case payment == "advance_due":
		return ErrAdvanceNotReceived
	}
	return nil
}

// UpdateStatus rejects an unexpected concurrent state instead of overwriting it.
func (p postgresFulfillmentTx) UpdateStatus(ctx context.Context, orderID int, current, next string) error {
	// Each step's time is written by the change into that step. Only packing and shipping can happen twice (a
	// replacement or a second delivery try), and then the latest time counts; the delivered time that starts the
	// return window is written once and cannot be silently overwritten.
	result, err := p.Tx.ExecContext(ctx, `
		UPDATE orders SET order_status = $3, updated_at = NOW(),
			confirmed_at = CASE WHEN $3 = 'confirmed' THEN COALESCE(confirmed_at, NOW()) ELSE confirmed_at END,
			preparing_at = CASE WHEN $3 = 'preparing' THEN NOW() ELSE preparing_at END,
			shipped_at = CASE WHEN $3 = 'shipped' THEN NOW() ELSE shipped_at END,
			delivered_at = CASE WHEN $3 = 'delivered' THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END,
			cancelled_at = CASE WHEN $3 = 'cancelled' THEN COALESCE(cancelled_at, NOW()) ELSE cancelled_at END
		WHERE id = $1 AND order_status = $2`, orderID, current, next)
	if err != nil {
		return err
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if changed != 1 {
		return ErrFulfillmentConflict
	}
	return nil
}

// SaveTracking stores courier details in one statement that also checks the order is trackable,
// so a concurrent cancellation cannot slip between the check and the write.
func (s PostgresFulfillmentStore) SaveTracking(ctx context.Context, orderID int, courier, code, link string) error {
	result, err := s.DB.ExecContext(ctx, `
		UPDATE orders SET courier_name = $2, tracking_code = $3, tracking_url = $4, updated_at = NOW()
		WHERE id = $1 AND order_status IN ('confirmed', 'preparing', 'shipped', 'delivery_failed', 'delivered')`, orderID, courier, code, link)
	if err != nil {
		return err
	}
	if changed, err := result.RowsAffected(); err != nil || changed == 1 {
		return err
	}
	var exists bool
	if err := s.DB.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM orders WHERE id = $1)`, orderID).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return ErrNotFound
	}
	return ErrTrackingClosed
}
