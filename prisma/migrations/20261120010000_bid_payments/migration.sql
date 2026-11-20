CREATE TABLE financial_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  member_id uuid UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO financial_settings(id) VALUES (1);

CREATE TABLE bid_payment_requests (
  id uuid PRIMARY KEY,
  requester_id uuid REFERENCES users(id) ON DELETE SET NULL,
  requester_name varchar(120) NOT NULL,
  requester_email varchar(254) NOT NULL,
  reason varchar(2000) NOT NULL CHECK (length(btrim(reason)) > 0),
  wallet_address varchar(500) NOT NULL CHECK (length(btrim(wallet_address)) > 0),
  amount numeric(36,18) NOT NULL CHECK (amount > 0 AND amount <> 'NaN'::numeric),
  currency varchar(12) NOT NULL CHECK (currency ~ '^[A-Z][A-Z0-9]{1,11}$'),
  network varchar(80) NOT NULL CHECK (length(btrim(network)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bid_payment_requests_requester_idx ON bid_payment_requests(requester_id, created_at);

CREATE TABLE bid_payment_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL UNIQUE REFERENCES bid_payment_requests(id) ON DELETE RESTRICT,
  processed_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  processed_by_name varchar(120) NOT NULL,
  transaction_reference varchar(250) NOT NULL DEFAULT '',
  processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bid_payment_transactions_date_idx ON bid_payment_transactions(processed_at);
