BEGIN;

CREATE TABLE interview_steps (
  name varchar(100) PRIMARY KEY CHECK (length(btrim(name)) > 0),
  sort_order serial NOT NULL
);
CREATE UNIQUE INDEX interview_steps_name_insensitive_idx ON interview_steps (lower(name));
INSERT INTO interview_steps (name) VALUES ('Phone call'), ('Intro'), ('Tech'), ('Final');
-- Preserve step names already used by existing interviews.
INSERT INTO interview_steps (name)
  SELECT DISTINCT ON (lower(step)) step FROM interviews
  WHERE length(btrim(step)) > 0 ORDER BY lower(step), step
  ON CONFLICT DO NOTHING;

ALTER TABLE interviews
  ALTER COLUMN candidate_id DROP NOT NULL,
  ADD COLUMN handler text NOT NULL DEFAULT 'CANDIDATE',
  ADD COLUMN company varchar(160) NOT NULL DEFAULT '',
  ADD COLUMN role varchar(160) NOT NULL DEFAULT '',
  ADD CONSTRAINT interviews_handler_check CHECK (
    (handler = 'CANDIDATE' AND candidate_id IS NOT NULL) OR
    (handler = 'MEMBER' AND candidate_id IS NULL)
  );
ALTER TABLE interviews DROP CONSTRAINT interviews_status_check;
ALTER TABLE interviews ADD CONSTRAINT interviews_status_check
  CHECK (status IN ('SCHEDULED', 'COMPLETED', 'CANCELLED', 'FAILED'));

COMMIT;
