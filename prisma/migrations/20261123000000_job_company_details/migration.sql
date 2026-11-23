ALTER TABLE jobs
  ADD COLUMN company_domain varchar(253) NOT NULL DEFAULT '',
  ADD COLUMN headquarters_address varchar(1000) NOT NULL DEFAULT '';
