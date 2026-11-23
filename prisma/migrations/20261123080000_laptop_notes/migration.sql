BEGIN;
ALTER TABLE personal_laptops ADD COLUMN note varchar(5000) NOT NULL DEFAULT '';
ALTER TABLE company_laptops ADD COLUMN note varchar(5000) NOT NULL DEFAULT '';
COMMIT;
