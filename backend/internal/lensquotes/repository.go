package lensquotes

import (
	"context"
	"database/sql"
	"errors"
)

// dbtx is the part of *sql.DB and *sql.Tx the repository needs, so checkout can read quotes on its own transaction.
type dbtx interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

// PostgresRepository stores lens quotes in PostgreSQL.
type PostgresRepository struct{ DB dbtx }

// quoteColumns is shared by every read; the date is formatted in SQL so Go parses one plain YYYY-MM-DD form.
const quoteColumns = `q.id, q.code, q.phone, COALESCE(q.product_id, 0), q.description, q.price,
	to_char(q.expires_on, 'YYYY-MM-DD'), q.active, q.created_at`

// scanQuote reads quoteColumns in order, then any extra columns.
func scanQuote(row interface{ Scan(...any) error }, q *Quote, extra ...any) error {
	return row.Scan(append([]any{&q.ID, &q.Code, &q.Phone, &q.ProductID, &q.Description, &q.Price, &q.ExpiresOn, &q.Active, &q.CreatedAt}, extra...)...)
}

// Create inserts a validated quote and returns it as saved.
func (r PostgresRepository) Create(ctx context.Context, q Quote) (Quote, error) {
	err := r.DB.QueryRowContext(ctx, `
		INSERT INTO lens_quotes (code, phone, product_id, description, price, expires_on)
		VALUES ($1, $2, NULLIF($3, 0), $4, $5, $6)
		RETURNING id, created_at, COALESCE((SELECT name FROM products WHERE id = NULLIF($3, 0)), '')`,
		q.Code, q.Phone, q.ProductID, q.Description, q.Price, q.ExpiresOn).Scan(&q.ID, &q.CreatedAt, &q.ProductName)
	return q, err
}

// List returns the newest quotes with the frame name and the order that used each one.
func (r PostgresRepository) List(ctx context.Context, limit int) ([]Quote, error) {
	rows, err := r.DB.QueryContext(ctx, `
		SELECT `+quoteColumns+`, COALESCE(p.name, ''), COALESCE(u.order_number, '')
		FROM lens_quotes q
		LEFT JOIN products p ON p.id = q.product_id
		LEFT JOIN LATERAL (`+usedBySQL+`) u ON true
		ORDER BY q.created_at DESC, q.id DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Quote{}
	for rows.Next() {
		var q Quote
		if err := scanQuote(rows, &q, &q.ProductName, &q.UsedBy); err != nil {
			return nil, err
		}
		list = append(list, q)
	}
	return list, rows.Err()
}

// usedBySQL finds the non-cancelled order using quote q.id; a cancelled order gives the quote back.
const usedBySQL = `SELECT o.order_number FROM order_items i JOIN orders o ON o.id = i.order_id
	WHERE i.lens_quote_id = q.id AND o.order_status <> 'cancelled' ORDER BY o.id LIMIT 1`

// SwitchOff marks a quote off; switching an off quote again changes nothing.
func (r PostgresRepository) SwitchOff(ctx context.Context, id int64) error {
	result, err := r.DB.ExecContext(ctx, `UPDATE lens_quotes SET active = false WHERE id = $1`, id)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// ProductID resolves an active frame by slug.
func (r PostgresRepository) ProductID(ctx context.Context, slug string) (int, error) {
	var id int
	err := r.DB.QueryRowContext(ctx, `SELECT id FROM products WHERE slug = $1 AND is_active`, slug).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, ErrFrameNotFound
	}
	return id, err
}

// FindByCode loads one switched-on quote, optionally locking its row until the caller's transaction ends.
func (r PostgresRepository) FindByCode(ctx context.Context, code string, forUpdate bool) (Quote, error) {
	query := `SELECT ` + quoteColumns + ` FROM lens_quotes q WHERE q.code = $1 AND q.active`
	if forUpdate {
		query += ` FOR UPDATE`
	}
	var q Quote
	err := scanQuote(r.DB.QueryRowContext(ctx, query, code), &q)
	if errors.Is(err, sql.ErrNoRows) {
		return Quote{}, ErrNotFound
	}
	return q, err
}

// UsedBy returns the order number of the non-cancelled order using the quote, or "".
func (r PostgresRepository) UsedBy(ctx context.Context, quoteID int64) (string, error) {
	var number string
	err := r.DB.QueryRowContext(ctx, `SELECT u.order_number FROM (SELECT $1::bigint AS id) q, LATERAL (`+usedBySQL+`) u`, quoteID).Scan(&number)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return number, err
}

// FitsFrame accepts the quote's frame itself or any colour option made from it.
func (r PostgresRepository) FitsFrame(ctx context.Context, quoteProductID, productID int) (bool, error) {
	var fits bool
	err := r.DB.QueryRowContext(ctx, `
		SELECT EXISTS (SELECT 1 FROM products WHERE id = $2 AND (id = $1 OR parent_product_id = $1))`, quoteProductID, productID).Scan(&fits)
	return fits, err
}
