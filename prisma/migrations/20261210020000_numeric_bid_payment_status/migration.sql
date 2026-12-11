BEGIN;

ALTER TABLE bid_payment_transactions
  DROP CONSTRAINT bid_payment_transactions_status_check,
  DROP CONSTRAINT bid_payment_transactions_allocated_check,
  DROP CONSTRAINT bid_payment_transactions_rejected_check,
  ALTER COLUMN status DROP DEFAULT,
  ALTER COLUMN status TYPE smallint USING CASE status
    WHEN 'REQUESTED' THEN 1
    WHEN 'ALLOCATED' THEN 2
    WHEN 'REJECTED' THEN 3
  END,
  ALTER COLUMN status SET DEFAULT 1,
  ADD CONSTRAINT bid_payment_transactions_status_check CHECK (status IN (1, 2, 3)),
  ADD CONSTRAINT bid_payment_transactions_allocated_check
    CHECK (
      status <> 2
      OR (processed_by_name IS NOT NULL AND processed_at IS NOT NULL)
    ),
  ADD CONSTRAINT bid_payment_transactions_rejected_check
    CHECK (
      status <> 3
      OR (denied_by_name IS NOT NULL AND denial_note IS NOT NULL AND denied_at IS NOT NULL)
    );

COMMIT;
