DO $rollback$
DECLARE target regprocedure; definition text; restored text; expected text;
BEGIN
 FOR target,expected IN SELECT * FROM (VALUES
  ('private.hr_link_operator(uuid,jsonb,uuid,integer,uuid)'::regprocedure,'8e31dc8cccd642a1c57368f3d6685528'),
  ('private.hr_operator_candidates()'::regprocedure,'b5ecdf655d415a93f0f49856649c0026')
 ) AS functions(identity,hash)
 LOOP
  definition:=pg_get_functiondef(target);
  restored:=replace(definition,'private.hr_operator_employee_access_v1(', 'private.hr_supervised_employee_in_sector(');
  IF md5(restored)<>expected THEN RAISE EXCEPTION 'OPERATOR_CREDENTIAL_ROLLBACK_DRIFT: %',target; END IF;
  EXECUTE restored;
 END LOOP;
END $rollback$;
DROP FUNCTION private.hr_operator_employee_access_v1(uuid,uuid);
