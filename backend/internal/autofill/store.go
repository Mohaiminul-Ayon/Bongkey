package autofill

import (
	"context"
	"database/sql"
	"encoding/json"
)

// PostgresStore keeps suggestions in PostgreSQL.
type PostgresStore struct{ DB *sql.DB }

// Start inserts the request first and counts after, so requests at the same moment on two servers can only both be
// refused at the limit, never both pass it. The day is the Bangladesh day.
func (p PostgresStore) Start(ctx context.Context) (int64, int, error) {
	var id int64
	if err := p.DB.QueryRowContext(ctx, `INSERT INTO product_suggestions DEFAULT VALUES RETURNING id`).Scan(&id); err != nil {
		return 0, 0, err
	}
	var today int
	err := p.DB.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM product_suggestions
		WHERE created_at >= DATE_TRUNC('day', NOW() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka'`).Scan(&today)
	return id, today, err
}

// SaveSuggested stores the AI's answer for one request.
func (p PostgresStore) SaveSuggested(ctx context.Context, id int64, fields Fields) error {
	value, err := json.Marshal(fields)
	if err != nil {
		return err
	}
	_, err = p.DB.ExecContext(ctx, `UPDATE product_suggestions SET suggested = $2 WHERE id = $1`, id, value)
	return err
}

// Learn stores the saved product beside its suggestion. A product without a suggestion changes nothing, and a
// suggestion already used by one product cannot be taken over by another.
func (p PostgresStore) Learn(ctx context.Context, id int64, productID int, final Fields) error {
	value, err := json.Marshal(final)
	if err != nil {
		return err
	}
	_, err = p.DB.ExecContext(ctx, `
		UPDATE product_suggestions SET product_id = $2, final = $3, learned_at = NOW()
		WHERE suggested IS NOT NULL AND (product_id = $2 OR (id = $1 AND product_id IS NULL AND final IS NULL))`, id, productID, value)
	return err
}

// Corrections returns the latest suggestions the shop saved with changes, newest first.
func (p PostgresStore) Corrections(ctx context.Context, limit int) ([]Correction, error) {
	rows, err := p.DB.QueryContext(ctx, `
		SELECT suggested, final FROM product_suggestions
		WHERE final IS NOT NULL AND final <> suggested ORDER BY learned_at DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Correction{}
	for rows.Next() {
		var suggested, final []byte
		if err := rows.Scan(&suggested, &final); err != nil {
			return nil, err
		}
		var c Correction
		if err := json.Unmarshal(suggested, &c.Suggested); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(final, &c.Final); err != nil {
			return nil, err
		}
		list = append(list, c)
	}
	return list, rows.Err()
}

// ProductNames returns the newest product names, so a new name does not repeat one.
func (p PostgresStore) ProductNames(ctx context.Context, limit int) ([]string, error) {
	rows, err := p.DB.QueryContext(ctx, `SELECT name FROM products WHERE parent_product_id IS NULL ORDER BY id DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	names := []string{}
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, err
		}
		names = append(names, name)
	}
	return names, rows.Err()
}
