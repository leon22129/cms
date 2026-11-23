CREATE TABLE company_laptop_payments (
  laptop_id uuid NOT NULL REFERENCES company_laptops(id) ON DELETE CASCADE,
  pay_date date NOT NULL,
  confirmed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (laptop_id, pay_date)
);
