BEGIN;

ALTER TABLE bid_payment_transactions
  DROP CONSTRAINT IF EXISTS bid_payment_transactions_rejected_check,
  DROP CONSTRAINT IF EXISTS bid_payment_transactions_request_member_key_key;

UPDATE bid_payment_transactions
SET processed_at = COALESCE(processed_at, denied_at)
WHERE status = 3;

ALTER TABLE bid_payment_transactions
  DROP COLUMN requester_name,
  DROP COLUMN requester_email,
  DROP COLUMN member_key,
  DROP COLUMN member_name,
  DROP COLUMN member_email,
  DROP COLUMN denied_at,
  ADD CONSTRAINT bid_payment_transactions_request_member_id_key UNIQUE(request_id, member_id),
  ADD CONSTRAINT bid_payment_transactions_rejected_check
    CHECK (status <> 3 OR (note IS NOT NULL AND processed_at IS NOT NULL));

COMMIT;
