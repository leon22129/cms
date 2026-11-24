ALTER TABLE user_notifications
  ADD COLUMN reminder_date date,
  ADD COLUMN reminder_period text,
  DROP CONSTRAINT user_notifications_payment_source_check,
  ADD CONSTRAINT user_notifications_source_check CHECK (
    (reminder_date IS NULL AND reminder_period IS NULL AND (
      (request_id IS NOT NULL AND job_id IS NULL AND job_pay_date IS NULL) OR
      (request_id IS NULL AND job_id IS NOT NULL AND job_pay_date IS NOT NULL)
    )) OR
    (request_id IS NULL AND job_id IS NULL AND job_pay_date IS NULL
      AND reminder_date IS NOT NULL AND reminder_period IS NOT NULL
      AND reminder_period IN ('MORNING','EVENING'))
  ),
  ADD CONSTRAINT user_notifications_daily_reminder_key UNIQUE(user_id,reminder_date,reminder_period);
