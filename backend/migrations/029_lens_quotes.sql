-- Lens quotes: after talking a customized lens through with a customer, staff save the agreed lens and price as a
-- one-time code for that customer's phone. The customer enters the code in the lens panel; checkout takes the
-- description and price from here, so nobody orders a lens without a final price.
CREATE TABLE IF NOT EXISTS lens_quotes (
    id BIGSERIAL PRIMARY KEY,
    code TEXT NOT NULL UNIQUE CHECK (code ~ '^LQ[2-9A-HJKMNP-Z]{8}$'),
    phone TEXT NOT NULL CHECK (phone ~ '^01[3-9][0-9]{8}$'),
    -- NULL means any frame; otherwise this frame or one of its colour options. A deleted frame takes its quotes along.
    product_id INTEGER REFERENCES products(id) ON DELETE CASCADE,
    description TEXT NOT NULL CHECK (char_length(description) BETWEEN 5 AND 500),
    price INTEGER NOT NULL CHECK (price BETWEEN 1 AND 1000000),
    -- Last day the code works, in Bangladesh time.
    expires_on DATE NOT NULL,
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS lens_quotes_created_idx ON lens_quotes (created_at DESC);

-- The order line that used a quote; a quote is used up while a non-cancelled order line points at it.
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS lens_quote_id BIGINT REFERENCES lens_quotes(id);
CREATE INDEX IF NOT EXISTS order_items_lens_quote_idx ON order_items (lens_quote_id) WHERE lens_quote_id IS NOT NULL;

-- Quotes set lens prices, so every change is in the audit log (022), without the customer's phone: that log is permanent.
DROP TRIGGER IF EXISTS audit_lens_quotes ON lens_quotes;
CREATE TRIGGER audit_lens_quotes AFTER INSERT OR UPDATE OR DELETE ON lens_quotes
    FOR EACH ROW EXECUTE FUNCTION audit_change('id', 'code', 'product_id', 'description', 'price', 'expires_on', 'active');
