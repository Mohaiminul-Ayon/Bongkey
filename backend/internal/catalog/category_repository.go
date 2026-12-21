package catalog

import (
	"context"
	"database/sql"
	"errors"

	"bongkey/backend/internal/models"

	"github.com/lib/pq"
)

// PostgresCategoryRepository persists categories in PostgreSQL.
type PostgresCategoryRepository struct{ DB *sql.DB }

// List reads categories in their existing display order.
func (r PostgresCategoryRepository) List(ctx context.Context) ([]models.Category, error) {
	if r.DB == nil {
		return nil, ErrUnavailable
	}
	rows, err := r.DB.QueryContext(ctx, `SELECT id, name, slug, description FROM categories ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	categories := make([]models.Category, 0)
	for rows.Next() {
		var category models.Category
		if err := rows.Scan(&category.ID, &category.Name, &category.Slug, &category.Description); err != nil {
			return nil, err
		}
		categories = append(categories, category)
	}
	return categories, rows.Err()
}

// Save inserts or updates only category fields that the owner can edit.
func (r PostgresCategoryRepository) Save(ctx context.Context, id int, category models.Category) error {
	if r.DB == nil {
		return ErrUnavailable
	}
	if id == 0 {
		_, err := r.DB.ExecContext(ctx, `INSERT INTO categories (name, slug, description) VALUES ($1,$2,$3)`, category.Name, category.Slug, category.Description)
		return slugTaken(err)
	}
	_, err := r.DB.ExecContext(ctx, `UPDATE categories SET name=$1, slug=$2, description=$3, updated_at=NOW() WHERE id=$4`, category.Name, category.Slug, category.Description, id)
	return slugTaken(err)
}

// Delete removes one category; the check and the delete are one statement, so a product saved meanwhile is noticed.
func (r PostgresCategoryRepository) Delete(ctx context.Context, id int) error {
	if r.DB == nil {
		return ErrUnavailable
	}
	result, err := r.DB.ExecContext(ctx, `DELETE FROM categories WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM products WHERE category_id = $1)`, id)
	if err != nil {
		return err
	}
	if count, err := result.RowsAffected(); err != nil || count > 0 {
		return err
	}
	return ErrCategoryInUse
}

// slugTaken turns the unique-address error into ErrCategoryExists.
func slugTaken(err error) error {
	var pqErr *pq.Error
	if errors.As(err, &pqErr) && pqErr.Code == "23505" {
		return ErrCategoryExists
	}
	return err
}
