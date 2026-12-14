package audit

import (
	"context"
	"database/sql"
	"time"
)

// Action is one successful change an owner or moderator made. Name is "METHOD /route/:id", which the admin page words.
type Action struct {
	ID        int64     `json:"id"`
	AdminName string    `json:"admin_name"`
	Name      string    `json:"action"`
	RecordID  string    `json:"record_id"`
	CreatedAt time.Time `json:"created_at"`
}

// ActionStore appends and lists admin actions; the table refuses edits.
type ActionStore struct{ DB *sql.DB }

// Record appends one action with the person's name as it was at that time.
func (s ActionStore) Record(ctx context.Context, adminID int64, adminName, action, recordID string) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO admin_actions (admin_id, admin_name, action, record_id) VALUES ($1, $2, $3, $4)`,
		adminID, adminName, action, recordID)
	return err
}

// Recent returns up to 100 actions older than beforeID (0 = newest first page), newest first.
func (s ActionStore) Recent(ctx context.Context, beforeID int64) ([]Action, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT id, admin_name, action, record_id, created_at FROM admin_actions
		WHERE ($1 = 0 OR id < $1) ORDER BY id DESC LIMIT $2`, beforeID, pageSize)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Action{}
	for rows.Next() {
		var a Action
		if err := rows.Scan(&a.ID, &a.AdminName, &a.Name, &a.RecordID, &a.CreatedAt); err != nil {
			return nil, err
		}
		list = append(list, a)
	}
	return list, rows.Err()
}
