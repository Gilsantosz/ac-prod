-- Group consecutive row parts into one HTTP round trip. The existing
-- per-part RPC still owns authorization, size checks and replay protection.
CREATE FUNCTION public.stage_pcp_file_job_rows_batch_v1(
  p_job_id uuid, p_first_part integer, p_parts jsonb
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
DECLARE
  part jsonb;
  part_number integer := p_first_part;
  receipt jsonb;
BEGIN
  IF jsonb_typeof(p_parts) IS DISTINCT FROM 'array' OR p_first_part IS NULL
    OR p_first_part NOT BETWEEN 0 AND 2147483639 THEN
    RAISE EXCEPTION 'Sequência de blocos inválida.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_parts) NOT BETWEEN 1 AND 8 THEN
    RAISE EXCEPTION 'Envie de um a oito blocos de composição.' USING ERRCODE = '22023';
  END IF;

  FOR part IN SELECT value FROM jsonb_array_elements(p_parts) LOOP
    receipt := public.stage_pcp_file_job_part_v1(p_job_id, 'rows', part_number, NULL, part);
    part_number := part_number + 1;
  END LOOP;
  RETURN receipt;
END;
$function$;

REVOKE ALL ON FUNCTION public.stage_pcp_file_job_rows_batch_v1(uuid, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stage_pcp_file_job_rows_batch_v1(uuid, integer, jsonb) TO authenticated;
