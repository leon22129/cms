-- Keep existing profiles and their interview/job history active during the upgrade.
ALTER TABLE "candidates" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;
