ALTER TABLE laptops
  DROP CONSTRAINT IF EXISTS laptops_company_connection;

ALTER TABLE laptops
  ADD CONSTRAINT laptops_connection_assignment_check
    CHECK (
      personal_laptop_id IS NULL
      OR (member_id IS NULL AND candidate_id IS NULL)
    );
