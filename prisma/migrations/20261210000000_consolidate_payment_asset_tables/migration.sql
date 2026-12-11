BEGIN;

ALTER TABLE jobs ADD COLUMN payments jsonb NOT NULL DEFAULT '[]'::jsonb;

UPDATE jobs j
SET payments = COALESCE(
  (
    SELECT jsonb_agg(
      jsonb_build_object(
        'payDate', to_char(p.pay_date, 'YYYY-MM-DD'),
        'status', p.status,
        'rejectionComment', p.rejection_comment,
        'updatedBy', p.updated_by,
        'createdAt', p.created_at,
        'updatedAt', p.updated_at
      )
      ORDER BY p.pay_date DESC
    )
    FROM job_payments p
    WHERE p.job_id = j.id
  ),
  '[]'::jsonb
);

ALTER TABLE user_notifications DROP CONSTRAINT IF EXISTS user_notifications_job_payment_fkey;
DROP TABLE job_payments;

ALTER TABLE bid_payment_transactions
  ALTER COLUMN processed_by_name DROP NOT NULL,
  ALTER COLUMN processed_at DROP NOT NULL,
  ALTER COLUMN processed_at DROP DEFAULT,
  ADD COLUMN member_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN member_key uuid,
  ADD COLUMN member_name varchar(120),
  ADD COLUMN member_email varchar(254),
  ADD COLUMN amount numeric(36,18),
  ADD COLUMN position integer,
  ADD COLUMN status text NOT NULL DEFAULT 'ALLOCATED',
  ADD COLUMN denied_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN denied_by_name varchar(120),
  ADD COLUMN denial_note varchar(2000),
  ADD COLUMN denied_at timestamptz,
  ADD CONSTRAINT bid_payment_transactions_status_check
    CHECK (status IN ('REQUESTED', 'ALLOCATED', 'REJECTED')),
  ADD CONSTRAINT bid_payment_transactions_amount_check
    CHECK (amount > 0 AND amount <> 'NaN'::numeric),
  ADD CONSTRAINT bid_payment_transactions_position_check
    CHECK (position >= 0),
  ADD CONSTRAINT bid_payment_transactions_allocated_check
    CHECK (
      status <> 'ALLOCATED'
      OR (processed_by_name IS NOT NULL AND processed_at IS NOT NULL)
    ),
  ADD CONSTRAINT bid_payment_transactions_rejected_check
    CHECK (
      status <> 'REJECTED'
      OR (denied_by_name IS NOT NULL AND denial_note IS NOT NULL AND denied_at IS NOT NULL)
    );

UPDATE bid_payment_transactions t
SET member_id = a.member_id,
    member_key = a.member_key,
    member_name = a.member_name,
    member_email = a.member_email,
    amount = a.amount,
    position = a.position,
    status = 'ALLOCATED'
FROM bid_payment_allocations a
WHERE a.id = t.allocation_id;

INSERT INTO bid_payment_transactions(
  request_id,allocation_id,member_id,member_key,member_name,member_email,amount,position,status
)
SELECT a.request_id,a.id,a.member_id,a.member_key,a.member_name,a.member_email,a.amount,a.position,'REQUESTED'
FROM bid_payment_allocations a
WHERE NOT EXISTS (
  SELECT 1 FROM bid_payment_transactions t
  WHERE t.request_id = a.request_id AND t.member_key = a.member_key
)
AND NOT EXISTS (
  SELECT 1 FROM bid_payment_rejections d WHERE d.request_id = a.request_id
);

INSERT INTO bid_payment_transactions(
  request_id,allocation_id,member_id,member_key,member_name,member_email,amount,position,status,
  denied_by_id,denied_by_name,denial_note,denied_at
)
SELECT a.request_id,a.id,a.member_id,a.member_key,a.member_name,a.member_email,a.amount,a.position,'REJECTED',
  d.denied_by_id,d.denied_by_name,d.note,d.denied_at
FROM bid_payment_allocations a
JOIN bid_payment_rejections d ON d.request_id = a.request_id
WHERE NOT EXISTS (
  SELECT 1 FROM bid_payment_transactions t
  WHERE t.request_id = a.request_id AND t.member_key = a.member_key
);

ALTER TABLE bid_payment_transactions
  DROP CONSTRAINT bid_payment_transactions_allocation_request_fkey,
  DROP CONSTRAINT bid_payment_transactions_allocation_id_key,
  DROP COLUMN allocation_id,
  ALTER COLUMN member_key SET NOT NULL,
  ALTER COLUMN member_name SET NOT NULL,
  ALTER COLUMN member_email SET NOT NULL,
  ALTER COLUMN amount SET NOT NULL,
  ALTER COLUMN position SET NOT NULL,
  DROP CONSTRAINT bid_payment_transactions_request_id_fkey,
  ADD CONSTRAINT bid_payment_transactions_request_id_fkey
    FOREIGN KEY(request_id) REFERENCES bid_payment_requests(id) ON DELETE CASCADE,
  ADD CONSTRAINT bid_payment_transactions_request_member_key_key UNIQUE(request_id, member_key),
  ADD CONSTRAINT bid_payment_transactions_request_position_key UNIQUE(request_id, position);

CREATE INDEX bid_payment_transactions_member_idx ON bid_payment_transactions(member_id);
CREATE INDEX bid_payment_transactions_status_idx ON bid_payment_transactions(status, request_id);

DROP TABLE bid_payment_rejections;
DROP TABLE bid_payment_allocations;

CREATE TABLE laptops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  broker_id uuid NOT NULL REFERENCES asset_brokers(id) ON DELETE RESTRICT,
  kind text NOT NULL CONSTRAINT laptops_kind_check CHECK (kind IN ('PERSONAL', 'COMPANY')),
  name varchar(160) NOT NULL CHECK (length(trim(name)) > 0),
  note varchar(5000) NOT NULL DEFAULT '',
  serial_number varchar(160) NOT NULL DEFAULT '',
  member_id uuid REFERENCES users(id) ON DELETE SET NULL,
  candidate_id uuid REFERENCES candidates(id) ON DELETE SET NULL,
  job_id uuid REFERENCES jobs(id) ON DELETE RESTRICT,
  personal_laptop_id uuid,
  setup_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT laptops_one_assignee CHECK (member_id IS NULL OR candidate_id IS NULL),
  CONSTRAINT laptops_company_connection CHECK (
    personal_laptop_id IS NULL OR (kind = 'COMPANY' AND member_id IS NULL AND candidate_id IS NULL)
  ),
  CONSTRAINT laptops_personal_setup_check CHECK (kind = 'COMPANY' OR setup_date IS NULL),
  CONSTRAINT laptops_id_broker_key UNIQUE(id, broker_id)
);

INSERT INTO laptops(
  id,broker_id,kind,name,note,serial_number,member_id,candidate_id,job_id,created_at
)
SELECT id,broker_id,'PERSONAL',name,note,serial_number,member_id,candidate_id,job_id,created_at
FROM personal_laptops;

INSERT INTO laptops(
  id,broker_id,kind,name,note,serial_number,member_id,candidate_id,job_id,personal_laptop_id,setup_date,created_at
)
SELECT id,broker_id,'COMPANY',name,note,serial_number,member_id,candidate_id,job_id,personal_laptop_id,setup_date,created_at
FROM company_laptops;

ALTER TABLE laptops
  ADD CONSTRAINT laptops_personal_broker_fkey
    FOREIGN KEY(personal_laptop_id, broker_id) REFERENCES laptops(id, broker_id) ON DELETE RESTRICT;

CREATE INDEX laptops_broker_idx ON laptops(broker_id);
CREATE INDEX laptops_kind_broker_idx ON laptops(kind, broker_id);
CREATE INDEX laptops_member_idx ON laptops(member_id);
CREATE INDEX laptops_candidate_idx ON laptops(candidate_id);
CREATE INDEX laptops_job_idx ON laptops(job_id);
CREATE INDEX laptops_personal_idx ON laptops(personal_laptop_id, broker_id);

ALTER TABLE company_laptop_payments DROP CONSTRAINT company_laptop_payments_laptop_id_fkey;
ALTER TABLE company_laptop_payments
  ADD CONSTRAINT company_laptop_payments_laptop_id_fkey
    FOREIGN KEY(laptop_id) REFERENCES laptops(id) ON DELETE CASCADE;

DROP TABLE company_laptops;
DROP TABLE personal_laptops;

COMMIT;
