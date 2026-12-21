package invoice

import (
	"fmt"
	"time"

	"bongkey/backend/internal/orders"
)

// RenderSlip builds the order slip a customer downloads right after checkout: order number, products, total and
// how to track. It deliberately says it is not an invoice, because the owner has not confirmed the order yet.
func RenderSlip(order orders.AdminDetail, shop Shop) ([]byte, error) {
	if order.OrderNumber == "" || len(order.Items) == 0 {
		return nil, fmt.Errorf("order slip snapshot incomplete")
	}
	d, err := newDoc("ORDER SLIP", order.OrderNumber, shop)
	if err != nil {
		return nil, err
	}
	d.header([][2]string{
		{"Order no.", order.OrderNumber},
		{"Order date", readableDate(order.CreatedAt)},
	})
	// The banner keeps a customer from treating the slip as a final bill before the confirmation call.
	d.fill(left, d.y-6, right-left, 30, tint)
	d.font(9.5, ink)
	d.at(left+14, d.y+3, "This is not an invoice. We call you to confirm the order; your invoice comes after that.")
	d.y += 42
	d.parties(order)
	d.items(order.Items)

	badge := ""
	if due := order.AdvanceRequired - order.AmountPaid; due > 0 {
		badge = "PAY " + taka(due) + " BY BKASH BEFORE WE CONFIRM"
	}
	d.totals(d.sumRows(order), badge)
	d.notes(order.Tracking)
	return d.finish()
}

// readableDate turns a stored timestamp (the driver's 2026-11-07T12:15:23+06:00, or PostgreSQL's text form
// 2026-11-07 12:15:23.3+06) into "7 Nov 2026, 12:15"; an unexpected format is printed as stored rather than hidden.
func readableDate(value string) string {
	for _, layout := range []string{time.RFC3339Nano, "2006-01-02 15:04:05.999999-07"} {
		if parsed, err := time.Parse(layout, value); err == nil {
			return parsed.Format("2 Jan 2006, 15:04")
		}
	}
	return value
}
