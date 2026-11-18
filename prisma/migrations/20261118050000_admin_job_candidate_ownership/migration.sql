-- Admins can own candidates and jobs within their own team.
-- Interview schedulers continue to be users assigned to an admin.
CREATE OR REPLACE FUNCTION cms_check_record_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Serialize ownership writes against concurrent changes to account roles or teams.
  PERFORM 1 FROM users o JOIN users a ON a.id = COALESCE(o.admin_id, o.id)
    WHERE o.id = NEW.owner_id AND a.role = 'ADMIN'
      AND (o.role = 'USER' OR (o.role = 'ADMIN' AND TG_TABLE_NAME IN ('candidates', 'jobs')))
    FOR SHARE OF o, a;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Choose a valid owner for this record. Candidates and jobs can belong to an admin or a user; interviews must belong to a user assigned to an admin.'
      USING ERRCODE = '23514', CONSTRAINT = 'records_owner_role';
  END IF;
  RETURN NEW;
END;
$$;
