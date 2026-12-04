-- Coupon codes the owner creates in the admin panel. A coupon takes a percentage or a taka amount off the products
-- subtotal (never the delivery charge) between two Bangladesh dates. Zero limits mean "no limit".
CREATE TABLE IF NOT EXISTS coupons (
    id SERIAL PRIMARY KEY,
    code TEXT NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9-]{3,20}$'),
    kind TEXT NOT NULL CHECK (kind IN ('percent', 'amount')),
    value INTEGER NOT NULL CHECK (value > 0 AND (kind <> 'percent' OR value <= 100)),
    max_discount INTEGER NOT NULL DEFAULT 0 CHECK (max_discount >= 0 AND (kind = 'percent' OR max_discount = 0)),
    min_subtotal INTEGER NOT NULL DEFAULT 0 CHECK (min_subtotal >= 0),
    starts_on DATE NOT NULL,
    ends_on DATE NOT NULL,
    usage_limit INTEGER NOT NULL DEFAULT 0 CHECK (usage_limit >= 0),
    per_phone_limit INTEGER NOT NULL DEFAULT 0 CHECK (per_phone_limit >= 0),
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (ends_on >= starts_on)
);

-- Each order keeps the code and the exact discount it was accepted with, so later coupon edits never change it.
-- coupon_id counts uses; it blocks deleting a coupon that orders point at.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS coupon_id INTEGER REFERENCES coupons(id);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS coupon_code TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS orders_coupon_idx ON orders (coupon_id) WHERE coupon_id IS NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_discount_nonnegative') THEN
        ALTER TABLE orders ADD CONSTRAINT orders_discount_nonnegative CHECK (discount >= 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_discount_nonnegative') THEN
        ALTER TABLE invoices ADD CONSTRAINT invoices_discount_nonnegative CHECK (discount >= 0);
    END IF;
END $$;

-- Coupons are money rules, so every change is in the audit log (022).
DROP TRIGGER IF EXISTS audit_coupons ON coupons;
CREATE TRIGGER audit_coupons AFTER INSERT OR UPDATE OR DELETE ON coupons
    FOR EACH ROW EXECUTE FUNCTION audit_change('id', 'code', 'kind', 'value', 'max_discount', 'min_subtotal',
        'starts_on', 'ends_on', 'usage_limit', 'per_phone_limit', 'active');
