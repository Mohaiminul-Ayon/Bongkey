package dashboard

import (
	"testing"
	"time"
)

// TestPeriodStartsUseBangladeshDates checks that just after midnight in Dhaka (still yesterday in UTC) counts as
// the new day and month, and that the week includes today plus six days.
func TestPeriodStartsUseBangladeshDates(t *testing.T) {
	now := time.Date(2026, 11, 30, 18, 30, 0, 0, time.UTC) // 00:30 on 1 December in Dhaka
	today, week, month := periodStarts(now)
	if want := time.Date(2026, 11, 30, 18, 0, 0, 0, time.UTC); !today.Equal(want) || !month.Equal(want) {
		t.Fatalf("today=%v month=%v, want %v", today, month, want)
	}
	if want := time.Date(2026, 11, 24, 18, 0, 0, 0, time.UTC); !week.Equal(want) {
		t.Fatalf("week=%v, want %v", week, want)
	}
}

// TestAverageRoundsHalfUp keeps the average in whole taka and safe with no orders.
func TestAverageRoundsHalfUp(t *testing.T) {
	for _, tc := range []struct{ sales, orders, want int }{{0, 0, 0}, {1000, 3, 333}, {1001, 2, 501}, {999, 2, 500}} {
		if got := average(tc.sales, tc.orders); got != tc.want {
			t.Fatalf("average(%d, %d) = %d, want %d", tc.sales, tc.orders, got, tc.want)
		}
	}
}
