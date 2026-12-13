package orders

import (
	"context"
	"errors"
	"reflect"
	"testing"
)

type fulfillmentTxStub struct {
	status       string
	restoreCount int
	updateCount  int
	lensBlock    error
	restored     []int
	events       []string
	noStock      bool
	hold         bool
	refunds      int
	refundBlock  error
}

// LensReadiness returns the stub's open lens step, if any.
func (tx *fulfillmentTxStub) LensReadiness(context.Context, int) error { return tx.lensBlock }

// LockOrder returns the stub's current serialized state.
func (tx *fulfillmentTxStub) LockOrder(context.Context, int) (string, error) {
	return tx.status, nil
}

// RestoreStock records one requested stock restoration.
func (tx *fulfillmentTxStub) RestoreStock(_ context.Context, _ int, _ string, itemIDs []int) error {
	tx.restoreCount++
	tx.restored = itemIDs
	return nil
}

// ReserveReplacement refuses when the stub has no stock.
func (tx *fulfillmentTxStub) ReserveReplacement(context.Context, int) error {
	if tx.noStock {
		return ErrNoStockToResend
	}
	return nil
}

// OnHold returns whether the stub order has a missing frame.
func (tx *fulfillmentTxStub) OnHold(context.Context, int) (bool, error) { return tx.hold, nil }

// SetRefundDue counts refunds, or refuses like a waiting payment does.
func (tx *fulfillmentTxStub) SetRefundDue(context.Context, int) error {
	if tx.refundBlock == nil {
		tx.refunds++
	}
	return tx.refundBlock
}

// AddEvent keeps the history kinds in order.
func (tx *fulfillmentTxStub) AddEvent(_ context.Context, _ int, kind, _ string) error {
	tx.events = append(tx.events, kind)
	return nil
}

// UpdateStatus records and applies the accepted transition.
func (tx *fulfillmentTxStub) UpdateStatus(_ context.Context, _ int, current, next string) error {
	if tx.status != current {
		return ErrFulfillmentConflict
	}
	tx.status = next
	tx.updateCount++
	return nil
}

type fulfillmentStoreStub struct {
	tx    *fulfillmentTxStub
	calls int
}

// InTransaction runs the service work against one serialized stub transaction.
func (store *fulfillmentStoreStub) InTransaction(_ context.Context, work func(FulfillmentTx) error) error {
	store.calls++
	return work(store.tx)
}

// TestFulfillmentTransitions checks progression, cancellation idempotency, and invalid moves.
func TestFulfillmentTransitions(t *testing.T) {
	ctx := context.Background()
	store := &fulfillmentStoreStub{tx: &fulfillmentTxStub{status: "pending"}}
	service := FulfillmentService{Store: store}
	if status, err := service.ChangeStatus(ctx, 7, StatusChange{Status: "confirmed"}); err != nil || status != "confirmed" || store.tx.restoreCount != 0 {
		t.Fatalf("confirmation status=%q restore=%d err=%v", status, store.tx.restoreCount, err)
	}
	if status, err := service.ChangeStatus(ctx, 7, StatusChange{Status: "cancelled"}); err != nil || status != "cancelled" || store.tx.restoreCount != 1 {
		t.Fatalf("cancellation status=%q restore=%d err=%v", status, store.tx.restoreCount, err)
	}
	if status, err := service.ChangeStatus(ctx, 7, StatusChange{Status: "cancelled"}); err != nil || status != "cancelled" || store.tx.restoreCount != 1 || store.tx.updateCount != 2 {
		t.Fatalf("repeated cancellation status=%q restore=%d updates=%d err=%v", status, store.tx.restoreCount, store.tx.updateCount, err)
	}

	store.tx.status = "preparing"
	if _, err := service.ChangeStatus(ctx, 7, StatusChange{Status: "cancelled"}); !errors.Is(err, ErrInvalidOrderTransition) || store.tx.restoreCount != 1 {
		t.Fatalf("invalid cancellation err=%v restore=%d", err, store.tx.restoreCount)
	}
	before := store.calls
	if _, err := service.ChangeStatus(ctx, 7, StatusChange{Status: "refunded"}); !errors.Is(err, ErrInvalidOrderStatus) || store.calls != before {
		t.Fatalf("unknown status reached storage: err=%v calls=%d", err, store.calls)
	}
}

// TestLensOrderConfirmationWaitsForReview keeps a lens order pending until its review steps are done.
func TestLensOrderConfirmationWaitsForReview(t *testing.T) {
	for _, block := range []error{ErrLensPriceNotFinal, ErrPrescriptionNotAccepted, ErrAdvanceNotReceived} {
		store := &fulfillmentStoreStub{tx: &fulfillmentTxStub{status: "pending", lensBlock: block}}
		if _, err := (FulfillmentService{Store: store}).ChangeStatus(context.Background(), 7, StatusChange{Status: "confirmed"}); !errors.Is(err, block) || store.tx.status != "pending" {
			t.Fatalf("confirmed despite %v: status=%s err=%v", block, store.tx.status, err)
		}
		// Cancelling is still allowed, so an unpaid lens order can be closed.
		if status, err := (FulfillmentService{Store: store}).ChangeStatus(context.Background(), 7, StatusChange{Status: "cancelled"}); err != nil || status != "cancelled" {
			t.Fatalf("cancel of blocked lens order failed: %v", err)
		}
	}
}

// TestDeliveryProblems walks a parcel through a failed try, a second try, a loss, a replacement and a return, and
// refuses the moves that would count stock or money twice.
func TestDeliveryProblems(t *testing.T) {
	ctx := context.Background()
	tx := &fulfillmentTxStub{status: "shipped"}
	service := FulfillmentService{Store: &fulfillmentStoreStub{tx: tx}}
	move := func(change StatusChange) error { _, err := service.ChangeStatus(ctx, 7, change); return err }

	if err := move(StatusChange{Status: "delivery_failed", Reason: "bored"}); !errors.Is(err, ErrInvalidFailReason) {
		t.Fatalf("unknown reason: %v", err)
	}
	if err := move(StatusChange{Status: "returned"}); !errors.Is(err, ErrInvalidOrderTransition) {
		t.Fatalf("returned straight from shipped: %v", err)
	}
	for _, change := range []StatusChange{{Status: "delivery_failed", Reason: "not_home"}, {Status: "shipped"}, {Status: "lost"}} {
		if err := move(change); err != nil {
			t.Fatalf("%s: %v", change.Status, err)
		}
	}
	tx.noStock = true
	if err := move(StatusChange{Status: "preparing"}); !errors.Is(err, ErrNoStockToResend) || tx.status != "lost" {
		t.Fatalf("replacement without stock: %v status=%s", err, tx.status)
	}
	tx.noStock = false
	for _, change := range []StatusChange{{Status: "preparing"}, {Status: "shipped"}, {Status: "delivery_failed", Reason: "refused"}} {
		if err := move(change); err != nil {
			t.Fatalf("%s: %v", change.Status, err)
		}
	}
	if tx.restoreCount != 0 {
		t.Fatal("stock came back before the parcel did")
	}
	if err := move(StatusChange{Status: "returned", SellableItems: []int{4}}); err != nil || tx.restoreCount != 1 || !reflect.DeepEqual(tx.restored, []int{4}) {
		t.Fatalf("return: %v restores=%d items=%v", err, tx.restoreCount, tx.restored)
	}
	// A second click changes nothing, and a returned order can go nowhere else.
	if err := move(StatusChange{Status: "returned", SellableItems: []int{4}}); err != nil || tx.restoreCount != 1 {
		t.Fatalf("repeated return: %v restores=%d", err, tx.restoreCount)
	}
	if err := move(StatusChange{Status: "shipped"}); !errors.Is(err, ErrInvalidOrderTransition) {
		t.Fatalf("shipped after return: %v", err)
	}
	want := []string{"delivery_failed", "shipped_again", "lost", "replacement", "delivery_failed", "returned"}
	if !reflect.DeepEqual(tx.events, want) {
		t.Fatalf("history = %v", tx.events)
	}
}

// TestOrderOnHold lets an order with a missing frame go nowhere but cancelled, with a refund, even while packing.
func TestOrderOnHold(t *testing.T) {
	for current, next := range map[string]string{"pending": "confirmed", "confirmed": "preparing", "preparing": "shipped"} {
		tx := &fulfillmentTxStub{status: current, hold: true, refundBlock: ErrPaymentWaiting}
		service := FulfillmentService{Store: &fulfillmentStoreStub{tx: tx}}
		if _, err := service.ChangeStatus(context.Background(), 7, StatusChange{Status: next}); !errors.Is(err, ErrOrderOnHold) {
			t.Fatalf("%s to %s on hold: %v", current, next, err)
		}
		if _, err := service.ChangeStatus(context.Background(), 7, StatusChange{Status: "cancelled"}); !errors.Is(err, ErrPaymentWaiting) || tx.status != current {
			t.Fatalf("%s cancelled with a payment waiting: %v", current, err)
		}
		tx.refundBlock = nil
		for range 2 {
			if _, err := service.ChangeStatus(context.Background(), 7, StatusChange{Status: "cancelled"}); err != nil || tx.refunds != 1 || tx.restoreCount != 1 {
				t.Fatalf("%s cancel: %v refunds=%d restores=%d", current, err, tx.refunds, tx.restoreCount)
			}
		}
	}
}

// TestReturnWithDamagedFrames keeps stock unchanged when staff tick nothing as fit to sell; an empty tick list must
// never be read as "everything".
func TestReturnWithDamagedFrames(t *testing.T) {
	tx := &fulfillmentTxStub{status: "delivery_failed"}
	if _, err := (FulfillmentService{Store: &fulfillmentStoreStub{tx: tx}}).ChangeStatus(context.Background(), 7, StatusChange{Status: "returned"}); err != nil || tx.restoreCount != 0 {
		t.Fatalf("damaged return: %v restores=%d", err, tx.restoreCount)
	}
}

// TestAddressChangeRules keeps a shipped address fixed and refuses a move that would change the delivery charge.
func TestAddressChangeRules(t *testing.T) {
	for _, tc := range []struct {
		status, from, to string
		want             error
	}{
		{"pending", "Dhaka", "Dhaka", nil},
		{"delivery_failed", "Sylhet", "Khulna", nil},
		{"confirmed", "Dhaka", "Gazipur", ErrDeliveryZone},
		{"preparing", "Gazipur", "dhaka", ErrDeliveryZone},
		{"shipped", "Dhaka", "Dhaka", ErrAddressClosed},
		{"delivered", "Dhaka", "Dhaka", ErrAddressClosed},
		{"cancelled", "Dhaka", "Dhaka", ErrAddressClosed},
	} {
		if err := checkAddressChange(tc.status, tc.from, tc.to); !errors.Is(err, tc.want) {
			t.Fatalf("%+v: %v", tc, err)
		}
	}
	service := ContactService{}
	for _, change := range []AddressChange{{Phone: "123", Address: "House 5", City: "Dhaka"}, {Phone: "01712345678", City: "Dhaka"}, {Phone: "01712345678", Address: "House 5", City: "Dakka"}} {
		if err := service.UpdateAddress(context.Background(), 7, change); !errors.Is(err, ErrInvalidAddress) {
			t.Fatalf("%+v: %v", change, err)
		}
	}
	if err := service.RecordCall(context.Background(), 7, "shouted"); !errors.Is(err, ErrInvalidCall) {
		t.Fatalf("unknown call result: %v", err)
	}
}
