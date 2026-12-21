-- Product autofill: what the AI suggested for a new frame and what the shop finally saved. The difference between the
-- two is sent with later requests, so the AI follows the shop's taste. Rows also count a day's requests for the limit.
CREATE TABLE IF NOT EXISTS product_suggestions (
    id BIGSERIAL PRIMARY KEY,
    product_id INTEGER UNIQUE REFERENCES products(id) ON DELETE SET NULL,
    suggested JSONB,
    final JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    learned_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS product_suggestions_created_idx ON product_suggestions (created_at);
CREATE INDEX IF NOT EXISTS product_suggestions_learned_idx ON product_suggestions (learned_at DESC) WHERE final IS NOT NULL;

-- Named sets of product boxes that stay the same for many frames; never a price or a stock count.
DO $$
BEGIN
    IF to_regclass('product_presets') IS NULL THEN
        CREATE TABLE product_presets (
            id SERIAL PRIMARY KEY,
            name TEXT NOT NULL UNIQUE CHECK (name <> ''),
            boxes JSONB NOT NULL
        );
        -- Added only when the table is made, so a preset the owner deletes never comes back. They hold no category:
        -- the photos decide that.
        INSERT INTO product_presets (name, boxes) VALUES
            ('Men, budget', '{"gender": "men", "brand_tier": "budget", "frame_type": "prescription_ready"}'),
            ('Women, budget', '{"gender": "women", "brand_tier": "budget", "frame_type": "prescription_ready"}'),
            ('Everyone, mid-range', '{"gender": "unisex", "brand_tier": "mid_range", "frame_type": "prescription_ready"}'),
            ('Sunglasses, mid-range', '{"gender": "unisex", "brand_tier": "mid_range", "frame_type": "sunglass"}');
    END IF;
END $$;

-- The owner's switch and daily limit are one more part of Admin > Shop settings.
ALTER TABLE shop_settings DROP CONSTRAINT IF EXISTS shop_settings_part_check;
ALTER TABLE shop_settings ADD CONSTRAINT shop_settings_part_check CHECK (part IN ('contact', 'home', 'policy', 'assistant', 'autofill', 'alerts'));
