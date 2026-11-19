BEGIN;
CREATE TABLE profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name varchar(160) NOT NULL CHECK (length(btrim(name)) > 0),
  address varchar(1000) NOT NULL DEFAULT '',
  dob date,
  origin_dl boolean NOT NULL DEFAULT false,
  note varchar(5000) NOT NULL DEFAULT '',
  status varchar(100) NOT NULL DEFAULT 'Active' CHECK (length(btrim(status)) > 0),
  hired boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_id_owner_key UNIQUE(id, owner_id)
);
CREATE INDEX profiles_owner_idx ON profiles(owner_id);
CREATE TRIGGER profiles_owner_role BEFORE INSERT OR UPDATE OF owner_id ON profiles
  FOR EACH ROW EXECUTE FUNCTION cms_check_record_owner();

ALTER TABLE jobs ADD COLUMN profile_id uuid;
ALTER TABLE interviews ADD COLUMN profile_id uuid;
-- Preserve each existing job's name, keeping different owners' profiles separate.
INSERT INTO profiles(owner_id, name)
  SELECT DISTINCT owner_id, btrim(profile_name) FROM jobs WHERE btrim(profile_name) <> '';
UPDATE jobs j SET profile_id=p.id FROM profiles p
  WHERE p.owner_id=j.owner_id AND p.name=btrim(j.profile_name);
-- Deferred owner checks also allow the existing atomic member-ownership transfer workflow.
ALTER TABLE jobs ADD CONSTRAINT jobs_profile_owner_fkey FOREIGN KEY(profile_id, owner_id)
  REFERENCES profiles(id, owner_id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE interviews ADD CONSTRAINT interviews_profile_owner_fkey FOREIGN KEY(profile_id, owner_id)
  REFERENCES profiles(id, owner_id) ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX jobs_profile_idx ON jobs(profile_id);
CREATE INDEX interviews_profile_date_idx ON interviews(profile_id, starts_at);

CREATE TABLE profile_bids (
  profile_id uuid NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
  bid_date date NOT NULL,
  count integer NOT NULL CHECK (count BETWEEN 0 AND 1000000),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(profile_id, bid_date)
);
CREATE INDEX profile_bids_date_idx ON profile_bids(bid_date);
COMMIT;
