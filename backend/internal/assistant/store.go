package assistant

import (
	"context"
	"database/sql"
)

// PostgresDailyCounter keeps the shop-wide count of conversations per Bangladesh day.
type PostgresDailyCounter struct{ DB *sql.DB }

// StartToday adds one to today's count in a single atomic statement, so two servers cannot both pass the limit
// with the same number.
func (p PostgresDailyCounter) StartToday(ctx context.Context) (int, error) {
	var started int
	err := p.DB.QueryRowContext(ctx, `
		INSERT INTO assistant_daily_sessions (day, started)
		VALUES ((NOW() AT TIME ZONE 'Asia/Dhaka')::DATE, 1)
		ON CONFLICT (day) DO UPDATE SET started = assistant_daily_sessions.started + 1
		RETURNING started`).Scan(&started)
	return started, err
}
