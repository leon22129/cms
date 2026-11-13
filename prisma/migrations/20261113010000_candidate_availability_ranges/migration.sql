-- Preserve saved hours and allow multiple availability ranges with timezones.
ALTER TABLE "candidates" ALTER COLUMN "working_hours" TYPE VARCHAR(4000);
