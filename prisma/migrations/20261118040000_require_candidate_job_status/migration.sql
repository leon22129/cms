BEGIN;

UPDATE candidates SET job_status = 'IN_INTERVIEW' WHERE job_status IS NULL;

ALTER TABLE candidates
  ALTER COLUMN job_status SET DEFAULT 'IN_INTERVIEW',
  ALTER COLUMN job_status SET NOT NULL;

COMMIT;
