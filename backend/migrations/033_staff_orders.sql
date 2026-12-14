-- Staff orders: staff type in an order agreed on WhatsApp, Facebook or a phone call, so stock and sales stay in one place.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'website'
    CHECK (source IN ('website', 'whatsapp', 'facebook', 'phone'));
-- Why staff gave a special price; empty when the discount came from a coupon or there is none.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount_reason TEXT NOT NULL DEFAULT ''
    CHECK (char_length(discount_reason) <= 200);

-- A staff discount is money given away, so the audit log (022) records it. The reason stays on the order only: it is
-- free text that may name a customer, and the log is permanent.
DROP TRIGGER IF EXISTS audit_staff_discounts ON orders;
CREATE TRIGGER audit_staff_discounts AFTER INSERT ON orders
    FOR EACH ROW WHEN (NEW.discount_reason <> '') EXECUTE FUNCTION audit_change('id', 'discount', 'source');
