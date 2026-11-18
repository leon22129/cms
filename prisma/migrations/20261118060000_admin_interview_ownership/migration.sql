-- Admins can schedule interviews under their own account, as well as own jobs and candidates.
CREATE OR REPLACE FUNCTION cms_check_record_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Keep ownership writes serialized against changes to account roles and team assignments.
  PERFORM 1 FROM users o JOIN users a ON a.id = COALESCE(o.admin_id, o.id)
    WHERE o.id = NEW.owner_id AND o.role IN ('USER', 'ADMIN') AND a.role = 'ADMIN'
    FOR SHARE OF o, a;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The record owner must be an admin or a user assigned to an admin. Refresh the account list and try again.'
      USING ERRCODE = '23514', CONSTRAINT = 'records_owner_role';
  END IF;
  RETURN NEW;
END;
$$;
