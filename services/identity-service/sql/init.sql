-- Run this in pgAdmin, inside the identity_db database's Query Tool

CREATE TYPE role AS ENUM ('citizen', 'organisation', 'police', 'platform_admin');
CREATE TYPE tenant_status AS ENUM ('pending', 'approved', 'rejected');

CREATE TABLE organisations (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  contact_email TEXT,
  contact_phone TEXT,
  status tenant_status NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT now(),
  approved_at TIMESTAMP,
  approved_by_user_id INTEGER
);

CREATE TABLE police_stations (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  contact_email TEXT,
  contact_phone TEXT,
  status tenant_status NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT now(),
  approved_at TIMESTAMP,
  approved_by_user_id INTEGER
);

-- Note: org_id / station_id below do NOT use REFERENCES, since organisations
-- and police_stations live in the same database as users here — that's fine,
-- they're all owned by identity-service. What you should never do is add a
-- REFERENCES pointing at a table in intake_db; cross-database foreign keys
-- aren't possible in Postgres anyway, and cross-service ones are a design smell.
CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role role NOT NULL,
  org_id INTEGER REFERENCES organisations(id),
  station_id INTEGER REFERENCES police_stations(id),
  phone_number TEXT,
  reset_code TEXT,
  reset_expires_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT now()
);

CREATE TABLE governance_audit (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id INTEGER,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id INTEGER,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  previous_hash TEXT,
  entry_hash TEXT
);

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION chain_governance_audit() RETURNS trigger AS $$
DECLARE
  prior_hash TEXT;
BEGIN
  PERFORM pg_advisory_xact_lock(917624);
  SELECT entry_hash INTO prior_hash FROM governance_audit ORDER BY id DESC LIMIT 1;
  NEW.previous_hash := COALESCE(prior_hash, '');
  NEW.entry_hash := encode(digest(concat_ws('|', NEW.previous_hash, NEW.id,
    NEW.actor_user_id, NEW.action, NEW.target_type, NEW.target_id,
    NEW.details::text, NEW.created_at::text), 'sha256'), 'hex');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION prevent_governance_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'governance_audit is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS governance_audit_chain ON governance_audit;
DROP TRIGGER IF EXISTS governance_audit_immutable ON governance_audit;
CREATE TRIGGER governance_audit_chain BEFORE INSERT ON governance_audit
FOR EACH ROW EXECUTE FUNCTION chain_governance_audit();
CREATE TRIGGER governance_audit_immutable BEFORE UPDATE OR DELETE ON governance_audit
FOR EACH ROW EXECUTE FUNCTION prevent_governance_audit_mutation();

-- Sample data to test with
INSERT INTO organisations (name, status) VALUES ('Acme Corp', 'approved');
INSERT INTO police_stations (name, lat, lng, status) VALUES ('Manipal Town PS', 13.3467, 74.7869, 'approved');
