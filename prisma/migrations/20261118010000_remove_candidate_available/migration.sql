BEGIN;

ALTER TABLE candidates
  ALTER COLUMN job_status DROP DEFAULT,
  ALTER COLUMN job_status DROP NOT NULL;

-- Retire the default without assigning candidates an interview or hiring outcome.
UPDATE candidates SET job_status = NULL WHERE job_status = 'AVAILABLE';

ALTER TABLE candidates
  DROP CONSTRAINT candidates_job_status_check,
  ADD CONSTRAINT candidates_job_status_check
    CHECK (job_status IN ('IN_INTERVIEW', 'HIRED'));

COMMIT;
