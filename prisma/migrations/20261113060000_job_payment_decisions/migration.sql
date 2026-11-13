CREATE TABLE job_payments (
  job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  pay_date date NOT NULL,
  status text NOT NULL CONSTRAINT job_payments_status_check CHECK (status IN ('CONFIRMED', 'REJECTED')),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job_id, pay_date)
);
