package coupons

import (
	"context"
	"database/sql"
	"errors"

	"github.com/lib/pq"
)

// dbtx is the part of *sql.DB and *sql.Tx the repository needs, so checkout can read coupons on its own transaction.
type dbtx interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

// PostgresRepository stores coupons in PostgreSQL.
type PostgresRepository struct{ DB dbtx }

// couponColumns is shared by every read; dates are formatted in SQL so Go compares plain YYYY-MM-DD strings.
const couponColumns = `c.id, c.code, c.kind, c.value, c.max_discount, c.min_subtotal,
	to_char(c.starts_on, 'YYYY-MM-DD'), to_char(c.ends_on, 'YYYY-MM-DD'), c.usage_limit, c.per_phone_limit, c.active`

// scanCoupon reads couponColumns in order.
func scanCoupon(row interface{ Scan(...any) error }, c *Coupon, extra ...any) error {
	return row.Scan(append([]any{&c.ID, &c.Code, &c.Kind, &c.Value, &c.MaxDiscount, &c.MinSubtotal,
		&c.StartsOn, &c.EndsOn, &c.UsageLimit, &c.PerPhoneLimit, &c.Active}, extra...)...)
}

// List returns every coupon, newest first, with its count of orders that are not cancelled.
func (r PostgresRepository) List(ctx context.Context) ([]Coupon, error) {
	rows, err := r.DB.QueryContext(ctx, `
		SELECT `+couponColumns+`,
			(SELECT COUNT(*) FROM orders o WHERE o.coupon_id = c.id AND o.order_status <> 'cancelled')
		FROM coupons c ORDER BY c.id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Coupon{}
	for rows.Next() {
		var c Coupon
		if err := scanCoupon(rows, &c, &c.Used); err != nil {
			return nil, err
		}
		list = append(list, c)
	}
	return list, rows.Err()
}

// Create inserts a validated coupon; a taken code becomes ErrDuplicateCode.
func (r PostgresRepository) Create(ctx context.Context, c Coupon) (Coupon, error) {
	err := r.DB.QueryRowContext(ctx, `
		INSERT INTO coupons (code, kind, value, max_discount, min_subtotal, starts_on, ends_on, usage_limit, per_phone_limit, active)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
		c.Code, c.Kind, c.Value, c.MaxDiscount, c.MinSubtotal, c.StartsOn, c.EndsOn, c.UsageLimit, c.PerPhoneLimit, c.Active).Scan(&c.ID)
	return c, duplicateCode(err)
}

// Update saves every editable field of one coupon.
func (r PostgresRepository) Update(ctx context.Context, c Coupon) (Coupon, error) {
	err := r.DB.QueryRowContext(ctx, `
		UPDATE coupons SET code = $2, kind = $3, value = $4, max_discount = $5, min_subtotal = $6, starts_on = $7,
			ends_on = $8, usage_limit = $9, per_phone_limit = $10, active = $11, updated_at = NOW()
		WHERE id = $1
		RETURNING (SELECT COUNT(*) FROM orders o WHERE o.coupon_id = $1 AND o.order_status <> 'cancelled')`,
		c.ID, c.Code, c.Kind, c.Value, c.MaxDiscount, c.MinSubtotal, c.StartsOn, c.EndsOn, c.UsageLimit, c.PerPhoneLimit, c.Active).Scan(&c.Used)
	if errors.Is(err, sql.ErrNoRows) {
		return Coupon{}, ErrNotFound
	}
	return c, duplicateCode(err)
}

// Delete removes a coupon only while no order (cancelled ones included) points at it, so old orders keep their link.
func (r PostgresRepository) Delete(ctx context.Context, id int) error {
	result, err := r.DB.ExecContext(ctx, `DELETE FROM coupons c WHERE c.id = $1 AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.coupon_id = c.id)`, id)
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil || n == 1 {
		return err
	}
	var exists bool
	if err := r.DB.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM coupons WHERE id = $1)`, id).Scan(&exists); err != nil {
		return err
	}
	if exists {
		return ErrInUse
	}
	return ErrNotFound
}

// FindByCode loads one switched-on coupon. forUpdate locks the row until the caller's transaction ends.
func (r PostgresRepository) FindByCode(ctx context.Context, code string, forUpdate bool) (Coupon, error) {
	query := `SELECT ` + couponColumns + ` FROM coupons c WHERE c.code = $1 AND c.active`
	if forUpdate {
		query += ` FOR UPDATE`
	}
	var c Coupon
	err := scanCoupon(r.DB.QueryRowContext(ctx, query, code), &c)
	if errors.Is(err, sql.ErrNoRows) {
		return Coupon{}, ErrNotFound
	}
	return c, err
}

// Usage counts the coupon's orders that are not cancelled, in total and for one phone. A cancelled order gives its
// use back. Checkout saves phones normalized, so plain equality matches every order that used a coupon.
func (r PostgresRepository) Usage(ctx context.Context, couponID int, phone string) (int, int, error) {
	var used, usedByPhone int
	err := r.DB.QueryRowContext(ctx, `
		SELECT COUNT(*), COUNT(*) FILTER (WHERE customer_phone = $2)
		FROM orders WHERE coupon_id = $1 AND order_status <> 'cancelled'`, couponID, phone).Scan(&used, &usedByPhone)
	return used, usedByPhone, err
}

// duplicateCode maps the unique-code violation to ErrDuplicateCode.
func duplicateCode(err error) error {
	var pqErr *pq.Error
	if errors.As(err, &pqErr) && pqErr.Code == "23505" {
		return ErrDuplicateCode
	}
	return err
}
