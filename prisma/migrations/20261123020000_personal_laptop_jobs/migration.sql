ALTER TABLE personal_laptops
  ADD COLUMN job_id uuid REFERENCES jobs(id) ON DELETE RESTRICT;

CREATE INDEX personal_laptops_job_idx ON personal_laptops(job_id);
