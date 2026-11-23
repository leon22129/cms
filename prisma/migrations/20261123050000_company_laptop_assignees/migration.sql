BEGIN;

ALTER TABLE company_laptops
  ADD COLUMN member_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN candidate_id uuid REFERENCES candidates(id) ON DELETE SET NULL,
  ADD CONSTRAINT company_laptops_one_assignee
    CHECK (member_id IS NULL OR candidate_id IS NULL),
  ADD CONSTRAINT company_laptops_assignment_source
    CHECK (personal_laptop_id IS NULL OR (member_id IS NULL AND candidate_id IS NULL));

CREATE INDEX company_laptops_member_idx ON company_laptops(member_id);
CREATE INDEX company_laptops_candidate_idx ON company_laptops(candidate_id);

COMMIT;
