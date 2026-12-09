SELECT format('CREATE DATABASE %I', database_name)
FROM unnest(ARRAY[
  'identity_db',
  'intake_db',
  'communication_db',
  'privacy_db',
  'routing_db',
  'case_db'
]) AS databases(database_name)
WHERE NOT EXISTS (
  SELECT 1 FROM pg_database WHERE datname = database_name
)
\gexec

\connect identity_db
\i /schemas/identity/init.sql

\connect intake_db
\i /schemas/intake/init.sql
