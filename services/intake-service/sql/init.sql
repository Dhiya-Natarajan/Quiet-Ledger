-- ============================================================
-- intake_db schema — run this in pgAdmin on intake_db
-- ============================================================

CREATE TABLE IF NOT EXISTS reports (
  id               SERIAL PRIMARY KEY,
  reporter_id      INTEGER NOT NULL,
  title            TEXT,
  type             TEXT NOT NULL DEFAULT 'external' CHECK (type IN ('external', 'internal')),
  org_id           INTEGER,
  station_id       INTEGER,
  is_anonymous     BOOLEAN NOT NULL DEFAULT false,
  tracking_token   TEXT,
  status           TEXT NOT NULL DEFAULT 'submitted'
                     CHECK (status IN ('submitted', 'assigned', 'under_investigation', 'resolved', 'escalated', 'under_review', 'closed')),
  lat              DOUBLE PRECISION,
  lng              DOUBLE PRECISION,
  description      TEXT NOT NULL,
  org_status_verified BOOLEAN NOT NULL DEFAULT false,
  created_at       TIMESTAMP NOT NULL DEFAULT now(),
  is_unmasked      BOOLEAN NOT NULL DEFAULT false,
  break_glass_reason TEXT,
  break_glass_by TEXT,
  break_glass_at TIMESTAMPTZ
);

-- Add title column if it already exists without it
ALTER TABLE reports ADD COLUMN IF NOT EXISTS title TEXT;

CREATE TABLE IF NOT EXISTS report_messages (
  id               SERIAL PRIMARY KEY,
  report_id        INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  sender_user_id   INTEGER NOT NULL,
  body             TEXT NOT NULL,
  created_at       TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id               SERIAL PRIMARY KEY,
  report_id        INTEGER REFERENCES reports(id) ON DELETE SET NULL,
  actor_user_id    INTEGER NOT NULL,
  action           TEXT NOT NULL,
  details          JSONB,
  created_at       TIMESTAMP NOT NULL DEFAULT now()
);

ALTER TABLE reports DROP CONSTRAINT IF EXISTS reports_status_check;
ALTER TABLE reports ADD CONSTRAINT reports_status_check
  CHECK (status IN ('submitted', 'assigned', 'under_investigation', 'resolved', 'escalated', 'under_review', 'closed'));
ALTER TABLE reports ADD COLUMN IF NOT EXISTS is_unmasked BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS break_glass_reason TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS break_glass_by TEXT;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS break_glass_at TIMESTAMPTZ;

CREATE EXTENSION IF NOT EXISTS pgcrypto;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS previous_hash TEXT;
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS entry_hash TEXT;

DROP TRIGGER IF EXISTS audit_log_chain ON audit_log;
DROP TRIGGER IF EXISTS audit_log_no_update ON audit_log;
DO $$
DECLARE
  audit_row RECORD;
  prior_hash TEXT := '';
BEGIN
  FOR audit_row IN SELECT * FROM audit_log ORDER BY id LOOP
    UPDATE audit_log
       SET previous_hash = prior_hash,
           entry_hash = encode(digest(concat_ws('|', prior_hash, audit_row.id,
             COALESCE(audit_row.report_id::text, ''), audit_row.actor_user_id,
             audit_row.action, audit_row.details::text, audit_row.created_at::text), 'sha256'), 'hex')
     WHERE id = audit_row.id;
    SELECT entry_hash INTO prior_hash FROM audit_log WHERE id = audit_row.id;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION chain_audit_log() RETURNS trigger AS $$
DECLARE
  prior_hash TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(917623);
  SELECT entry_hash INTO prior_hash FROM audit_log ORDER BY id DESC LIMIT 1;
  NEW.previous_hash := COALESCE(prior_hash, '');
  NEW.entry_hash := encode(digest(concat_ws('|', NEW.previous_hash, NEW.id,
    COALESCE(NEW.report_id::text, ''), NEW.actor_user_id, NEW.action,
    NEW.details::text, NEW.created_at::text), 'sha256'), 'hex');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_chain BEFORE INSERT ON audit_log
FOR EACH ROW EXECUTE FUNCTION chain_audit_log();

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_no_update ON audit_log;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();
