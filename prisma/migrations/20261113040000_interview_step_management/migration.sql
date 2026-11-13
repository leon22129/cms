BEGIN;
ALTER TABLE interview_steps
  ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN active boolean NOT NULL DEFAULT true;
CREATE UNIQUE INDEX interview_steps_id_key ON interview_steps(id);
INSERT INTO interview_steps(name)
  SELECT DISTINCT ON (lower(step)) step FROM interviews ORDER BY lower(step), step
  ON CONFLICT DO NOTHING;

-- Canonicalize legacy capitalization before linking steps. Renames cascade to interviews.
UPDATE interviews i SET step=s.name FROM interview_steps s
  WHERE lower(i.step)=lower(s.name) AND i.step<>s.name;
ALTER TABLE interviews ADD CONSTRAINT interviews_step_fkey
  FOREIGN KEY(step) REFERENCES interview_steps(name) ON UPDATE CASCADE ON DELETE RESTRICT;
COMMIT;
