-- Keep role relationships valid when an account changes role while other requests write records.
-- These cross-table checks cannot be represented by Prisma's schema language.
BEGIN;
CREATE FUNCTION cms_check_user_roles() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.role = 'USER' THEN
    IF NEW.admin_id = NEW.id THEN
      RAISE EXCEPTION 'A user cannot be their own admin.' USING ERRCODE = '23514', CONSTRAINT = 'users_role_relationships';
    END IF;
    PERFORM 1 FROM users WHERE id = NEW.admin_id AND role = 'ADMIN' FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'The assigned account must be an admin. Refresh the account list and try again.' USING ERRCODE = '23514', CONSTRAINT = 'users_role_relationships';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.role IS DISTINCT FROM NEW.role THEN
    IF NEW.role <> 'ADMIN' AND EXISTS (SELECT 1 FROM users WHERE admin_id = NEW.id) THEN
      RAISE EXCEPTION 'Reassign this admin''s team before changing their role.' USING ERRCODE = '23514', CONSTRAINT = 'users_role_relationships';
    END IF;
    IF NEW.role <> 'USER' AND (EXISTS (SELECT 1 FROM candidates WHERE owner_id = NEW.id)
      OR EXISTS (SELECT 1 FROM interviews WHERE owner_id = NEW.id)
      OR EXISTS (SELECT 1 FROM jobs WHERE owner_id = NEW.id)) THEN
      RAISE EXCEPTION 'Choose a replacement user for existing candidates, interviews, and jobs before changing this role.' USING ERRCODE = '23514', CONSTRAINT = 'users_role_relationships';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER users_role_relationships
  BEFORE INSERT OR UPDATE OF role, admin_id ON users
  FOR EACH ROW EXECUTE FUNCTION cms_check_user_roles();

CREATE FUNCTION cms_check_record_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- SHARE conflicts with role/admin changes, so a stale request cannot attach records to a promoted admin.
  PERFORM 1 FROM users o JOIN users a ON a.id = o.admin_id
    WHERE o.id = NEW.owner_id AND o.role = 'USER' AND a.role = 'ADMIN'
    FOR SHARE OF o, a;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The record owner must be a user assigned to an admin. Refresh the account list and try again.' USING ERRCODE = '23514', CONSTRAINT = 'records_owner_role';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER candidates_owner_role BEFORE INSERT OR UPDATE OF owner_id ON candidates
  FOR EACH ROW EXECUTE FUNCTION cms_check_record_owner();
CREATE TRIGGER interviews_owner_role BEFORE INSERT OR UPDATE OF owner_id ON interviews
  FOR EACH ROW EXECUTE FUNCTION cms_check_record_owner();
CREATE TRIGGER jobs_owner_role BEFORE INSERT OR UPDATE OF owner_id ON jobs
  FOR EACH ROW EXECUTE FUNCTION cms_check_record_owner();
COMMIT;
