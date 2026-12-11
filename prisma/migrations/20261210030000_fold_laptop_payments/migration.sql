BEGIN;

ALTER TABLE laptops
  ADD COLUMN payment_date date,
  ADD COLUMN payment_confirmed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN payment_confirmed_at timestamptz;

UPDATE laptops l
SET payment_date = p.pay_date,
    payment_confirmed_by = p.confirmed_by,
    payment_confirmed_at = p.confirmed_at
FROM (
  SELECT DISTINCT ON (laptop_id)
    laptop_id,
    pay_date,
    confirmed_by,
    confirmed_at
  FROM company_laptop_payments
  ORDER BY laptop_id, pay_date DESC, confirmed_at DESC
) p
WHERE p.laptop_id = l.id;

ALTER TABLE laptops
  ADD CONSTRAINT laptops_payment_company_check
    CHECK (
      kind = 'COMPANY'
      OR (payment_date IS NULL AND payment_confirmed_by IS NULL AND payment_confirmed_at IS NULL)
    ),
  ADD CONSTRAINT laptops_payment_confirmation_check
    CHECK (
      payment_date IS NULL
      OR payment_confirmed_at IS NOT NULL
    );

DROP TABLE company_laptop_payments;

COMMIT;
