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
CREATE TABLE IF NOT EXISTS product_presets (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE CHECK (name <> ''),
    boxes JSONB NOT NULL
);
