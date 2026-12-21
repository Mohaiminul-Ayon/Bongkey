package shop

import (
	"context"
	"database/sql"
)

// PostgresStore keeps the parts in the shop_settings table.
type PostgresStore struct{ DB *sql.DB }

// Load reads every saved part.
func (r PostgresStore) Load(ctx context.Context) (map[string][]byte, error) {
	rows, err := r.DB.QueryContext(ctx, `SELECT part, value FROM shop_settings`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	parts := map[string][]byte{}
	for rows.Next() {
		var part string
		var value []byte
		if err := rows.Scan(&part, &value); err != nil {
			return nil, err
		}
		parts[part] = value
	}
	return parts, rows.Err()
}

// Save writes one part, replacing the earlier value.
func (r PostgresStore) Save(ctx context.Context, part string, value []byte) error {
	_, err := r.DB.ExecContext(ctx, `
		INSERT INTO shop_settings (part, value) VALUES ($1, $2)
		ON CONFLICT (part) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`, part, value)
	return err
}
