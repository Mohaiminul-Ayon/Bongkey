-- Shop assistant: how many conversations started on each Bangladesh day, so the whole shop stops at a daily
-- limit across every server instance. Only a count is kept, never who talked or what was said.
CREATE TABLE IF NOT EXISTS assistant_daily_sessions (
    day DATE PRIMARY KEY,
    started INTEGER NOT NULL DEFAULT 0 CHECK (started >= 0)
);
