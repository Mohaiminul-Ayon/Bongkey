package couriercash

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"
)

// payoutRecorder keeps the last payout that passed the service's checks.
type payoutRecorder struct {
	Store
	saved *NewPayout
}

// Record keeps the payout instead of writing it.
func (r *payoutRecorder) Record(_ context.Context, payout NewPayout) error {
	r.saved = &payout
	return nil
}

// TestRecordPayout sorts orders, counts a repeated one once and refuses unusable input before storage.
func TestRecordPayout(t *testing.T) {
	today := time.Now().Add(-time.Minute)
	store := &payoutRecorder{}
	service := Service{Store: store}
	if err := service.Record(context.Background(), NewPayout{OrderIDs: []int{9, 4, 9}, Received: 0, Note: " SF-88 ", PaidOn: today}); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(store.saved.OrderIDs, []int{4, 9}) || store.saved.Note != "SF-88" {
		t.Fatalf("saved %+v", store.saved)
	}
	store.saved = nil
	for name, payout := range map[string]NewPayout{
		"no orders":     {Received: 100, PaidOn: today},
		"bad order":     {OrderIDs: []int{0}, Received: 100, PaidOn: today},
		"negative":      {OrderIDs: []int{1}, Received: -1, PaidOn: today},
		"long note":     {OrderIDs: []int{1}, Note: strings.Repeat("a", maxNote+1), PaidOn: today},
		"no date":       {OrderIDs: []int{1}},
		"future date":   {OrderIDs: []int{1}, PaidOn: time.Now().Add(48 * time.Hour)},
		"too many rows": {OrderIDs: manyIDs(maxOrders + 1), PaidOn: today},
	} {
		if err := service.Record(context.Background(), payout); !errors.Is(err, ErrInvalidPayout) || store.saved != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
}

// manyIDs lists n different order IDs.
func manyIDs(n int) []int {
	ids := make([]int, n)
	for i := range ids {
		ids[i] = i + 1
	}
	return ids
}
