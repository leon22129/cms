BEGIN;

ALTER TABLE asset_brokers DROP CONSTRAINT IF EXISTS asset_brokers_admin_id_fkey;
DROP INDEX IF EXISTS asset_brokers_admin_idx;
ALTER TABLE asset_brokers DROP COLUMN IF EXISTS admin_id;

ALTER TABLE bid_payment_transactions
  DROP CONSTRAINT bid_payment_transactions_allocated_check,
  DROP CONSTRAINT bid_payment_transactions_rejected_check;

UPDATE bid_payment_transactions
SET processed_by_id = COALESCE(processed_by_id, denied_by_id)
WHERE status = 3;

ALTER TABLE bid_payment_transactions
  RENAME COLUMN denial_note TO note;

ALTER TABLE bid_payment_transactions
  DROP COLUMN processed_by_name,
  DROP COLUMN denied_by_id,
  DROP COLUMN denied_by_name,
  ADD CONSTRAINT bid_payment_transactions_allocated_check
    CHECK (status <> 2 OR processed_at IS NOT NULL),
  ADD CONSTRAINT bid_payment_transactions_rejected_check
    CHECK (status <> 3 OR (note IS NOT NULL AND denied_at IS NOT NULL));

COMMIT;
