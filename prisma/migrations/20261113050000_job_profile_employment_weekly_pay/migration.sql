BEGIN;

-- Existing jobs keep their details and remain unclassified until a type is chosen.
ALTER TABLE jobs
  ADD COLUMN profile_name varchar(160) NOT NULL DEFAULT '',
  ADD COLUMN employment_type text,
  ADD CONSTRAINT jobs_employment_type_check
    CHECK (employment_type IN ('CONTRACT', 'EMPLOYEE'));

ALTER TABLE jobs DROP CONSTRAINT jobs_pay_frequency_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_pay_frequency_check
  CHECK (pay_frequency IN ('WEEKLY', 'SEMI_MONTHLY', 'BI_WEEKLY', 'MONTHLY'));

ALTER TABLE jobs DROP CONSTRAINT jobs_check;
ALTER TABLE jobs ADD CONSTRAINT jobs_check CHECK (
  (pay_frequency IN ('WEEKLY', 'BI_WEEKLY') AND pay_anchor IS NOT NULL
    AND pay_day_1 IS NULL AND pay_day_2 IS NULL)
  OR (pay_frequency = 'MONTHLY' AND pay_day_1 IS NOT NULL
    AND pay_day_2 IS NULL AND pay_anchor IS NULL)
  OR (pay_frequency = 'SEMI_MONTHLY' AND pay_day_1 IS NOT NULL
    AND pay_day_2 IS NOT NULL AND pay_day_1 < pay_day_2 AND pay_anchor IS NULL)
);

COMMIT;
