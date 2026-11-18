BEGIN;

-- Keep previously verified candidates verified when retiring the separate senior level.
UPDATE candidates SET status = 'VERIFIED' WHERE status = 'SENIOR_VERIFIED';

ALTER TABLE candidates
  DROP CONSTRAINT candidates_status_check,
  ADD CONSTRAINT candidates_status_check CHECK (status IN ('TESTING', 'VERIFIED'));

COMMIT;
