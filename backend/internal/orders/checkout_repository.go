package orders

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"bongkey/backend/internal/coupons"
	"bongkey/backend/internal/delivery"
	"bongkey/backend/internal/lensquotes"

	"github.com/lib/pq"
)

// PostgresCheckoutStore persists a complete checkout in PostgreSQL.
type PostgresCheckoutStore struct {
	DB *sql.DB
}

type postgresCheckoutTx struct {
	Tx *sql.Tx
}

// InTransaction commits only after every reservation, order item, and invoice succeeds.
func (s PostgresCheckoutStore) InTransaction(ctx context.Context, work func(CheckoutTx) error) (resultErr error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() {
		if err := tx.Rollback(); err != nil && !errors.Is(err, sql.ErrTxDone) {
			resultErr = fmt.Errorf("rollback checkout: %w", err)
		}
	}()
	// Labels this transaction's stock reservations for the stock_history trigger (021_stock_history.sql).
	if _, err := tx.ExecContext(ctx, `SELECT set_config('bongkey.stock_reason', 'order_placed', true)`); err != nil {
		return err
	}
	if err := work(postgresCheckoutTx{Tx: tx}); err != nil {
		return err
	}
	return tx.Commit()
}

// FindIdempotentOrder serializes one retry key across server instances and returns its committed receipt.
func (p postgresCheckoutTx) FindIdempotentOrder(ctx context.Context, keyHash string) (CheckoutReceipt, string, bool, error) {
	if _, err := p.Tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, keyHash); err != nil {
		return CheckoutReceipt{}, "", false, err
	}
	var receipt CheckoutReceipt
	var requestHash string
	err := p.Tx.QueryRowContext(ctx, `
		SELECT o.id, o.order_number, i.invoice_number, o.subtotal, o.discount, o.delivery_fee, o.total, o.payment_method, o.idempotency_request_hash
		FROM orders o
		JOIN invoices i ON i.order_id = o.id
		WHERE o.idempotency_key_hash = $1
	`, keyHash).Scan(&receipt.ID, &receipt.OrderNumber, &receipt.InvoiceNumber, &receipt.Subtotal, &receipt.Discount, &receipt.DeliveryFee, &receipt.Total, &receipt.PaymentMethod, &requestHash)
	if errors.Is(err, sql.ErrNoRows) {
		return CheckoutReceipt{}, "", false, nil
	}
	if err != nil {
		return CheckoutReceipt{}, "", false, err
	}
	return receipt, requestHash, true, nil
}

// DeliveryFee reuses the checkout connection so a full pool cannot block its own transactions.
func (p postgresCheckoutTx) DeliveryFee(ctx context.Context, district string) (int, error) {
	service := delivery.Service{Store: delivery.PostgresRepository{DB: p.Tx}}
	return service.DeliveryFee(ctx, district)
}

// Coupon applies the coupon rules on the checkout connection; the coupon row stays locked until commit or rollback.
func (p postgresCheckoutTx) Coupon(ctx context.Context, code, phone string, subtotal int) (AppliedCoupon, error) {
	coupon, discount, err := coupons.ForCheckout(ctx, coupons.PostgresRepository{DB: p.Tx}, code, phone, subtotal, time.Now())
	if err != nil {
		return AppliedCoupon{}, err
	}
	return AppliedCoupon{ID: coupon.ID, Code: coupon.Code, Discount: discount}, nil
}

// LensQuote checks the quote on the checkout connection; its row stays locked until commit or rollback.
func (p postgresCheckoutTx) LensQuote(ctx context.Context, code, phone string, productID int) (QuotedLens, error) {
	quote, err := lensquotes.ForCheckout(ctx, lensquotes.PostgresRepository{DB: p.Tx}, code, phone, productID, time.Now())
	if err != nil {
		return QuotedLens{}, err
	}
	return QuotedLens{ID: quote.ID, Description: quote.Description, Price: quote.Price}, nil
}

// ReserveProduct atomically rejects an inactive or insufficiently stocked product.
func (p postgresCheckoutTx) ReserveProduct(ctx context.Context, id, quantity int) (ReservedProduct, error) {
	var product ReservedProduct
	err := p.Tx.QueryRowContext(ctx, `
		UPDATE products AS p
		SET stock_quantity = stock_quantity - $2, updated_at = NOW()
		WHERE p.id = $1 AND p.is_active = true AND p.stock_quantity >= $2
			AND (p.parent_product_id IS NULL OR EXISTS (SELECT 1 FROM products root WHERE root.id = p.parent_product_id AND root.is_active = true))
		RETURNING p.name, p.price, p.sku
	`, id, quantity).Scan(&product.Name, &product.Price, &product.SKU)
	if errors.Is(err, sql.ErrNoRows) {
		return ReservedProduct{}, ErrUnavailable
	}
	return product, err
}

// LensForProduct reads an enabled lens type only when it is linked to the frame's category.
func (p postgresCheckoutTx) LensForProduct(ctx context.Context, packageID, productID int) (LensChoice, error) {
	var choice LensChoice
	err := p.Tx.QueryRowContext(ctx, `
		SELECT l.name, l.price, l.max_power, l.prescription_required
		FROM lens_packages l
		JOIN lens_package_categories c ON c.package_id = l.id
		JOIN products p ON p.category_id = c.category_id
		WHERE l.id = $1 AND p.id = $2 AND l.active
	`, packageID, productID).Scan(&choice.Name, &choice.Price, &choice.MaxPower, &choice.PrescriptionRequired)
	if errors.Is(err, sql.ErrNoRows) {
		return LensChoice{}, ErrLensUnavailable
	}
	return choice, err
}

// InsertOrder allocates its final unique number before inserting the order row. The return limits come from the owner's
// policy at this moment; 15 and 7 are the shop's starting limits until the owner saves the policy.
func (p postgresCheckoutTx) InsertOrder(ctx context.Context, request CheckoutRequest, subtotal, deliveryFee, total int, tokenHash, idempotencyKeyHash, requestHash string, terms PaymentTerms, coupon AppliedCoupon) (int, string, error) {
	var id int
	if err := p.Tx.QueryRowContext(ctx, `SELECT nextval(pg_get_serial_sequence('orders', 'id'))`).Scan(&id); err != nil {
		return 0, "", err
	}
	number := fmt.Sprintf("ORD-%06d", id)
	_, err := p.Tx.ExecContext(ctx, `
		INSERT INTO orders (id, order_number, customer_name, customer_phone, customer_email, email_verified, shipping_address, city, delivery_note, subtotal, delivery_fee, total, guest_token_hash, idempotency_key_hash, idempotency_request_hash, payment_method, payment_status, advance_mode, advance_value, advance_required, customer_id, coupon_id, coupon_code, discount, source, discount_reason, exchange_days, problem_days)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, NULLIF($21::bigint, 0), NULLIF($22::int, 0), $23, $24, COALESCE(NULLIF($25, ''), 'website'), $26,
			COALESCE((SELECT (value->>'exchange_days')::int FROM shop_settings WHERE part = 'policy'), 15),
			COALESCE((SELECT (value->>'problem_days')::int FROM shop_settings WHERE part = 'policy'), 7))
	`, id, number, request.CustomerName, request.CustomerPhone, request.CustomerEmail, request.EmailVerified, request.ShippingAddress, request.City, request.DeliveryNote, subtotal, deliveryFee, total, tokenHash, idempotencyKeyHash, requestHash,
		terms.Method, terms.Status, terms.AdvanceMode, terms.AdvanceValue, terms.AdvanceRequired, request.CustomerID,
		coupon.ID, coupon.Code, coupon.Discount, request.Source, request.DiscountReason)
	if err != nil {
		return 0, "", err
	}
	// Stock was reserved before the order existed; link those history rows from this transaction to it now.
	_, err = p.Tx.ExecContext(ctx, `UPDATE stock_history SET order_id = $1 WHERE tx_id = txid_current() AND order_id IS NULL AND reason = 'order_placed'`, id)
	return id, number, err
}

// InsertItem snapshots the accepted product, lens choice, prices and quantity.
func (p postgresCheckoutTx) InsertItem(ctx context.Context, orderID int, item CheckoutItem, product ReservedProduct, line OrderLine) error {
	kind := item.LensKind
	if kind == "" {
		kind = "none"
	}
	var packageID *int
	if item.LensPackageID > 0 {
		packageID = &item.LensPackageID
	}
	_, err := p.Tx.ExecContext(ctx, `
		INSERT INTO order_items (order_id, product_id, product_name, sku, lens_option, quantity, unit_price, total_price,
			lens_kind, lens_package_id, lens_name, lens_power, sph_right, sph_left, lens_price, lens_price_final,
			prescription_file, prescription_status, lens_request, lens_quote_id)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, NULLIF($20::bigint, 0))
	`, orderID, item.ProductID, product.Name, product.SKU, item.LensOption, item.Quantity, product.Price, line.LineTotal,
		kind, packageID, line.LensName, item.LensPower, item.SPHRight, item.SPHLeft, line.LensPrice, line.LensPriceFinal,
		line.PrescriptionFile, line.PrescriptionStatus, line.LensRequest, line.LensQuoteID)
	return err
}

// InsertInvoice allocates a unique invoice number inside the checkout transaction.
func (p postgresCheckoutTx) InsertInvoice(ctx context.Context, orderID int, request CheckoutRequest, subtotal, discount, deliveryFee, total int) (string, error) {
	var id int
	if err := p.Tx.QueryRowContext(ctx, `SELECT nextval(pg_get_serial_sequence('invoices', 'id'))`).Scan(&id); err != nil {
		return "", err
	}
	number := fmt.Sprintf("INV-%06d", id)
	_, err := p.Tx.ExecContext(ctx, `
		INSERT INTO invoices (id, invoice_number, order_id, customer_name, customer_phone, customer_email, billing_address, subtotal, discount, delivery_fee, total)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
	`, id, number, orderID, request.CustomerName, request.CustomerPhone, request.CustomerEmail, request.ShippingAddress, subtotal, discount, deliveryFee, total)
	return number, err
}

// PhoneHistory counts today's earlier orders with this phone and checks recent ones for a different name;
// a parcel that came back counts however old it is.
// Older orders may store the phone as typed, so both sides compare the last 11 digits.
// shortcut: scans orders without an index on the normalized phone; add one if order volume grows large.
func (p postgresCheckoutTx) PhoneHistory(ctx context.Context, phone, name string, dayStart time.Time) (PhoneHistory, error) {
	var history PhoneHistory
	err := p.Tx.QueryRowContext(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE created_at >= $2),
			COALESCE(BOOL_OR(lower(btrim(customer_name)) <> lower(btrim($3))) FILTER (WHERE created_at >= NOW() - INTERVAL '30 days'), false),
			COALESCE(BOOL_OR(order_status = 'returned'), false)
		FROM orders
		WHERE right(regexp_replace(customer_phone, '[^0-9]', '', 'g'), 11) = $1`, phone, dayStart, name).Scan(&history.OrdersToday, &history.OtherName, &history.ReturnedBefore)
	return history, err
}

// FlagOrder saves the red-flag codes on the new order.
func (p postgresCheckoutTx) FlagOrder(ctx context.Context, orderID int, flags []string) error {
	_, err := p.Tx.ExecContext(ctx, `UPDATE orders SET risk_flags = $2 WHERE id = $1`, orderID, pq.Array(flags))
	return err
}
