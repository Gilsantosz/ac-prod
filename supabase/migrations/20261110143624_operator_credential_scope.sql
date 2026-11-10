-- The administrator's personal People-team filter is a viewing preference.
-- Operator administration still requires a real membership in the selected
-- sector and the existing manage_operators/manage_hr_records permissions.
-- Supervisor team restrictions and all People/vacation readers are unchanged.
CREATE OR REPLACE FUNCTION private.hr_operator_employee_access_v1(p_employee uuid, p_sector uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO pg_catalog
AS $function$
 SELECT private.hr_employee_in_sector(p_employee,p_sector)
  AND (private.hr_can_manage_supervisors(p_sector)
       OR private.hr_supervised_employee_in_sector(p_employee,p_sector));
$function$;
REVOKE ALL ON FUNCTION private.hr_operator_employee_access_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

DO $migration$
DECLARE target regprocedure; definition text; expected text;
BEGIN
 FOR target,expected IN SELECT * FROM (VALUES
  ('private.hr_link_operator(uuid,jsonb,uuid,integer,uuid)'::regprocedure,'8e31dc8cccd642a1c57368f3d6685528'),
  ('private.hr_operator_candidates()'::regprocedure,'b5ecdf655d415a93f0f49856649c0026')
 ) AS functions(identity,hash)
 LOOP
  definition:=pg_get_functiondef(target);
  IF md5(definition)<>expected THEN RAISE EXCEPTION 'OPERATOR_CREDENTIAL_SCOPE_DRIFT: %',target; END IF;
  EXECUTE replace(definition,'private.hr_supervised_employee_in_sector(', 'private.hr_operator_employee_access_v1(');
 END LOOP;
END $migration$;

