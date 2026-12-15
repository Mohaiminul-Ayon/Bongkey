-- Staff accounts: the owner invites a moderator with a one-time link, and the moderator sets their own password.
-- An invited person has an empty password_hash, which no password matches. Only the invite token's hash is stored.
ALTER TABLE admins ADD COLUMN IF NOT EXISTS invite_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE admins ADD COLUMN IF NOT EXISTS invite_expires_at TIMESTAMPTZ;
-- Sessions issued before this moment are refused, so a new password or a removal signs every device out.
ALTER TABLE admins ADD COLUMN IF NOT EXISTS sessions_valid_from TIMESTAMPTZ;
-- A removed person keeps the row, because the action log and approved payments still point at them.
ALTER TABLE admins ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;
ALTER TABLE admins DROP CONSTRAINT IF EXISTS admins_role_check;
ALTER TABLE admins ADD CONSTRAINT admins_role_check CHECK (role IN ('owner', 'moderator'));
-- Login ignores letter case, so two accounts may not differ only by case.
CREATE UNIQUE INDEX IF NOT EXISTS admins_email_lower_idx ON admins (LOWER(email));

-- Who did what: one row per successful admin change. The audit log (022) holds the old and new values.
-- Only the route and the record's id are kept, never what was typed, so no customer data lands here.
CREATE TABLE IF NOT EXISTS admin_actions (
    id BIGSERIAL PRIMARY KEY,
    admin_id INTEGER NOT NULL REFERENCES admins(id),
    admin_name TEXT NOT NULL,
    action TEXT NOT NULL,
    record_id TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE OR REPLACE FUNCTION admin_actions_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'admin_actions is append-only';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS admin_actions_no_edit ON admin_actions;
CREATE TRIGGER admin_actions_no_edit BEFORE UPDATE OR DELETE ON admin_actions FOR EACH ROW EXECUTE FUNCTION admin_actions_append_only();
