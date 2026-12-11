BEGIN;

ALTER TABLE bid_payment_transactions
  ADD COLUMN version integer,
  ADD COLUMN requester_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN requester_name varchar(120),
  ADD COLUMN requester_email varchar(254),
  ADD COLUMN reason varchar(2000),
  ADD COLUMN wallet_address varchar(500),
  ADD COLUMN currency varchar(12),
  ADD COLUMN network varchar(80),
  ADD COLUMN created_at timestamptz;

UPDATE bid_payment_transactions t
SET version = r.version,
    requester_id = r.requester_id,
    requester_name = r.requester_name,
    requester_email = r.requester_email,
    reason = r.reason,
    wallet_address = r.wallet_address,
    currency = r.currency,
    network = r.network,
    created_at = r.created_at
FROM bid_payment_requests r
WHERE r.id = t.request_id;

ALTER TABLE bid_payment_transactions
  ALTER COLUMN version SET NOT NULL,
  ALTER COLUMN version SET DEFAULT 1,
  ALTER COLUMN requester_name SET NOT NULL,
  ALTER COLUMN requester_email SET NOT NULL,
  ALTER COLUMN reason SET NOT NULL,
  ALTER COLUMN wallet_address SET NOT NULL,
  ALTER COLUMN currency SET NOT NULL,
  ALTER COLUMN network SET NOT NULL,
  ALTER COLUMN created_at SET NOT NULL,
  ALTER COLUMN created_at SET DEFAULT now(),
  ADD CONSTRAINT bid_payment_transactions_reason_check CHECK (length(btrim(reason)) > 0),
  ADD CONSTRAINT bid_payment_transactions_wallet_address_check CHECK (length(btrim(wallet_address)) > 0),
  ADD CONSTRAINT bid_payment_transactions_currency_check CHECK (currency ~ '^[A-Z][A-Z0-9]{1,11}$'),
  ADD CONSTRAINT bid_payment_transactions_network_check CHECK (length(btrim(network)) > 0);

ALTER TABLE user_notifications DROP CONSTRAINT IF EXISTS user_notifications_request_id_fkey;
ALTER TABLE bid_payment_transactions DROP CONSTRAINT bid_payment_transactions_request_id_fkey;

CREATE INDEX bid_payment_transactions_requester_idx
  ON bid_payment_transactions(requester_id, created_at);

DROP TABLE bid_payment_requests;

COMMIT;
