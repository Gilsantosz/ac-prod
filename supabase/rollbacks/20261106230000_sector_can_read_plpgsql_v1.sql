-- Desfaz 20261106230000: volta sector_can_read para a definição SQL original e a
-- prova das consultas para o md5/linguagem originais.
DO $rollback$
DECLARE
  fn regprocedure := 'private.sector_can_read(uuid)'::regprocedure;
  proof regprocedure := 'private.consultation_piece_workspace_proven_v2()'::regprocedure;
  cur_md5 text; d text;
BEGIN
  IF (SELECT l.lanname FROM pg_proc p JOIN pg_language l ON l.oid=p.prolang WHERE p.oid=fn)='sql' THEN RETURN; END IF;
  SELECT md5(prosrc) INTO cur_md5 FROM pg_proc WHERE oid=fn;
  CREATE OR REPLACE FUNCTION private.sector_can_read(p_sector_id uuid)
   RETURNS boolean
   LANGUAGE sql
   STABLE SECURITY DEFINER
   SET search_path TO 'pg_catalog'
  AS $body$
  WITH actor AS MATERIALIZED (
    SELECT p.id,p.active,p.role FROM public.profiles p
    WHERE p.id=(SELECT private.file_job_actor_v1())
  )
  SELECT coalesce((SELECT a.active IS TRUE AND a.role='admin' FROM actor a),false)
    OR EXISTS (
      SELECT 1 FROM public.sector_profiles grant_row
      JOIN public.sectors s ON s.id=grant_row.sector_id AND s.active
      JOIN actor a ON a.id=grant_row.profile_id AND a.active IS TRUE
      WHERE s.id=p_sector_id
    );
$body$;
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=fn) <> 'c7d62a202e7d73cb408fe3380ceb2699' THEN
    RAISE EXCEPTION 'SECTOR_CAN_READ_ROLLBACK_SOURCE_MISMATCH';
  END IF;
  d := pg_get_functiondef(proof);
  d := replace(d, '(''private.sector_can_read(uuid)'','''||cur_md5||''',''postgres'',true,''s'',ARRAY[''search_path=pg_catalog'']::text[],''{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'',''plpgsql'')',
                  '(''private.sector_can_read(uuid)'',''c7d62a202e7d73cb408fe3380ceb2699'',''postgres'',true,''s'',ARRAY[''search_path=pg_catalog'']::text[],''{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'',''sql'')');
  EXECUTE d;
END
$rollback$;
