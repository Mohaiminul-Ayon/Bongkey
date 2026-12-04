package orders

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"bongkey/backend/internal/lensquotes"
)

type prescriptionSaverStub struct {
	saved   []string
	removed []string
}

// Save records one stored file name.
func (s *prescriptionSaverStub) Save([]byte) (string, error) {
	name := "file" + string(rune('a'+len(s.saved)))
	s.saved = append(s.saved, name)
	return name, nil
}

// Remove records cleanup of a file whose order did not commit.
func (s *prescriptionSaverStub) Remove(name string) { s.removed = append(s.removed, name) }

func power(v int) *int { return &v }

// lensCheckout places one line against a frame priced 1000 and the lens types used by these tests.
func lensCheckout(t *testing.T, item CheckoutItem) (*checkoutTxStub, *prescriptionSaverStub, CheckoutReceipt, error) {
	t.Helper()
	tx := &checkoutTxStub{
		products: map[int]ReservedProduct{1: {Name: "Frame", Price: 1000}},
		stock:    map[int]int{1: 5},
		lenses: map[int]LensChoice{
			7: {Name: "Blue-cut", Price: 2500, MaxPower: 600},
			8: {Name: "Power tint", Price: 3000, MaxPower: 400, PrescriptionRequired: true},
		},
		quotes: map[string]QuotedLens{"LQ23456789": {ID: 3, Description: "-16 both eyes, thin lens", Price: 4200}},
	}
	saver := &prescriptionSaverStub{}
	service := CheckoutService{Store: &checkoutStoreStub{tx: tx}, EmailProofSecret: testEmailProofSecret, OrderTokenSecret: testOrderTokenSecret, Prescriptions: saver}
	receipt, err := service.Place(context.Background(), verifiedCheckoutRequest(t, CheckoutRequest{
		IdempotencyKey: "checkout-lens-test-0001", CustomerName: "QA", CustomerPhone: "01712345678", ShippingAddress: "Local", City: "Dhaka",
		Items: []CheckoutItem{item},
	}))
	return tx, saver, receipt, err
}

// TestCheckoutPricesLensLines adds the server's lens price and marks it final only when the stated power is covered.
func TestCheckoutPricesLensLines(t *testing.T) {
	file := []byte("%PDF-1.7")
	for name, tc := range map[string]struct {
		item       CheckoutItem
		lensPrice  int
		final      bool
		status     string
		label      string
		savedFiles int
	}{
		"no power":           {CheckoutItem{ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensNoPower}, 2500, true, "", "Blue-cut · no power", 0},
		"power within limit": {CheckoutItem{ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensWithPower, SPHRight: power(-575), SPHLeft: power(600), Prescription: file}, 2500, true, "pending", "Blue-cut · with power", 1},
		"power above limit":  {CheckoutItem{ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensWithPower, SPHRight: power(-1600), SPHLeft: power(-200), Prescription: file}, 2500, false, "pending", "Blue-cut · with power", 1},
		"power not sure":     {CheckoutItem{ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensWithPower, SPHLeft: power(-200), Prescription: file}, 2500, false, "pending", "Blue-cut · with power", 1},
		"custom lens quote":  {CheckoutItem{ProductID: 1, Quantity: 1, LensKind: LensKindCustom, LensQuoteCode: " lq23456789 "}, 4200, true, "accepted", "Custom lens · quote LQ23456789", 0},
	} {
		tx, saver, receipt, err := lensCheckout(t, tc.item)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		line := tx.lines[0]
		if line.LensPrice != tc.lensPrice || line.LensPriceFinal != tc.final || line.PrescriptionStatus != tc.status || tx.labels[0] != tc.label {
			t.Fatalf("%s: line=%+v label=%q", name, line, tx.labels[0])
		}
		if line.LineTotal != 1000+tc.lensPrice || receipt.Total != 1000+tc.lensPrice+80 || len(saver.saved) != tc.savedFiles {
			t.Fatalf("%s: total=%d line=%d files=%d", name, receipt.Total, line.LineTotal, len(saver.saved))
		}
		if tc.item.LensKind == LensKindCustom && (line.LensRequest != "-16 both eyes, thin lens" || line.LensQuoteID != 3 || tx.quotePhone != "01712345678") {
			t.Fatalf("%s: quote stored as %+v, phone checked %q", name, line, tx.quotePhone)
		}
		if tx.paymentMethod != "advance" || tx.paymentStatus != "advance_due" || receipt.PaymentMethod != "advance" {
			t.Fatalf("%s: lens order must ask for an advance, got %s/%s", name, tx.paymentMethod, tx.paymentStatus)
		}
	}
	// Two identical pairs on one line pay the frame and the lens twice and share one prescription.
	tx, saver, receipt, err := lensCheckout(t, CheckoutItem{ProductID: 1, Quantity: 2, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensWithPower, SPHRight: power(-100), SPHLeft: power(-100), Prescription: file})
	if err != nil || tx.lines[0].LineTotal != 2*(1000+2500) || receipt.Total != 2*(1000+2500)+80 || len(saver.saved) != 1 {
		t.Fatalf("two pairs: line=%+v total=%d files=%d err=%v", tx.lines, receipt.Total, len(saver.saved), err)
	}
	tx, _, _, err = lensCheckout(t, CheckoutItem{ProductID: 1, Quantity: 2})
	if err != nil || tx.paymentMethod != "cash_on_delivery" || tx.paymentStatus != "unpaid" || !tx.lines[0].LensPriceFinal {
		t.Fatalf("frame-only order should stay cash on delivery: %s %v", tx.paymentMethod, err)
	}
}

// TestCheckoutRejectsBadLensRequests stops lens lines that break the rules before stock or files change.
func TestCheckoutRejectsBadLensRequests(t *testing.T) {
	file := []byte("%PDF-1.7")
	for name, item := range map[string]CheckoutItem{
		"with power but no file":    {ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensWithPower},
		"no power with powers":      {ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensNoPower, SPHRight: power(-100)},
		"power off the 0.25 step":   {ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensWithPower, SPHRight: power(-110), Prescription: file},
		"power out of range":        {ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensWithPower, SPHRight: power(-2100), Prescription: file},
		"missing power choice":      {ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7},
		"unknown lens kind":         {ProductID: 1, Quantity: 1, LensKind: "free"},
		"file on a frame-only line": {ProductID: 1, Quantity: 1, Prescription: file},
		"custom with a package":     {ProductID: 1, Quantity: 1, LensKind: LensKindCustom, LensPackageID: 7, LensQuoteCode: "LQ23456789"},
		"custom without a code":     {ProductID: 1, Quantity: 1, LensKind: LensKindCustom, LensQuoteCode: "  "},
		"two pairs on one quote":    {ProductID: 1, Quantity: 2, LensKind: LensKindCustom, LensQuoteCode: "LQ23456789"},
		"quote with a file":         {ProductID: 1, Quantity: 1, LensKind: LensKindCustom, LensQuoteCode: "LQ23456789", Prescription: file},
		"code on a package line":    {ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensNoPower, LensQuoteCode: "LQ23456789"},
		"code on a frame line":      {ProductID: 1, Quantity: 1, LensQuoteCode: "LQ23456789"},
		"client-written lens label": {ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensNoPower, LensOption: "Free lens"},
	} {
		tx, saver, _, err := lensCheckout(t, item)
		if !errors.Is(err, ErrInvalidCheckout) || len(tx.reservedIDs) != 0 || tx.orderSaved || len(saver.saved) != 0 {
			t.Fatalf("%s: err=%v reserved=%v", name, err, tx.reservedIDs)
		}
	}
	// A type that needs a prescription cannot be bought as "no power".
	if tx, _, _, err := lensCheckout(t, CheckoutItem{ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 8, LensPower: LensNoPower}); !errors.Is(err, ErrInvalidCheckout) || tx.orderSaved {
		t.Fatalf("prescription-only type sold without power: %v", err)
	}
	// A disabled or unfitting type is refused even though the request is well formed.
	if tx, _, _, err := lensCheckout(t, CheckoutItem{ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 99, LensPower: LensNoPower}); !errors.Is(err, ErrLensUnavailable) || tx.orderSaved {
		t.Fatalf("unavailable lens type accepted: %v", err)
	}
}

// TestCheckoutRemovesFilesWhenOrderFails keeps no orphan prescriptions after a failed commit.
func TestCheckoutRemovesFilesWhenOrderFails(t *testing.T) {
	tx := &checkoutTxStub{
		products:    map[int]ReservedProduct{1: {Name: "Frame", Price: 1000}},
		stock:       map[int]int{1: 1},
		lenses:      map[int]LensChoice{7: {Name: "Blue-cut", Price: 2500, MaxPower: 600}},
		failInvoice: true,
	}
	saver := &prescriptionSaverStub{}
	service := CheckoutService{Store: &checkoutStoreStub{tx: tx}, EmailProofSecret: testEmailProofSecret, OrderTokenSecret: testOrderTokenSecret, Prescriptions: saver}
	_, err := service.Place(context.Background(), verifiedCheckoutRequest(t, CheckoutRequest{
		IdempotencyKey: "checkout-lens-cleanup-0001", CustomerName: "QA", CustomerPhone: "01712345678", ShippingAddress: "Local", City: "Dhaka",
		Items: []CheckoutItem{{ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensWithPower, SPHRight: power(-100), SPHLeft: power(-100), Prescription: []byte("%PDF-1.7")}},
	}))
	if err == nil || len(saver.saved) != 1 || len(saver.removed) != 1 || saver.removed[0] != saver.saved[0] {
		t.Fatalf("failed order kept its file: err=%v saved=%v removed=%v", err, saver.saved, saver.removed)
	}
}

// TestFrameOnlyRetryFingerprintIsUnchanged keeps old frame-only retries matching after lens fields were added.
func TestFrameOnlyRetryFingerprintIsUnchanged(t *testing.T) {
	request := CheckoutRequest{CustomerName: "QA", Items: []CheckoutItem{{ProductID: 1, Quantity: 1, LensOption: "Frame only"}}}
	hash, err := checkoutRequestHash(request)
	if err != nil {
		t.Fatal(err)
	}
	// The item shape used before lens fields existed.
	type oldItem struct {
		ProductID  int
		Quantity   int
		LensOption string
	}
	old, err := json.Marshal(struct {
		CustomerName, CustomerPhone, CustomerEmail, ShippingAddress, City, DeliveryNote, PrescriptionFileURL string
		EmailVerified                                                                                        bool
		Items                                                                                                []oldItem
	}{CustomerName: "QA", Items: []oldItem{{1, 1, "Frame only"}}})
	if err != nil {
		t.Fatal(err)
	}
	if hash != textHash(string(old)) {
		t.Fatal("frame-only retry fingerprint changed; accepted retries would conflict")
	}
}

// paymentOptionsStub reports bKash as on or off for checkout tests.
type paymentOptionsStub struct{ on bool }

// Enabled returns the stub's switch for every method.
func (p paymentOptionsStub) Enabled(context.Context, string) (bool, error) { return p.on, nil }

// TestCheckoutPaymentChoice saves each order's payment terms from the customer's choice and the fixed rule:
// frame orders choose cash on delivery (delivery fee first while bKash is on) or full bKash; any lens means the full total first.
func TestCheckoutPaymentChoice(t *testing.T) {
	frame := CheckoutItem{ProductID: 1, Quantity: 1}
	lensLine := CheckoutItem{ProductID: 1, Quantity: 1, LensKind: LensKindPackage, LensPackageID: 7, LensPower: LensNoPower}
	owner, off := paymentOptionsStub{on: true}, paymentOptionsStub{}
	// Frame order total 1000 + 80 delivery = 1080; lens order 1000 + 2500 + 80 = 3580.
	for name, tc := range map[string]struct {
		item          CheckoutItem
		choice        string
		options       paymentOptionsStub
		method, state string
		required      int
		err           error
	}{
		"frame, no choice: delivery fee first":  {frame, "", owner, "cash_on_delivery", "advance_due", 80, nil},
		"frame, cash: delivery fee first":       {frame, PayCashOnDelivery, owner, "cash_on_delivery", "advance_due", 80, nil},
		"frame, cash, bKash off: nothing first": {frame, PayCashOnDelivery, off, "cash_on_delivery", "unpaid", 0, nil},
		"frame, bKash: full total":              {frame, PayBkash, owner, "advance", "advance_due", 1080, nil},
		"frame, bKash off":                      {frame, PayBkash, off, "", "", 0, ErrPaymentUnavailable},
		"frame, unknown method":                 {frame, "card", owner, "", "", 0, ErrInvalidCheckout},
		"lens, cash refused":                    {lensLine, PayCashOnDelivery, owner, "", "", 0, ErrInvalidCheckout},
		"lens, bKash off still full":            {lensLine, PayBkash, off, "advance", "advance_due", 3580, nil},
		"lens, no choice: full total":           {lensLine, "", owner, "advance", "advance_due", 3580, nil},
		"mixed cart follows lens rule":          {frame, "", owner, "advance", "advance_due", 4580, nil},
	} {
		tx := &checkoutTxStub{
			products: map[int]ReservedProduct{1: {Name: "Frame", Price: 1000}},
			stock:    map[int]int{1: 5},
			lenses:   map[int]LensChoice{7: {Name: "Blue-cut", Price: 2500, MaxPower: 600}},
		}
		items := []CheckoutItem{tc.item}
		if strings.HasPrefix(name, "mixed") {
			items = append(items, lensLine)
		}
		store := &checkoutStoreStub{tx: tx}
		service := CheckoutService{Store: store, EmailProofSecret: testEmailProofSecret, OrderTokenSecret: testOrderTokenSecret, PaymentOptions: tc.options}
		_, err := service.Place(context.Background(), verifiedCheckoutRequest(t, CheckoutRequest{
			IdempotencyKey: "checkout-pay-choice-01", CustomerName: "QA", CustomerPhone: "01712345678", ShippingAddress: "Local", City: "Dhaka",
			PaymentMethod: tc.choice, Items: items,
		}))
		if !errors.Is(err, tc.err) || tx.paymentMethod != tc.method || tx.paymentStatus != tc.state || tx.terms.AdvanceRequired != tc.required {
			t.Fatalf("%s: got %+v err=%v", name, tx.terms, err)
		}
		if tc.err != nil && (store.committed || len(tx.reservedIDs) != 0) {
			t.Fatalf("%s: refused choice still changed stock", name)
		}
	}
}

// TestAdvanceAmount checks the one formula for the amount due before confirmation.
func TestAdvanceAmount(t *testing.T) {
	for name, tc := range map[string]struct {
		mode               string
		value, total, want int
	}{
		"none":                  {AdvanceNone, 0, 1080, 0},
		"delivery fee":          {AdvanceDeliveryFee, 0, 1080, 80},
		"percent rounds up":     {AdvancePercent, 30, 3581, 1075},
		"fixed":                 {AdvanceFixed, 1000, 3580, 1000},
		"fixed capped at total": {AdvanceFixed, 5000, 3580, 3580},
		"full":                  {AdvanceFull, 0, 3580, 3580},
		"unknown mode":          {"later", 0, 3580, 0},
	} {
		if got := AdvanceAmount(tc.mode, tc.value, tc.total, 80); got != tc.want {
			t.Fatalf("%s: %d, want %d", name, got, tc.want)
		}
	}
}

// TestCheckoutHashKeepsPaymentChoice treats a changed payment choice as different order data on retry.
func TestCheckoutHashKeepsPaymentChoice(t *testing.T) {
	base := CheckoutRequest{CustomerName: "QA", Items: []CheckoutItem{{ProductID: 1, Quantity: 1}}}
	withBkash := base
	withBkash.PaymentMethod = PayBkash
	a, _ := checkoutRequestHash(base)
	b, _ := checkoutRequestHash(withBkash)
	if a == b {
		t.Fatal("payment choice is missing from the retry fingerprint")
	}
}

// TestCheckoutLensQuoteRules refuses a quote the store rejects or a code used twice, and keeps quoted lens prices
// out of the coupon's base, because a quote is already a special price.
func TestCheckoutLensQuoteRules(t *testing.T) {
	quote := CheckoutItem{ProductID: 1, Quantity: 1, LensKind: LensKindCustom, LensQuoteCode: "LQ23456789"}
	for _, quoteErr := range []error{lensquotes.ErrUsed, lensquotes.ErrWrongPhone, lensquotes.ErrExpired, lensquotes.ErrWrongFrame} {
		tx := &checkoutTxStub{products: map[int]ReservedProduct{1: {Name: "Frame", Price: 1000}}, stock: map[int]int{1: 5}, quoteErr: quoteErr}
		service := CheckoutService{Store: &checkoutStoreStub{tx: tx}, EmailProofSecret: testEmailProofSecret, OrderTokenSecret: testOrderTokenSecret}
		_, err := service.Place(context.Background(), verifiedCheckoutRequest(t, CheckoutRequest{
			IdempotencyKey: "checkout-quote-test-0001", CustomerName: "QA", CustomerPhone: "01712345678", ShippingAddress: "Local", City: "Dhaka",
			Items: []CheckoutItem{quote},
		}))
		if !errors.Is(err, quoteErr) || tx.orderSaved {
			t.Fatalf("quote error %v: got %v, saved=%v", quoteErr, err, tx.orderSaved)
		}
	}

	tx := &checkoutTxStub{products: map[int]ReservedProduct{1: {Name: "Frame", Price: 1000}, 2: {Name: "Other", Price: 1500}}, stock: map[int]int{1: 5, 2: 5},
		quotes: map[string]QuotedLens{"LQ23456789": {ID: 3, Description: "thin -16", Price: 4200}}}
	service := CheckoutService{Store: &checkoutStoreStub{tx: tx}, EmailProofSecret: testEmailProofSecret, OrderTokenSecret: testOrderTokenSecret}
	request := func(key string, items ...CheckoutItem) CheckoutRequest {
		return verifiedCheckoutRequest(t, CheckoutRequest{IdempotencyKey: key, CustomerName: "QA", CustomerPhone: "01712345678", ShippingAddress: "Local", City: "Dhaka", Items: items})
	}
	second := quote
	second.ProductID, second.LensQuoteCode = 2, "lq-2345-6789"
	if _, err := service.Place(context.Background(), request("checkout-quote-test-0002", quote, second)); !errors.Is(err, ErrInvalidCheckout) || len(tx.reservedIDs) != 0 {
		t.Fatalf("one code on two lines: %v", err)
	}

	tx.coupon = AppliedCoupon{ID: 9, Code: "EID10", Discount: 100}
	discount := 100
	withCoupon := request("checkout-quote-test-0003", quote, CheckoutItem{ProductID: 2, Quantity: 1})
	withCoupon.CouponCode, withCoupon.ExpectedDiscount = "EID10", &discount
	receipt, err := service.Place(context.Background(), withCoupon)
	if err != nil {
		t.Fatal(err)
	}
	// Frames 1000 + 1500 count for the coupon; the 4200 quoted lens does not.
	if tx.couponSubtotal != 2500 || receipt.Subtotal != 6700 || receipt.Total != 6700-100+80 {
		t.Fatalf("coupon base=%d subtotal=%d total=%d", tx.couponSubtotal, receipt.Subtotal, receipt.Total)
	}
}
