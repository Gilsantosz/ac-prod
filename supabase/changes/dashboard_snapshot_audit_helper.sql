-- Pure derivation only. No catalog, authorization, ownership or live parent lookup.
CREATE FUNCTION private.external_completion_audit_projection_v1(
 p_piece_id uuid,p_route_prefix text[],p_before jsonb,p_after jsonb)
 RETURNS TABLE(audit_valid boolean,before_lot_text text,after_lot_text text,
  before_batch_text text,after_batch_text text,before_steps text[],after_steps text[])
 LANGUAGE sql IMMUTABLE PARALLEL SAFE CALLED ON NULL INPUT
 ROWS 1
 SET search_path TO 'pg_catalog'
AS $audit_projection$
 SELECT
  coalesce(jsonb_typeof(p_before->'completed_steps'),'null')='array'
   AND coalesce(jsonb_typeof(p_after->'completed_steps'),'null')='array'
   AND p_before->>'id'=p_piece_id::text AND p_after->>'id'=p_piece_id::text
   AND coalesce(jsonb_typeof(p_before->'route_steps'),'null')='array'
   AND coalesce(p_before->'route_steps','null'::jsonb)=coalesce(p_after->'route_steps','null'::jsonb)
   AND cardinality(p_route_prefix)>0
   AND p_route_prefix=ARRAY(
    SELECT step FROM jsonb_array_elements_text(
     CASE WHEN jsonb_typeof(p_before->'route_steps')='array'
      THEN p_before->'route_steps' ELSE '[]'::jsonb END)
      WITH ORDINALITY route(step,ord)
    WHERE ord<=cardinality(p_route_prefix) ORDER BY ord),
  p_before->>'lot_id',p_after->>'lot_id',
  p_before->>'pcp_import_batch_id',p_after->>'pcp_import_batch_id',
  ARRAY(SELECT step FROM jsonb_array_elements_text(
   CASE WHEN jsonb_typeof(p_before->'completed_steps')='array'
    THEN p_before->'completed_steps' ELSE '[]'::jsonb END)
    WITH ORDINALITY completed(step,ord) ORDER BY ord),
  ARRAY(SELECT step FROM jsonb_array_elements_text(
   CASE WHEN jsonb_typeof(p_after->'completed_steps')='array'
    THEN p_after->'completed_steps' ELSE '[]'::jsonb END)
    WITH ORDINALITY completed(step,ord) ORDER BY ord)
$audit_projection$;
ALTER FUNCTION private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb) OWNER TO postgres;
REVOKE ALL ON FUNCTION private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
