package orders

import (
	"context"
	"errors"
	"testing"

	"bongkey/backend/internal/coupons"
)

// couponRequest is a one-frame (BDT 1000) order using the given coupon and the discount the customer saw.
func couponRequest(t *testing.T, key, code string, expected *int) CheckoutRequest {
	return verifiedCheckoutRequest(t, CheckoutRequest{IdempotencyKey: key, CustomerName: "QA", CustomerPhone: "+8801712345678",
		ShippingAddress: "Local", City: "Dhaka", Items: []CheckoutItem{{ProductID: 1, Quantity: 1}}, CouponCode: code, ExpectedDiscount: expected})
}

func couponTx() *checkoutTxStub {
	return &checkoutTxStub{products: map[int]ReservedProduct{1: {Name: "Frame", Price: 1000}}, stock: map[int]int{1: 1}}
}

// TestCheckoutAppliesCoupon prices the coupon on the server subtotal and saves the same totals on order and invoice.
func TestCheckoutAppliesCoupon(t *testing.T) {
	tx := couponTx()
	tx.coupon = AppliedCoupon{ID: 4, Code: "EID10", Discount: 100}
	shown := 100
	store := &checkoutStoreStub{tx: tx}
	receipt, err := (CheckoutService{Store: store, OrderTokenSecret: testOrderTokenSecret}).Place(context.Background(), couponRequest(t, "checkout-coupon-0001", " eid10 ", &shown))
	if err != nil {
		t.Fatal(err)
	}
	if tx.couponSubtotal != 1000 || tx.request.CouponCode != "EID10" {
		t.Fatalf("coupon priced on %d with code %q", tx.couponSubtotal, tx.request.CouponCode)
	}
	if receipt.Subtotal != 1000 || receipt.Discount != 100 || receipt.Total != 980 || tx.total != 980 || tx.saved != tx.coupon {
		t.Fatalf("receipt %+v, saved total %d coupon %+v", receipt, tx.total, tx.saved)
	}
	if tx.invoiceTotals != [4]int{1000, 100, 80, 980} || !store.committed {
		t.Fatalf("invoice totals %v committed=%v", tx.invoiceTotals, store.committed)
	}
}

// TestCheckoutCouponAdvanceUsesDiscountedTotal makes the bKash amount due match the discounted total.
func TestCheckoutCouponAdvanceUsesDiscountedTotal(t *testing.T) {
	tx := couponTx()
	tx.coupon = AppliedCoupon{ID: 4, Code: "EID10", Discount: 100}
	shown := 100
	request := couponRequest(t, "checkout-coupon-0002", "EID10", &shown)
	request.PaymentMethod = PayBkash
	service := CheckoutService{Store: &checkoutStoreStub{tx: tx}, OrderTokenSecret: testOrderTokenSecret, PaymentOptions: paymentOptionsStub{on: true}}
	if _, err := service.Place(context.Background(), request); err != nil {
		t.Fatal(err)
	}
	if tx.terms.AdvanceRequired != 980 {
		t.Fatalf("advance %d, want the discounted total 980", tx.terms.AdvanceRequired)
	}
}

// TestCheckoutCouponRejections never saves an order whose coupon differs from what the customer saw.
func TestCheckoutCouponRejections(t *testing.T) {
	shown, negative := 100, -1
	for name, tc := range map[string]struct {
		expected *int
		coupon   AppliedCoupon
		err      error
		want     error
	}{
		"discount changed":      {&shown, AppliedCoupon{ID: 4, Code: "EID10", Discount: 50}, nil, ErrCouponChanged},
		"coupon expired":        {&shown, AppliedCoupon{}, coupons.ErrExpired, coupons.ErrExpired},
		"used up":               {&shown, AppliedCoupon{}, coupons.ErrUsedUp, coupons.ErrUsedUp},
		"missing expected":      {nil, AppliedCoupon{}, nil, ErrInvalidCheckout},
		"negative expected":     {&negative, AppliedCoupon{}, nil, ErrInvalidCheckout},
		"phone already used it": {&shown, AppliedCoupon{}, coupons.ErrAlreadyUsed, coupons.ErrAlreadyUsed},
	} {
		tx := couponTx()
		tx.coupon, tx.couponErr = tc.coupon, tc.err
		store := &checkoutStoreStub{tx: tx}
		_, err := (CheckoutService{Store: store, OrderTokenSecret: testOrderTokenSecret}).Place(context.Background(), couponRequest(t, "checkout-coupon-0003", "EID10", tc.expected))
		if !errors.Is(err, tc.want) || tx.orderSaved || store.committed {
			t.Fatalf("%s: err=%v saved=%v committed=%v", name, err, tx.orderSaved, store.committed)
		}
	}
}

// TestCheckoutWithoutCouponIgnoresCoupons keeps old carts working: no code means no lookup and no discount.
func TestCheckoutWithoutCouponIgnoresCoupons(t *testing.T) {
	tx := couponTx()
	tx.couponErr = errors.New("coupon lookup must not run")
	receipt, err := (CheckoutService{Store: &checkoutStoreStub{tx: tx}, OrderTokenSecret: testOrderTokenSecret}).Place(context.Background(), couponRequest(t, "checkout-coupon-0004", "", nil))
	if err != nil || receipt.Discount != 0 || receipt.Total != 1080 || tx.saved != (AppliedCoupon{}) {
		t.Fatalf("receipt %+v err %v", receipt, err)
	}
}

// TestCheckoutRetryWithOtherCouponConflicts treats a changed coupon as different order data for the same retry key.
func TestCheckoutRetryWithOtherCouponConflicts(t *testing.T) {
	tx := couponTx()
	tx.stock[1] = 2
	tx.coupon = AppliedCoupon{ID: 4, Code: "EID10", Discount: 100}
	shown := 100
	service := CheckoutService{Store: &checkoutStoreStub{tx: tx}, OrderTokenSecret: testOrderTokenSecret}
	if _, err := service.Place(context.Background(), couponRequest(t, "checkout-coupon-0005", "EID10", &shown)); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Place(context.Background(), couponRequest(t, "checkout-coupon-0005", "OTHER5", &shown)); !errors.Is(err, ErrIdempotencyConflict) {
		t.Fatalf("other coupon on same key: %v", err)
	}
	receipt, err := service.Place(context.Background(), couponRequest(t, "checkout-coupon-0005", "eid10", &shown))
	if err != nil || receipt.Total != 980 {
		t.Fatalf("same coupon retry: %+v %v", receipt, err)
	}
}
