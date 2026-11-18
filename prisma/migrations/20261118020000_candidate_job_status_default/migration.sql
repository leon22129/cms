-- Apply the default to new candidates; preserve existing statuses, including unset values.
ALTER TABLE candidates ALTER COLUMN job_status SET DEFAULT 'IN_INTERVIEW';
