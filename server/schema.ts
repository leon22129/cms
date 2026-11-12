import type { Pool } from 'pg';

export const schema = `
CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  email varchar(254) UNIQUE NOT NULL CHECK (email = lower(email)),
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('SUPER_ADMIN', 'ADMIN', 'USER')),
  admin_id uuid REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((role = 'USER' AND admin_id IS NOT NULL) OR (role <> 'USER' AND admin_id IS NULL))
);
CREATE INDEX IF NOT EXISTS users_admin_idx ON users(admin_id);
CREATE TABLE IF NOT EXISTS candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  location varchar(200) NOT NULL DEFAULT '',
  whatsapp_number varchar(40) NOT NULL DEFAULT '',
  telegram_id varchar(100) NOT NULL DEFAULT '',
  position varchar(160) NOT NULL,
  stacks text[] NOT NULL DEFAULT '{}',
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'TESTING' CHECK (status IN ('TESTING','VERIFIED','SENIOR_VERIFIED')),
  job_status text NOT NULL DEFAULT 'AVAILABLE' CHECK (job_status IN ('AVAILABLE','IN_INTERVIEW','HIRED')),
  working_hours varchar(200) NOT NULL DEFAULT '',
  photo text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS candidates_owner_idx ON candidates(owner_id);
CREATE TABLE IF NOT EXISTS interviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(180) NOT NULL,
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  step varchar(100) NOT NULL,
  starts_at timestamptz NOT NULL,
  duration_minutes integer NOT NULL DEFAULT 60 CHECK (duration_minutes BETWEEN 15 AND 480),
  meeting_url text NOT NULL DEFAULT '',
  note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'SCHEDULED' CHECK (status IN ('SCHEDULED','COMPLETED','CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS interviews_owner_date_idx ON interviews(owner_id, starts_at);
CREATE INDEX IF NOT EXISTS interviews_candidate_idx ON interviews(candidate_id);
CREATE TABLE IF NOT EXISTS jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company varchar(160) NOT NULL,
  role varchar(160) NOT NULL,
  candidate_id uuid NOT NULL REFERENCES candidates(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ON_HOLD','ENDED')),
  background_check text NOT NULL DEFAULT 'PENDING' CHECK (background_check IN ('PENDING','IN_PROGRESS','CLEARED','FAILED')),
  laptop_status text NOT NULL DEFAULT 'NOT_REQUESTED' CHECK (laptop_status IN ('NOT_REQUESTED','REQUESTED','ORDERED','SHIPPED','DELIVERED','RETURNED')),
  laptop_address text NOT NULL DEFAULT '',
  pay_frequency text NOT NULL CHECK (pay_frequency IN ('SEMI_MONTHLY','BI_WEEKLY','MONTHLY')),
  pay_day_1 integer CHECK (pay_day_1 BETWEEN 1 AND 31),
  pay_day_2 integer CHECK (pay_day_2 BETWEEN 1 AND 31),
  pay_anchor date,
  start_date date NOT NULL,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((pay_frequency='BI_WEEKLY' AND pay_anchor IS NOT NULL AND pay_day_1 IS NULL AND pay_day_2 IS NULL)
    OR (pay_frequency='MONTHLY' AND pay_day_1 IS NOT NULL AND pay_day_2 IS NULL AND pay_anchor IS NULL)
    OR (pay_frequency='SEMI_MONTHLY' AND pay_day_1 IS NOT NULL AND pay_day_2 IS NOT NULL AND pay_day_1 < pay_day_2 AND pay_anchor IS NULL))
);
CREATE INDEX IF NOT EXISTS jobs_owner_idx ON jobs(owner_id);
CREATE INDEX IF NOT EXISTS jobs_candidate_idx ON jobs(candidate_id);
CREATE TABLE IF NOT EXISTS sessions (
  sid varchar PRIMARY KEY,
  sess json NOT NULL,
  expire timestamp(6) NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expire_idx ON sessions(expire);
INSERT INTO schema_migrations(version) VALUES(1) ON CONFLICT DO NOTHING;
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status text NOT NULL DEFAULT 'ACTIVE'
  CHECK (account_status IN ('ACTIVE','PENDING','REJECTED') AND (role <> 'SUPER_ADMIN' OR account_status='ACTIVE'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
CREATE INDEX IF NOT EXISTS users_approval_idx ON users(account_status, admin_id);
INSERT INTO schema_migrations(version) VALUES(2) ON CONFLICT DO NOTHING;
DROP INDEX IF EXISTS users_single_super_admin_idx;
INSERT INTO schema_migrations(version) VALUES(3) ON CONFLICT DO NOTHING;
`;

export async function migrate(db: Pool) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(6800421)');
    await client.query(schema);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
