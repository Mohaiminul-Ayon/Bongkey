-- Not in stock: staff found that a sold frame is missing from the shelf. The order waits, and money paid for an
-- order cancelled because of it is returned in full, delivery charge included (owner rule, 2026-12-12).

-- A flagged line holds no stock: its reserved frame never existed, so a cancel must not put it back on sale.
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS out_of_stock BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS order_items_out_of_stock_idx ON order_items (order_id) WHERE out_of_stock;

-- refund_due is fixed when the order is cancelled; an empty refund_reference means the money was not sent yet.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_due INTEGER NOT NULL DEFAULT 0 CHECK (refund_due >= 0);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_reference TEXT NOT NULL DEFAULT '' CHECK (char_length(refund_reference) <= 60);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;

-- Migration 031 created this check; replace it once with the three new kinds.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'order_events'::regclass
          AND conname = 'order_events_kind_check'
          AND pg_get_constraintdef(oid) LIKE '%not_in_stock%'
    ) THEN
        ALTER TABLE order_events DROP CONSTRAINT IF EXISTS order_events_kind_check;
        ALTER TABLE order_events ADD CONSTRAINT order_events_kind_check CHECK (kind IN (
            'call_no_answer', 'call_wrong_number', 'call_reached', 'delivery_failed', 'shipped_again', 'returned',
            'lost', 'replacement', 'address_changed', 'not_in_stock', 'stock_found', 'refunded'));
    END IF;
END $$;

-- Refunds are money, so the audit log records them; this replaces the trigger of migration 022.
DROP TRIGGER IF EXISTS audit_orders ON orders;
CREATE TRIGGER audit_orders AFTER UPDATE ON orders
    FOR EACH ROW EXECUTE FUNCTION audit_change('id', 'order_status', 'payment_status', 'amount_paid', 'total', 'refund_due', 'refund_reference');
