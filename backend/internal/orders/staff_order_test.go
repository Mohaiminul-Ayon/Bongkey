package orders

import (
	"context"
	"errors"
	"testing"
)

// staffRequest is a WhatsApp order for one BDT 1000 frame.
func staffRequest(key string, change func(*CheckoutRequest)) CheckoutRequest {
	fee := 80
	request := CheckoutRequest{IdempotencyKey: key, CustomerName: "QA", CustomerPhone: "01712345678", ShippingAddress: "Local", City: "Dhaka",
		ExpectedDeliveryFee: &fee, Items: []CheckoutItem{{ProductID: 1, Quantity: 1}}, Source: "whatsapp"}
	change(&request)
	return request
}

// TestStaffOrderDiscount accepts a special price up to the limit and saves it on the order, invoice and advance.
func TestStaffOrderDiscount(t *testing.T) {
	tx := couponTx()
	service := CheckoutService{Store: &checkoutStoreStub{tx: tx}, OrderTokenSecret: testOrderTokenSecret, PaymentOptions: paymentOptionsStub{on: true}}
	receipt, err := service.Place(context.Background(), staffRequest("staff-order-test-0001", func(r *CheckoutRequest) {
		r.StaffDiscount, r.DiscountReason, r.PaymentMethod = 100, " old customer ", PayBkash
	}))
	if err != nil {
		t.Fatal(err)
	}
	if receipt.Total != 980 || tx.saved != (AppliedCoupon{Discount: 100}) || tx.invoiceTotals != [4]int{1000, 100, 80, 980} || tx.terms.AdvanceRequired != 980 {
		t.Fatalf("receipt %+v saved %+v invoice %v advance %d", receipt, tx.saved, tx.invoiceTotals, tx.terms.AdvanceRequired)
	}
	if tx.request.Source != "whatsapp" || tx.request.DiscountReason != "old customer" {
		t.Fatalf("saved source %q reason %q", tx.request.Source, tx.request.DiscountReason)
	}
}

// TestStaffOrderRejections saves nothing when a staff field breaks a rule.
func TestStaffOrderRejections(t *testing.T) {
	shown := 100
	for name, tc := range map[string]struct {
		change func(*CheckoutRequest)
		want   error
	}{
		"over the limit":        {func(r *CheckoutRequest) { r.StaffDiscount, r.DiscountReason = 101, "QA" }, ErrStaffDiscount},
		"no reason":             {func(r *CheckoutRequest) { r.StaffDiscount, r.DiscountReason = 50, "  " }, ErrStaffDiscount},
		"negative":              {func(r *CheckoutRequest) { r.StaffDiscount, r.DiscountReason = -50, "QA" }, ErrStaffDiscount},
		"unknown source":        {func(r *CheckoutRequest) { r.Source = "website" }, ErrInvalidCheckout},
		"discount on a website": {func(r *CheckoutRequest) { r.Source, r.StaffDiscount, r.DiscountReason = "", 50, "QA" }, ErrInvalidCheckout},
		"lens":                  {func(r *CheckoutRequest) { r.Items[0].LensKind, r.Items[0].LensQuoteCode = LensKindCustom, "LQABCDEFGH" }, ErrInvalidCheckout},
		"coupon and discount": {func(r *CheckoutRequest) {
			r.StaffDiscount, r.DiscountReason, r.CouponCode, r.ExpectedDiscount = 50, "QA", "EID10", &shown
		}, ErrInvalidCheckout},
	} {
		store := &checkoutStoreStub{tx: couponTx()}
		_, err := (CheckoutService{Store: store, OrderTokenSecret: testOrderTokenSecret}).Place(context.Background(), staffRequest("staff-order-test-0002", tc.change))
		if !errors.Is(err, tc.want) || store.committed || store.tx.orderSaved {
			t.Errorf("%s: err=%v committed=%v", name, err, store.committed)
		}
	}
}
