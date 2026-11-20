-- Payments through November 15, 2026 are assumed received. Keep this fixed
-- so unpaid dates from November 16 onward carry into subsequent weeks.
ALTER TABLE jobs
ADD COLUMN payment_tracking_start_date date NOT NULL DEFAULT DATE '2026-11-16';
