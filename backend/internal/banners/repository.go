package banners

import (
	"context"
	"database/sql"

	"github.com/lib/pq"
)

// PostgresStore keeps banners in the banners table and the notice in store_settings.
type PostgresStore struct{ DB *sql.DB }

// List returns every banner in display order; dates are formatted in SQL as plain YYYY-MM-DD text.
func (r PostgresStore) List(ctx context.Context) ([]Banner, error) {
	rows, err := r.DB.QueryContext(ctx, `
		SELECT id, place, image_url, video_url, tall_image_url, tall_video_url, focus_x, focus_y, title, body, button, link,
			COALESCE(to_char(starts_on, 'YYYY-MM-DD'), ''), COALESCE(to_char(ends_on, 'YYYY-MM-DD'), ''), active
		FROM banners ORDER BY position, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Banner{}
	for rows.Next() {
		var b Banner
		if err := rows.Scan(&b.ID, &b.Place, &b.ImageURL, &b.VideoURL, &b.TallImageURL, &b.TallVideoURL, &b.FocusX, &b.FocusY,
			&b.Title, &b.Text, &b.Button, &b.Link, &b.StartsOn, &b.EndsOn, &b.Active); err != nil {
			return nil, err
		}
		list = append(list, b)
	}
	return list, rows.Err()
}

// Create inserts a banner after the last one.
func (r PostgresStore) Create(ctx context.Context, b Banner) (Banner, error) {
	err := r.DB.QueryRowContext(ctx, `
		INSERT INTO banners (place, image_url, video_url, tall_image_url, tall_video_url, focus_x, focus_y, title, body, button, link,
			starts_on, ends_on, active, position)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NULLIF($12, '')::date, NULLIF($13, '')::date, $14,
			(SELECT COALESCE(MAX(position), 0) + 1 FROM banners))
		RETURNING id`,
		b.Place, b.ImageURL, b.VideoURL, b.TallImageURL, b.TallVideoURL, b.FocusX, b.FocusY, b.Title, b.Text, b.Button, b.Link,
		b.StartsOn, b.EndsOn, b.Active).Scan(&b.ID)
	return b, err
}

// Update saves every editable field of one banner.
func (r PostgresStore) Update(ctx context.Context, b Banner) error {
	return oneRow(r.DB.ExecContext(ctx, `
		UPDATE banners SET place = $2, image_url = $3, video_url = $4, tall_image_url = $5, tall_video_url = $6, focus_x = $7, focus_y = $8,
			title = $9, body = $10, button = $11, link = $12, starts_on = NULLIF($13, '')::date, ends_on = NULLIF($14, '')::date,
			active = $15, updated_at = NOW()
		WHERE id = $1`,
		b.ID, b.Place, b.ImageURL, b.VideoURL, b.TallImageURL, b.TallVideoURL, b.FocusX, b.FocusY, b.Title, b.Text, b.Button, b.Link,
		b.StartsOn, b.EndsOn, b.Active))
}

// Delete removes one banner.
func (r PostgresStore) Delete(ctx context.Context, id int) error {
	return oneRow(r.DB.ExecContext(ctx, `DELETE FROM banners WHERE id = $1`, id))
}

// Reorder numbers the given banners by their place in ids, in one statement so the order is never half saved.
func (r PostgresStore) Reorder(ctx context.Context, ids []int) error {
	_, err := r.DB.ExecContext(ctx, `UPDATE banners SET position = array_position($1::int[], id) WHERE id = ANY($1::int[])`, pq.Array(ids))
	return err
}

// Notice reads the line above the shop's menu.
func (r PostgresStore) Notice(ctx context.Context) (string, error) {
	var text string
	err := r.DB.QueryRowContext(ctx, `SELECT notice FROM store_settings WHERE id = 1`).Scan(&text)
	return text, err
}

// SetNotice saves the line above the shop's menu.
func (r PostgresStore) SetNotice(ctx context.Context, text string) error {
	return oneRow(r.DB.ExecContext(ctx, `UPDATE store_settings SET notice = $1 WHERE id = 1`, text))
}

// oneRow turns "nothing was changed" into ErrNotFound.
func oneRow(result sql.Result, err error) error {
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil || n > 0 {
		return err
	}
	return ErrNotFound
}
