-- What the owner edits on Admin > Settings and Admin > Home page, one JSON value per part (see internal/shop). A missing
-- part means the shop's starting text, so nothing is seeded here.
CREATE TABLE IF NOT EXISTS shop_settings (
    part TEXT PRIMARY KEY CHECK (part IN ('contact', 'home', 'policy', 'assistant', 'alerts')),
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Every order keeps the return limits the customer was promised, so a later change in Shop settings never shortens them.
-- 15 and 7 are the limits all earlier orders were sold with.
ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS exchange_days INTEGER NOT NULL DEFAULT 15 CHECK (exchange_days BETWEEN 1 AND 60),
    ADD COLUMN IF NOT EXISTS problem_days INTEGER NOT NULL DEFAULT 7 CHECK (problem_days BETWEEN 1 AND 60);
