CREATE POLICY sector_read_boundary ON public.replacement_orders AS RESTRICTIVE FOR SELECT TO authenticated USING(((NOT ( SELECT private.sector_access_is_enforced() AS sector_access_is_enforced)) OR ( SELECT private.sector_is_admin() AS sector_is_admin) OR (lower(regexp_replace(btrim(origin_cell_name), '\s+'::text, ' '::text, 'g'::text)) IN ( SELECT private.sector_readable_cell_keys() AS sector_readable_cell_keys))));
CREATE OR REPLACE FUNCTION public.get_replacement_station_queue_v3(p_session_token text, p_device_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
declare
  v_access jsonb;
begin
  v_access := private.validate_replacement_operator_session_v2(p_session_token, p_device_id, true);
  if coalesce((v_access ->> 'success')::boolean, false) is not true then
    return v_access;
  end if;
  return public.get_replacement_station_queue_v2(p_session_token, p_device_id);
end;
$function$;

REVOKE ALL ON FUNCTION public.get_replacement_station_queue_v3(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_replacement_station_queue_v3(text,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_replacement_station_queue_v3(text,text) TO authenticated;
