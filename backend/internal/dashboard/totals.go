package dashboard

import (
	"context"
	"time"
)

// Totals is the money picture of the orders placed in one period. Cancelled orders and parcels that came back or got
// lost are left out everywhere, so
// Sales + Delivery always equals Received + CollectedOnDelivery + ToCollect (when no order was overpaid).
type Totals struct {
	Orders int `json:"orders"`
	// Sales is frames and lenses after coupon discounts, without the delivery charge.
	Sales    int `json:"sales"`
	Average  int `json:"average"`
	Discount int `json:"discount"`
	Delivery int `json:"delivery"`
	// Received is what the orders record as paid: confirmed bKash transfers and advances staff marked received.
	Received int `json:"received"`
	// CollectedOnDelivery is the unpaid part of delivered orders, which the courier collected as cash.
	CollectedOnDelivery int `json:"collected_on_delivery"`
	// ToCollect is the unpaid part of orders not delivered yet.
	ToCollect int `json:"to_collect"`
	// Refunded is the money given back through return tickets on these orders.
	Refunded int `json:"refunded"`
}

// Periods holds the totals for today, the last 7 days (today included) and this calendar month.
type Periods struct {
	Today     Totals `json:"today"`
	Last7Days Totals `json:"last_7_days"`
	ThisMonth Totals `json:"this_month"`
}

// dhaka is Bangladesh time (no daylight saving); "today" starts at midnight there, not on the server's clock.
var dhaka = time.FixedZone("Asia/Dhaka", 6*60*60)

// periodStarts returns the first moment of today, of the 7-day window and of this month in Bangladesh time.
func periodStarts(now time.Time) (today, week, month time.Time) {
	local := now.In(dhaka)
	today = time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, dhaka)
	return today, today.AddDate(0, 0, -6), time.Date(local.Year(), local.Month(), 1, 0, 0, 0, 0, dhaka)
}

// average is the order value per order, rounded half up to whole taka; 0 when there are no orders.
func average(sales, orders int) int {
	if orders == 0 {
		return 0
	}
	return (sales + orders/2) / orders
}

// Totals reads the three periods; each is one query over the orders placed since its start.
func (r Reader) Totals(ctx context.Context, now time.Time) (Periods, error) {
	today, week, month := periodStarts(now)
	var p Periods
	for _, period := range []struct {
		from time.Time
		into *Totals
	}{{today, &p.Today}, {week, &p.Last7Days}, {month, &p.ThisMonth}} {
		t, err := r.totalsSince(ctx, period.from)
		if err != nil {
			return Periods{}, err
		}
		*period.into = t
	}
	return p, nil
}

// totalsSince sums the orders placed at or after from that are still a sale. An overpaid order counts nothing still due.
func (r Reader) totalsSince(ctx context.Context, from time.Time) (Totals, error) {
	var t Totals
	err := r.DB.QueryRowContext(ctx, `
		WITH placed AS (
			SELECT id, subtotal - discount AS sales, discount, delivery_fee, amount_paid,
				GREATEST(total - amount_paid, 0) AS unpaid, order_status
			FROM orders WHERE created_at >= $1 AND order_status NOT IN ('cancelled', 'returned', 'lost')
		)
		SELECT count(*), COALESCE(sum(sales), 0), COALESCE(sum(discount), 0), COALESCE(sum(delivery_fee), 0),
			COALESCE(sum(amount_paid), 0),
			COALESCE(sum(unpaid) FILTER (WHERE order_status = 'delivered'), 0),
			COALESCE(sum(unpaid) FILTER (WHERE order_status <> 'delivered'), 0),
			(SELECT COALESCE(sum(r.refund_amount), 0) FROM return_requests r JOIN placed ON placed.id = r.order_id)
		FROM placed
	`, from).Scan(&t.Orders, &t.Sales, &t.Discount, &t.Delivery, &t.Received, &t.CollectedOnDelivery, &t.ToCollect, &t.Refunded)
	t.Average = average(t.Sales, t.Orders)
	return t, err
}
