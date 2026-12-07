require('dotenv').config();
const { Pool } = require('pg');
const { createApp } = require('./app');

const caseDatabaseUrl = new URL(process.env.DATABASE_URL);
const adminDatabaseUrl = process.env.POSTGRES_ADMIN_URL || (() => {
  caseDatabaseUrl.pathname = '/postgres';
  return caseDatabaseUrl.toString();
})();
const adminPool = new Pool({ connectionString: adminDatabaseUrl });
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const app = createApp({ pool });
const port = Number(process.env.PORT || 4006);

async function start() {
  const database = await adminPool.query(
    'SELECT 1 FROM pg_database WHERE datname = $1',
    ['case_db']
  );
  if (!database.rows.length) {
    await adminPool.query('CREATE DATABASE case_db');
  }
  await adminPool.end();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cases (
      report_id BIGINT PRIMARY KEY,
      reporter_id BIGINT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('internal', 'external')),
      org_id BIGINT,
      station_id BIGINT,
      status TEXT NOT NULL CHECK (status IN
        ('submitted', 'assigned', 'under_investigation', 'resolved', 'escalated', 'under_review', 'closed')),
      severity TEXT CHECK (severity IN ('low', 'medium', 'high', 'critical')),
      sla_due_at TIMESTAMPTZ,
      assigned_handler_id BIGINT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CHECK ((type = 'internal' AND org_id IS NOT NULL AND station_id IS NULL) OR
             (type = 'external' AND station_id IS NOT NULL AND org_id IS NULL))
    )
  `);
  await pool.query('ALTER TABLE cases ALTER COLUMN severity DROP NOT NULL');
  await pool.query('ALTER TABLE cases ALTER COLUMN sla_due_at DROP NOT NULL');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS case_timeline (
      id BIGSERIAL PRIMARY KEY,
      report_id BIGINT NOT NULL REFERENCES cases(report_id),
      actor_id BIGINT,
      action TEXT NOT NULL,
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      previous_hash TEXT NOT NULL,
      entry_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS case_evidence (
      id BIGSERIAL PRIMARY KEY,
      report_id BIGINT NOT NULL REFERENCES cases(report_id),
      uploaded_by BIGINT NOT NULL,
      file_name TEXT NOT NULL,
      media_type TEXT NOT NULL,
      content BYTEA NOT NULL,
      sha256 TEXT NOT NULL,
      previous_hash TEXT NOT NULL,
      chain_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE OR REPLACE FUNCTION prevent_case_history_mutation() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'case history and evidence are append-only';
    END;
    $$ LANGUAGE plpgsql
  `);
  await pool.query(`
    DROP TRIGGER IF EXISTS case_timeline_immutable ON case_timeline;
    CREATE TRIGGER case_timeline_immutable BEFORE UPDATE OR DELETE ON case_timeline
    FOR EACH ROW EXECUTE FUNCTION prevent_case_history_mutation()
  `);
  await pool.query(`
    DROP TRIGGER IF EXISTS case_evidence_immutable ON case_evidence;
    CREATE TRIGGER case_evidence_immutable BEFORE UPDATE OR DELETE ON case_evidence
    FOR EACH ROW EXECUTE FUNCTION prevent_case_history_mutation()
  `);
  app.listen(port, () => console.log(`case-management-service running on port ${port}`));
}

start().catch(async (error) => {
  console.error('Failed to start case-management-service:', error);
  await adminPool.end();
  await pool.end();
  process.exit(1);
});
