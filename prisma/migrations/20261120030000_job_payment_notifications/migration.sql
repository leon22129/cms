ALTER TABLE job_payments ADD COLUMN rejection_comment varchar(2000);
-- Earlier rejections have no comment. Keep them editable (including reviewer
-- deletion); the API requires a comment for every new rejection decision.
ALTER TABLE job_payments ADD CONSTRAINT job_payments_rejection_comment_check
  CHECK (rejection_comment IS NULL OR length(btrim(rejection_comment)) > 0);

ALTER TABLE user_notifications
  ALTER COLUMN request_id DROP NOT NULL,
  ADD COLUMN job_id uuid,
  ADD COLUMN job_pay_date date,
  ADD CONSTRAINT user_notifications_job_payment_fkey
    FOREIGN KEY (job_id, job_pay_date) REFERENCES job_payments(job_id, pay_date) ON DELETE CASCADE,
  ADD CONSTRAINT user_notifications_payment_source_check CHECK (
    (request_id IS NOT NULL AND job_id IS NULL AND job_pay_date IS NULL) OR
    (request_id IS NULL AND job_id IS NOT NULL AND job_pay_date IS NOT NULL)
  );
CREATE INDEX user_notifications_job_payment_idx ON user_notifications(job_id, job_pay_date);
