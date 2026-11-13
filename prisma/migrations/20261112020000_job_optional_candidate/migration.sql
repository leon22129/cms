-- Jobs are owned by users; a candidate link is optional.
ALTER TABLE "jobs" ALTER COLUMN "candidate_id" DROP NOT NULL;
