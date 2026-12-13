package orders

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/mail"
	"sort"
	"strings"
	"time"

	"bongkey/backend/internal/coupons"
	"bongkey/backend/internal/delivery"
	"bongkey/backend/internal/lensquotes"
	"bongkey/backend/internal/security"
)

const maxOrderAmount = 1<<31 - 1

// frameOnlyLens labels lines without lenses.
const frameOnlyLens = "Frame only"

// Lens kinds and power choices accepted on an order line.
const (
	LensKindPackage = "package"
	// LensKindCustom is a customized lens priced by a staff lens quote code.
	LensKindCustom = "custom"
	LensNoPower    = "no_power"
	LensWithPower  = "with_power"
)

// maxPrescriptionLines bounds how many files one checkout may upload.
const maxPrescriptionLines = 5

var (
	// ErrInvalidCheckout means the submitted order cannot be accepted as written.
	ErrInvalidCheckout = errors.New("invalid checkout")
	// ErrUnavailable hides whether a product is missing, inactive, or out of stock.
	ErrUnavailable = errors.New("product unavailable")
	// ErrIdempotencyConflict means one retry key was reused for different order data.
	ErrIdempotencyConflict = errors.New("idempotency key reused with different checkout")
	// ErrDeliveryUnavailable means the configured delivery charge could not be read safely.
	ErrDeliveryUnavailable = errors.New("delivery fee unavailable")
	// ErrDeliveryFeeChanged requires customer consent to a changed delivery charge.
	ErrDeliveryFeeChanged = errors.New("delivery fee changed")
	// ErrLensUnavailable means the lens type is disabled or does not fit the chosen frame.
	ErrLensUnavailable = errors.New("lens type unavailable for this frame")
	// ErrPaymentUnavailable means the customer chose an online payment the owner has turned off.
	ErrPaymentUnavailable = errors.New("payment method unavailable")
	// ErrInvalidPhone means the delivery phone is not a Bangladesh mobile number.
	ErrInvalidPhone = errors.New("invalid delivery phone")
	// ErrInvalidEmail means a given email is not one plain address.
	ErrInvalidEmail = errors.New("invalid email")
	// ErrCheckoutLimited means one phone or client placed too many orders in a short time.
	ErrCheckoutLimited = errors.New("too many orders")
	// ErrCouponChanged requires customer consent when the coupon's discount differs from the one shown.
	ErrCouponChanged = errors.New("coupon discount changed")
)

// Checkout floods are limited per phone and per client in the shared 15-minute window.
const (
	checkoutsPerPhone  = 5
	checkoutsPerClient = 10
)

// Checkout payment choices. An empty choice keeps the old default: cash on delivery, or an advance for lenses.
const (
	PayCashOnDelivery = "cash_on_delivery"
	PayBkash          = "bkash"
)

// PaymentOptions tells checkout whether an online payment method is turned on.
type PaymentOptions interface {
	Enabled(ctx context.Context, code string) (bool, error)
}

// CheckoutItem is one requested product and lens choice.
// Empty lens fields are left out of the retry fingerprint, so frame-only retries still match orders placed before lenses existed.
type CheckoutItem struct {
	ProductID     int
	Quantity      int
	LensOption    string
	LensKind      string `json:",omitempty"`
	LensPackageID int    `json:",omitempty"`
	LensPower     string `json:",omitempty"`
	// SPH values are hundredths of a diopter (-150 = -1.50); nil means the customer is not sure.
	SPHRight *int `json:",omitempty"`
	SPHLeft  *int `json:",omitempty"`
	// LensQuoteCode is the staff lens quote for a custom lens; required for custom, empty otherwise.
	LensQuoteCode string `json:",omitempty"`
	// Prescription is the uploaded file; it is stored privately and never fingerprinted.
	Prescription []byte `json:"-"`
}

// LensChoice is the server's current price and rules for one lens type on one frame.
type LensChoice struct {
	Name                 string
	Price                int
	MaxPower             int
	PrescriptionRequired bool
}

// OrderLine is the priced snapshot of one accepted item.
type OrderLine struct {
	LensName       string
	LensRequest    string
	LensPrice      int
	LensPriceFinal bool
	// LensQuoteID is the lens quote a custom line was priced from; 0 for every other line.
	LensQuoteID        int64
	PrescriptionFile   string
	PrescriptionStatus string
	LineTotal          int
}

// PrescriptionSaver stores uploaded prescriptions privately; Remove undoes a save whose order did not commit.
type PrescriptionSaver interface {
	Save([]byte) (string, error)
	Remove(string)
}

// CheckoutRequest contains the customer details and items needed to place a COD order.
type CheckoutRequest struct {
	IdempotencyKey string
	CustomerName   string
	CustomerPhone  string
	CustomerEmail  string
	// EmailProof is optional since checkout stopped asking for an email code; a valid proof still marks the email verified.
	EmailProof    string
	EmailVerified bool
	// CustomerID links the order to a signed-in customer's "My orders"; 0 is a guest. It comes only from a verified session, never from the request body.
	CustomerID int64
	// ClientIP rate-limits checkouts per client; FastSubmit records a form sent faster than a person types.
	ClientIP            string
	FastSubmit          bool
	ShippingAddress     string
	City                string
	DeliveryNote        string
	ExpectedDeliveryFee *int
	// CouponCode is optional; ExpectedDiscount is the discount the customer saw and is required with a code.
	// Like the expected fee it is only a consent check: the server always calculates the discount itself.
	CouponCode       string
	ExpectedDiscount *int
	// PaymentMethod is the customer's choice: "", PayCashOnDelivery or PayBkash.
	PaymentMethod string
	Items         []CheckoutItem
	// Source is where staff took the order; empty is the website. StaffDiscount is a special price staff agreed, in
	// taka, with its reason. Only the admin route sets these, never the public checkout.
	Source         string
	StaffDiscount  int
	DiscountReason string
}

// CheckoutReceipt contains the accepted order totals and one-time guest token.
type CheckoutReceipt struct {
	ID               int
	OrderNumber      string
	InvoiceNumber    string
	Subtotal         int
	Discount         int
	DeliveryFee      int
	Total            int
	GuestAccessToken string
	PaymentMethod    string
}

// AppliedCoupon is the coupon an order was accepted with; an order without a coupon has the zero value.
type AppliedCoupon struct {
	ID       int
	Code     string
	Discount int
}

// QuotedLens is the agreed lens and price a lens quote code stands for.
type QuotedLens struct {
	ID          int64
	Description string
	Price       int
}

// ReservedProduct contains the server-authoritative name and price of a reserved product.
type ReservedProduct struct {
	Name  string
	Price int
	SKU   string
}

// CheckoutTx persists all pieces of an order inside one transaction.
type CheckoutTx interface {
	FindIdempotentOrder(context.Context, string) (CheckoutReceipt, string, bool, error)
	DeliveryFee(context.Context, string) (int, error)
	// PhoneHistory reads earlier orders with the same phone for the red flags.
	PhoneHistory(ctx context.Context, phone, name string, dayStart time.Time) (PhoneHistory, error)
	// FlagOrder saves the red flags staff see in the order list.
	FlagOrder(ctx context.Context, orderID int, flags []string) error
	ReserveProduct(context.Context, int, int) (ReservedProduct, error)
	LensForProduct(ctx context.Context, packageID, productID int) (LensChoice, error)
	// Coupon locks the coupon row for the rest of the transaction and returns this order's discount.
	Coupon(ctx context.Context, code, phone string, subtotal int) (AppliedCoupon, error)
	InsertOrder(ctx context.Context, request CheckoutRequest, subtotal, deliveryFee, total int, tokenHash, keyHash, requestHash string, terms PaymentTerms, coupon AppliedCoupon) (int, string, error)
	// LensQuote locks the quote row for the rest of the transaction and checks it for this phone and frame.
	LensQuote(ctx context.Context, code, phone string, productID int) (QuotedLens, error)
	InsertItem(context.Context, int, CheckoutItem, ReservedProduct, OrderLine) error
	InsertInvoice(ctx context.Context, orderID int, request CheckoutRequest, subtotal, discount, deliveryFee, total int) (string, error)
}

// CheckoutStore supplies one atomic database transaction for a checkout.
type CheckoutStore interface {
	InTransaction(context.Context, func(CheckoutTx) error) error
}

// CheckoutService enforces input, retry, stock, and total rules.
type CheckoutService struct {
	Store            CheckoutStore
	EmailProofSecret string
	OrderTokenSecret string
	Prescriptions    PrescriptionSaver
	// PaymentOptions may be nil; then no online payment can be chosen for a frame-only order.
	PaymentOptions PaymentOptions
	// Notifier may be nil; it queues the order-placed email after the order commits.
	Notifier Notifier
	// Limiter may be nil (tests); it counts checkouts per phone and per client.
	Limiter AttemptCounter
}

// Place reserves products in a stable order and commits the order and invoice together.
func (s CheckoutService) Place(ctx context.Context, request CheckoutRequest) (CheckoutReceipt, error) {
	if !ValidIdempotencyKey(request.IdempotencyKey) || request.CustomerName == "" || request.CustomerPhone == "" || request.ShippingAddress == "" || request.City == "" || len(request.Items) == 0 {
		return CheckoutReceipt{}, ErrInvalidCheckout
	}
	request.CustomerEmail = strings.ToLower(strings.TrimSpace(request.CustomerEmail))
	request.CustomerPhone = NormalizeMobile(request.CustomerPhone)
	if !ValidMobile(request.CustomerPhone) {
		return CheckoutReceipt{}, ErrInvalidPhone
	}
	// The owner confirms every order by phone, so checkout no longer needs an email code (PRD 13.2). An old client
	// that still sends a proof keeps the email marked verified, which also keeps its retries' fingerprint unchanged.
	verifiedEmail, proofErr := security.VerifyEmailProof(s.EmailProofSecret, request.EmailProof)
	request.EmailVerified = request.EmailProof != "" && proofErr == nil && verifiedEmail == request.CustomerEmail
	if err := checkStaffOrder(&request); err != nil {
		return CheckoutReceipt{}, err
	}
	if err := s.limit(ctx, request); err != nil {
		return CheckoutReceipt{}, err
	}
	quantities := make(map[int]int, len(request.Items))
	quoteCodes := make(map[string]bool)
	hasLens, prescriptions := false, 0
	for i, item := range request.Items {
		request.Items[i].LensQuoteCode = lensquotes.NormalizeCode(item.LensQuoteCode)
		item = request.Items[i]
		// One quote is one lens: the same code twice would pass the "unused" check twice inside one transaction.
		if item.ProductID <= 0 || item.Quantity <= 0 || item.Quantity > maxOrderAmount-quantities[item.ProductID] || !validLensRequest(item) || quoteCodes[item.LensQuoteCode] {
			return CheckoutReceipt{}, ErrInvalidCheckout
		}
		if item.LensQuoteCode != "" {
			quoteCodes[item.LensQuoteCode] = true
		}
		quantities[item.ProductID] += item.Quantity
		hasLens = hasLens || item.LensKind != ""
		if item.Prescription != nil {
			prescriptions++
		}
	}
	if prescriptions > maxPrescriptionLines {
		return CheckoutReceipt{}, ErrInvalidCheckout
	}
	request.CouponCode = coupons.NormalizeCode(request.CouponCode)
	if request.CouponCode != "" && (request.ExpectedDiscount == nil || *request.ExpectedDiscount < 0) {
		return CheckoutReceipt{}, ErrInvalidCheckout
	}
	terms, err := s.paymentFor(ctx, request.PaymentMethod, hasLens)
	if err != nil {
		return CheckoutReceipt{}, err
	}
	productIDs := make([]int, 0, len(quantities))
	for id := range quantities {
		productIDs = append(productIDs, id)
	}
	sort.Ints(productIDs)

	requestHash, err := checkoutRequestHash(request)
	if err != nil {
		return CheckoutReceipt{}, err
	}
	idempotencyKeyHash := textHash(request.IdempotencyKey)
	guestToken, tokenHash, err := security.IdempotentOrderToken(s.OrderTokenSecret, request.IdempotencyKey)
	if err != nil {
		return CheckoutReceipt{}, err
	}
	var receipt CheckoutReceipt
	var savedFiles []string
	err = s.Store.InTransaction(ctx, func(tx CheckoutTx) error {
		existing, storedRequestHash, found, err := tx.FindIdempotentOrder(ctx, idempotencyKeyHash)
		if err != nil {
			return err
		}
		if found {
			if subtle.ConstantTimeCompare([]byte(storedRequestHash), []byte(requestHash)) != 1 {
				return ErrIdempotencyConflict
			}
			receipt = existing
			return nil
		}
		for _, item := range request.Items {
			if item.LensKind == "" && item.LensOption != "" && item.LensOption != frameOnlyLens {
				return ErrInvalidCheckout
			}
		}
		if request.ExpectedDeliveryFee == nil || *request.ExpectedDeliveryFee < 0 {
			return ErrInvalidCheckout
		}
		// The email is optional because the phone is the customer's identity (staff confirm every order by
		// phone); a given email must still be one plain address. Checked after the retry lookup, as before.
		if request.CustomerEmail != "" && !plainEmail(request.CustomerEmail) {
			return ErrInvalidEmail
		}
		deliveryFee, err := tx.DeliveryFee(ctx, request.City)
		if errors.Is(err, delivery.ErrInvalidDistrict) {
			return ErrInvalidCheckout
		}
		if err != nil || deliveryFee < 0 || deliveryFee > maxOrderAmount {
			return ErrDeliveryUnavailable
		}
		if deliveryFee != *request.ExpectedDeliveryFee {
			return ErrDeliveryFeeChanged
		}

		products := make(map[int]ReservedProduct, len(productIDs))
		for _, id := range productIDs {
			product, err := tx.ReserveProduct(ctx, id, quantities[id])
			if err != nil {
				return err
			}
			if product.Price <= 0 {
				return ErrUnavailable
			}
			products[id] = product
		}

		lines := make([]OrderLine, len(request.Items))
		// quoted sums lens prices from quotes: a quote is already a special price, so coupons count everything else.
		subtotal, quoted := 0, 0
		for i, item := range request.Items {
			// A frame-only line has no lens price to confirm, so it starts final; lens branches below decide their own.
			line := OrderLine{LensPriceFinal: true}
			if item.LensKind == LensKindPackage {
				choice, err := tx.LensForProduct(ctx, item.LensPackageID, item.ProductID)
				if err != nil {
					return err
				}
				if choice.PrescriptionRequired && item.LensPower != LensWithPower {
					return ErrInvalidCheckout
				}
				line = priceLensLine(item, choice)
			} else if item.LensKind == LensKindCustom {
				// Staff agreed the lens and price with the customer and saw the prescription in that chat, so the line is
				// final and its prescription starts accepted; staff can still attach the file on the order page.
				quote, err := tx.LensQuote(ctx, item.LensQuoteCode, request.CustomerPhone, item.ProductID)
				if err != nil {
					return err
				}
				line = OrderLine{LensName: "Custom lens", LensRequest: quote.Description, LensPrice: quote.Price, LensPriceFinal: true,
					LensQuoteID: quote.ID, PrescriptionStatus: "accepted"}
				quoted += quote.Price * item.Quantity
			}
			lineTotal := (int64(products[item.ProductID].Price) + int64(line.LensPrice)) * int64(item.Quantity)
			if lineTotal > int64(maxOrderAmount)-int64(deliveryFee)-int64(subtotal) {
				return ErrInvalidCheckout
			}
			line.LineTotal = int(lineTotal)
			lines[i] = line
			subtotal += int(lineTotal)
		}
		// The coupon is checked after stock is reserved because its discount depends on the server's subtotal.
		var coupon AppliedCoupon
		if request.CouponCode != "" {
			if coupon, err = tx.Coupon(ctx, request.CouponCode, request.CustomerPhone, subtotal-quoted); err != nil {
				return err
			}
			if coupon.Discount != *request.ExpectedDiscount {
				return ErrCouponChanged
			}
		}
		if request.StaffDiscount > 0 {
			// The limit needs the server's own prices, so it is checked here. A discount without a coupon ID is staff's.
			if request.StaffDiscount > staffDiscountLimit(subtotal) {
				return ErrStaffDiscount
			}
			coupon.Discount = request.StaffDiscount
		}
		total := subtotal - coupon.Discount + deliveryFee
		terms := terms.withAmount(total, deliveryFee)
		// Read the phone's history before inserting, so this order does not count itself.
		history, err := tx.PhoneHistory(ctx, request.CustomerPhone, request.CustomerName, startOfDhakaDay(time.Now()))
		if err != nil {
			return err
		}
		orderID, orderNumber, err := tx.InsertOrder(ctx, request, subtotal, deliveryFee, total, tokenHash, idempotencyKeyHash, requestHash, terms, coupon)
		if err != nil {
			return err
		}
		if flags := riskFlags(request, total, terms.Method, history); len(flags) > 0 {
			if err := tx.FlagOrder(ctx, orderID, flags); err != nil {
				return err
			}
		}
		for i, item := range request.Items {
			item.LensOption = lensLabel(item, lines[i])
			// Files are written only after every price and stock rule passed; a later failure removes them below.
			if item.Prescription != nil {
				if s.Prescriptions == nil {
					return ErrInvalidCheckout
				}
				name, err := s.Prescriptions.Save(item.Prescription)
				if err != nil {
					return err
				}
				savedFiles = append(savedFiles, name)
				lines[i].PrescriptionFile = name
			}
			if err := tx.InsertItem(ctx, orderID, item, products[item.ProductID], lines[i]); err != nil {
				return err
			}
		}
		invoiceNumber, err := tx.InsertInvoice(ctx, orderID, request, subtotal, coupon.Discount, deliveryFee, total)
		if err != nil {
			return err
		}
		receipt = CheckoutReceipt{ID: orderID, OrderNumber: orderNumber, InvoiceNumber: invoiceNumber, Subtotal: subtotal, Discount: coupon.Discount, DeliveryFee: deliveryFee, Total: total, PaymentMethod: terms.Method}
		return nil
	})
	if err != nil {
		for _, name := range savedFiles {
			s.Prescriptions.Remove(name)
		}
		return CheckoutReceipt{}, err
	}
	receipt.GuestAccessToken = guestToken
	if s.Notifier != nil {
		s.Notifier.OrderPlaced(ctx, receipt.ID)
	}
	return receipt, nil
}

// validLensRequest checks the shape of one line's lens choice before any database work.
// A lens line may hold several identical pairs; they share the line's one prescription.
func validLensRequest(item CheckoutItem) bool {
	switch item.LensKind {
	case "":
		// The frame-only label is checked after the retry lookup, so accepted legacy retries keep their receipt.
		return item.LensPackageID == 0 && item.LensPower == "" && item.SPHRight == nil && item.SPHLeft == nil && item.Prescription == nil && item.LensQuoteCode == ""
	case LensKindPackage:
		if item.LensPackageID <= 0 || item.LensOption != "" || item.LensQuoteCode != "" {
			return false
		}
		if item.LensPower == LensNoPower {
			return item.SPHRight == nil && item.SPHLeft == nil && item.Prescription == nil
		}
		return item.LensPower == LensWithPower && item.Prescription != nil && validSPH(item.SPHRight) && validSPH(item.SPHLeft)
	case LensKindCustom:
		// One quote is one pair; staff already have the prescription from the chat, so no file is sent.
		return item.LensQuoteCode != "" && item.Quantity == 1 && item.LensPackageID == 0 && item.LensPower == "" && item.LensOption == "" &&
			item.SPHRight == nil && item.SPHLeft == nil && item.Prescription == nil
	default:
		return false
	}
}

// validSPH accepts "not sure" or a power from -20.00 to +12.00 in 0.25 steps.
func validSPH(sph *int) bool {
	return sph == nil || (*sph >= -2000 && *sph <= 1200 && *sph%25 == 0)
}

// priceLensLine applies the fixed price; it is final only when the stated powers are known and within the type's limit.
// Otherwise the owner confirms the price after checking the prescription, before taking the advance.
func priceLensLine(item CheckoutItem, choice LensChoice) OrderLine {
	line := OrderLine{LensName: choice.Name, LensPrice: choice.Price, LensPriceFinal: true}
	if item.LensPower == LensWithPower {
		line.PrescriptionStatus = "pending"
		line.LensPriceFinal = withinPower(item.SPHRight, choice.MaxPower) && withinPower(item.SPHLeft, choice.MaxPower)
	}
	return line
}

// withinPower is false for "not sure", because an unknown power cannot be priced safely.
func withinPower(sph *int, maxPower int) bool {
	return sph != nil && *sph <= maxPower && *sph >= -maxPower
}

// lensLabel is the human-readable lens text saved on the line and shown on the invoice.
func lensLabel(item CheckoutItem, line OrderLine) string {
	switch item.LensKind {
	case LensKindPackage:
		if item.LensPower == LensWithPower {
			return line.LensName + " · with power"
		}
		return line.LensName + " · no power"
	case LensKindCustom:
		return "Custom lens · quote " + item.LensQuoteCode
	default:
		return frameOnlyLens
	}
}

// ValidIdempotencyKey accepts opaque browser-generated retry keys with bounded safe characters.
func ValidIdempotencyKey(key string) bool {
	if len(key) < 16 || len(key) > 128 {
		return false
	}
	for _, char := range key {
		if (char < 'a' || char > 'z') && (char < 'A' || char > 'Z') && (char < '0' || char > '9') && char != '-' && char != '_' && char != '.' && char != ':' {
			return false
		}
	}
	return true
}

// plainEmail accepts one mailbox such as buyer@example.com, without a display name.
func plainEmail(value string) bool {
	parsed, err := mail.ParseAddress(value)
	return err == nil && parsed.Address == value && len(value) <= 254
}

// limit counts this checkout against the phone's and the client's 15-minute budgets. The keys are HMACs, so the
// limiter table never stores a phone number or IP address. Signed-in staff type many orders from one place, so their
// orders are not counted.
func (s CheckoutService) limit(ctx context.Context, request CheckoutRequest) error {
	if s.Limiter == nil || request.Source != "" {
		return nil
	}
	phoneCount, err := s.Limiter.Count(ctx, security.EmailKey(s.EmailProofSecret, "checkout-phone", request.CustomerPhone))
	if err != nil {
		return err
	}
	clientCount := 0
	if request.ClientIP != "" {
		if clientCount, err = s.Limiter.Count(ctx, security.EmailKey(s.EmailProofSecret, "checkout-ip", request.ClientIP)); err != nil {
			return err
		}
	}
	if phoneCount > checkoutsPerPhone || clientCount > checkoutsPerClient {
		return ErrCheckoutLimited
	}
	return nil
}

// startOfDhakaDay is midnight Bangladesh time for the red flags' "orders today"; the country has no daylight saving.
func startOfDhakaDay(now time.Time) time.Time {
	local := now.In(time.FixedZone("Asia/Dhaka", 6*60*60))
	return time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, local.Location())
}

// checkoutRequestHash excludes proof, expected fee and expected discount so accepted retries retain the original receipt after either changes.
func checkoutRequestHash(request CheckoutRequest) (string, error) {
	// PrescriptionFileURL stays empty in the fingerprint so retries of orders accepted before it was removed still match.
	payload := struct {
		CustomerName, CustomerPhone, CustomerEmail, ShippingAddress, City, DeliveryNote, PrescriptionFileURL string
		EmailVerified                                                                                        bool
		Items                                                                                                []CheckoutItem
		// PaymentMethod is left out when empty so retries of orders placed before the choice existed still match.
		PaymentMethod string `json:",omitempty"`
		// CouponCode is left out when empty so orders placed before coupons existed keep their fingerprint.
		CouponCode string `json:",omitempty"`
		// The staff fields are empty on every website order, so those keep their fingerprint too.
		Source         string `json:",omitempty"`
		StaffDiscount  int    `json:",omitempty"`
		DiscountReason string `json:",omitempty"`
	}{
		CustomerName: request.CustomerName, CustomerPhone: request.CustomerPhone, CustomerEmail: request.CustomerEmail,
		ShippingAddress: request.ShippingAddress, City: request.City, DeliveryNote: request.DeliveryNote,
		// The field once meant "email given" (every order needed a code); keeping that meaning keeps old fingerprints
		// valid, and a retry with an expired proof still matches its accepted order.
		EmailVerified: request.CustomerEmail != "", Items: request.Items, PaymentMethod: request.PaymentMethod,
		CouponCode: request.CouponCode, Source: request.Source, StaffDiscount: request.StaffDiscount, DiscountReason: request.DiscountReason,
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	return textHash(string(encoded)), nil
}

// textHash returns a stable non-reversible database key for checkout coordination.
func textHash(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}
