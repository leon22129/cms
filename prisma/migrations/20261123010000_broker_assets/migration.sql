CREATE TABLE asset_brokers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name varchar(160) NOT NULL CHECK (length(trim(name)) > 0),
  location varchar(500) NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX asset_brokers_admin_idx ON asset_brokers(admin_id);

CREATE TABLE personal_laptops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  broker_id uuid NOT NULL REFERENCES asset_brokers(id) ON DELETE RESTRICT,
  name varchar(160) NOT NULL CHECK (length(trim(name)) > 0),
  serial_number varchar(160) NOT NULL DEFAULT '',
  member_id uuid REFERENCES users(id) ON DELETE SET NULL,
  candidate_id uuid REFERENCES candidates(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT personal_laptops_one_assignee CHECK (member_id IS NULL OR candidate_id IS NULL),
  CONSTRAINT personal_laptops_id_broker_key UNIQUE(id, broker_id)
);
CREATE INDEX personal_laptops_broker_idx ON personal_laptops(broker_id);
CREATE INDEX personal_laptops_member_idx ON personal_laptops(member_id);
CREATE INDEX personal_laptops_candidate_idx ON personal_laptops(candidate_id);

CREATE TABLE company_laptops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  broker_id uuid NOT NULL REFERENCES asset_brokers(id) ON DELETE RESTRICT,
  name varchar(160) NOT NULL CHECK (length(trim(name)) > 0),
  serial_number varchar(160) NOT NULL DEFAULT '',
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE RESTRICT,
  personal_laptop_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT company_laptops_personal_broker_fkey FOREIGN KEY(personal_laptop_id, broker_id)
    REFERENCES personal_laptops(id, broker_id) ON DELETE RESTRICT
);
CREATE INDEX company_laptops_broker_idx ON company_laptops(broker_id);
CREATE INDEX company_laptops_job_idx ON company_laptops(job_id);
CREATE INDEX company_laptops_personal_idx ON company_laptops(personal_laptop_id, broker_id);
