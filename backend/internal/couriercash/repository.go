package couriercash

import (
	"context"
	"database/sql"

	"github.com/lib/pq"
)

// listLimit bounds both admin lists.
// shortcut: orders past the first 500 owed stay hidden until some are settled; add paging if the shop grows past that.
const listLimit = 500

// recentLimit is how many past payouts the page shows.
const recentLimit = 20

// PostgresStore keeps courier payouts in PostgreSQL.
type PostgresStore struct{ DB *sql.DB }

// Owed lists delivered orders with unpaid cash, oldest delivery first.
func (s PostgresStore) Owed(ctx context.Context) ([]OwedOrder, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, order_number, courier_name, total - amount_paid, delivered_at FROM orders
		WHERE `+OwedSQL+` ORDER BY delivered_at NULLS FIRST, id LIMIT $1`, listLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	owed := []OwedOrder{}
	for rows.Next() {
		var order OwedOrder
		if err := rows.Scan(&order.ID, &order.OrderNumber, &order.Courier, &order.Cash, &order.DeliveredAt); err != nil {
			return nil, err
		}
		owed = append(owed, order)
	}
	return owed, rows.Err()
}

// Recent lists the latest payouts with the order numbers each one covers.
func (s PostgresStore) Recent(ctx context.Context) ([]Payout, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT p.id, p.expected, p.received, p.note, p.paid_on::TEXT,
			ARRAY(SELECT o.order_number FROM orders o WHERE o.courier_payout_id = p.id ORDER BY o.id)
		FROM courier_payouts p ORDER BY p.id DESC LIMIT $1`, recentLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	payouts := []Payout{}
	for rows.Next() {
		var payout Payout
		if err := rows.Scan(&payout.ID, &payout.Expected, &payout.Received, &payout.Note, &payout.PaidOn, pq.Array(&payout.Orders)); err != nil {
			return nil, err
		}
		payouts = append(payouts, payout)
	}
	return payouts, rows.Err()
}

// Record locks the orders, works out the expected cash from their saved totals and links them to the new payout in
// one transaction, so an order can never be paid out twice.
func (s PostgresStore) Record(ctx context.Context, payout NewPayout) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	// After a commit this only returns sql.ErrTxDone.
	defer tx.Rollback()
	ids := pq.Array(payout.OrderIDs)
	if _, err := tx.ExecContext(ctx, `SELECT id FROM orders WHERE id = ANY($1) ORDER BY id FOR UPDATE`, ids); err != nil {
		return err
	}
	var found, expected int
	if err := tx.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(SUM(total - amount_paid), 0) FROM orders WHERE id = ANY($1) AND `+OwedSQL, ids).Scan(&found, &expected); err != nil {
		return err
	}
	if found != len(payout.OrderIDs) {
		return ErrNotOwed
	}
	if payout.Received > expected {
		return ErrTooMuch
	}
	var id int64
	if err := tx.QueryRowContext(ctx, `INSERT INTO courier_payouts (expected, received, note, paid_on) VALUES ($1, $2, $3, $4) RETURNING id`,
		expected, payout.Received, payout.Note, payout.PaidOn.Format("2006-01-02")).Scan(&id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE orders SET courier_payout_id = $2 WHERE id = ANY($1)`, ids, id); err != nil {
		return err
	}
	return tx.Commit()
}

// Remove deletes one payout; the foreign key clears it from its orders.
func (s PostgresStore) Remove(ctx context.Context, id int64) error {
	result, err := s.DB.ExecContext(ctx, `DELETE FROM courier_payouts WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if removed, err := result.RowsAffected(); err != nil || removed == 1 {
		return err
	}
	return ErrNotFound
}
