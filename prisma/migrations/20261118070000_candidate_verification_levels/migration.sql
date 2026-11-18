BEGIN;

-- Add verification levels without changing existing candidate profiles.
ALTER TABLE candidates
  DROP CONSTRAINT candidates_status_check,
  ADD CONSTRAINT candidates_status_check
    CHECK (status IN ('TESTING', 'VERIFIED', 'SENIOR_VERIFIED', 'EXPERT_VERIFIED'));

COMMIT;
