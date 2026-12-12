-- Delivery problems: a parcel can fail, come back, get lost or be sent again, and the cash couriers collect is recorded.

-- Migration 006 created this check with six states; replace it once with the wider list.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'orders'::regclass
          AND conname = 'orders_fulfillment_status_allowed'
          AND pg_get_constraintdef(oid) LIKE '%delivery_failed%'
    ) THEN
        ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_fulfillment_status_allowed;
        ALTER TABLE orders
            ADD CONSTRAINT orders_fulfillment_status_allowed
            CHECK (order_status IN ('pending', 'confirmed', 'preparing', 'shipped', 'delivered', 'cancelled',
                'delivery_failed', 'returned', 'lost'));
    END IF;
END $$;

-- What staff and the courier did with an order, oldest first. It holds old phone numbers and addresses,
-- so it lives and dies with the order and is never shown to customers or copied to the audit log.
CREATE TABLE IF NOT EXISTS order_events (
    id BIGSERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('call_no_answer', 'call_wrong_number', 'call_reached',
        'delivery_failed', 'shipped_again', 'returned', 'lost', 'replacement', 'address_changed')),
    detail TEXT NOT NULL DEFAULT '' CHECK (char_length(detail) <= 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS order_events_order_idx ON order_events (order_id, id);

-- One payout from a courier for the cash it collected on one or more delivered orders.
-- expected is fixed when it is recorded; the difference is what the courier kept as its charge.
CREATE TABLE IF NOT EXISTS courier_payouts (
    id BIGSERIAL PRIMARY KEY,
    expected INTEGER NOT NULL CHECK (expected > 0),
    received INTEGER NOT NULL CHECK (received BETWEEN 0 AND expected),
    note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
    paid_on DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- NULL means the courier still holds this order's cash. Removing a payout typed by mistake puts its orders back.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS courier_payout_id BIGINT REFERENCES courier_payouts(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS orders_courier_payout_idx ON orders (courier_payout_id) WHERE courier_payout_id IS NOT NULL;

DROP TRIGGER IF EXISTS audit_courier_payouts ON courier_payouts;
CREATE TRIGGER audit_courier_payouts AFTER INSERT OR UPDATE OR DELETE ON courier_payouts
    FOR EACH ROW EXECUTE FUNCTION audit_change('id', 'expected', 'received', 'paid_on');
