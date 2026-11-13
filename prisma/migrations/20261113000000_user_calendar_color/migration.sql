-- Give existing and future accounts a permanent calendar color assignment.
ALTER TABLE "users" ADD COLUMN "calendar_color" SERIAL NOT NULL;
