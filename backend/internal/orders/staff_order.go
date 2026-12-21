package orders

import (
	"errors"
	"strings"
	"unicode/utf8"
)

// staffDiscountPercent is the owner's limit (2026-12-13) on a special price staff may give, as a share of the frames'
// price; the delivery charge is never discounted. The owner makes a coupon for anything bigger.
const staffDiscountPercent = 10

// maxDiscountReason matches the orders.discount_reason database check.
const maxDiscountReason = 200

// ErrStaffDiscount means a special price is above the limit or has no reason.
var ErrStaffDiscount = errors.New("staff discount not allowed")

// SourceWebsite marks an order the customer placed in the shop.
const SourceWebsite = "website"

// staffSources are the places staff may take an order from; the website is every order without a source.
var staffSources = map[string]bool{"whatsapp": true, "facebook": true, "phone": true}

// checkStaffOrder cleans and checks the staff-only fields. Staff orders are frames only: a lens needs a prescription
// and an agreed price, so staff make a lens code for it. A coupon and a special price are never combined.
func checkStaffOrder(request *CheckoutRequest) error {
	if request.Source == "" {
		if request.StaffDiscount != 0 || request.DiscountReason != "" {
			return ErrInvalidCheckout
		}
		return nil
	}
	if !staffSources[request.Source] {
		return ErrInvalidCheckout
	}
	for _, item := range request.Items {
		if item.LensKind != "" {
			return ErrInvalidCheckout
		}
	}
	request.DiscountReason = strings.TrimSpace(request.DiscountReason)
	if request.StaffDiscount == 0 {
		request.DiscountReason = ""
		return nil
	}
	if request.CouponCode != "" {
		return ErrInvalidCheckout
	}
	if request.StaffDiscount < 0 || request.DiscountReason == "" || utf8.RuneCountInString(request.DiscountReason) > maxDiscountReason {
		return ErrStaffDiscount
	}
	return nil
}

// staffDiscountLimit is the biggest special price on these frames, rounded down to whole taka.
func staffDiscountLimit(subtotal int) int {
	return int(int64(subtotal) * staffDiscountPercent / 100)
}
