-- Delimit the effective-piece read by its existing key, preserving the same
-- invoker view, completed-step NULL handling and all progress calculations.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
DO $pcp_progress_point$
DECLARE
  identity regprocedure := to_regprocedure('public.refresh_pcp_batch_progress(uuid)');
  proc pg_catalog.pg_proc%ROWTYPE;
  before_metadata jsonb;
  source text;
  target_body text;
  old_join text := $old_join$    LEFT JOIN LATERAL (
      SELECT candidate.completed_steps FROM sector_workspace.production_pieces candidate
      WHERE candidate.id=accounting.effective_piece_id
      OFFSET 0
    ) effective ON true$old_join$;
  new_join text := $new_join$    LEFT JOIN sector_workspace.production_pieces effective ON effective.id=accounting.effective_piece_id$new_join$;
BEGIN
  IF identity IS NULL THEN RAISE EXCEPTION 'PCP_PROGRESS_POINT_FUNCTION_MISSING'; END IF;
  SELECT * INTO STRICT proc FROM pg_catalog.pg_proc WHERE oid=identity;
  IF proc.proowner<>'postgres'::regrole
    OR proc.proacl::text IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres}'
    OR proc.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, public, extensions, pg_temp']::text[]
    OR NOT proc.prosecdef OR proc.provolatile<>'v' OR proc.proparallel<>'u'
    OR proc.proisstrict OR proc.proretset OR proc.prokind<>'f' OR proc.pronargs<>1
    OR proc.prorettype<>'jsonb'::regtype OR proc.proargnames IS DISTINCT FROM ARRAY['p_batch_id']::text[]
    OR proc.prolang<>(SELECT oid FROM pg_catalog.pg_language WHERE lanname='plpgsql') THEN
    RAISE EXCEPTION 'PCP_PROGRESS_POINT_METADATA_DRIFT';
  END IF;
  IF md5(proc.prosrc)='f737d3d37ec85c669c3bbd7cb81c773f' THEN RETURN; END IF;
  IF md5(proc.prosrc)<>'ac5b9d4ae7a9f091f53c9b6328fce87a' THEN RAISE EXCEPTION 'PCP_PROGRESS_POINT_SOURCE_DRIFT'; END IF;
  IF (length(proc.prosrc)-length(replace(proc.prosrc,old_join,'')))<>length(old_join) THEN
    RAISE EXCEPTION 'PCP_PROGRESS_POINT_JOIN_ANCHOR_DRIFT';
  END IF;
  target_body := pg_catalog.replace(proc.prosrc,old_join,new_join);
  IF md5(target_body)<>'f737d3d37ec85c669c3bbd7cb81c773f' THEN RAISE EXCEPTION 'PCP_PROGRESS_POINT_TARGET_DRIFT'; END IF;
  SELECT to_jsonb(p)-'prosrc' INTO before_metadata FROM pg_catalog.pg_proc p WHERE p.oid=identity;
  source := pg_get_functiondef(identity);
  IF strpos(source,'$function$'||proc.prosrc||'$function$')=0 THEN
    RAISE EXCEPTION 'PCP_PROGRESS_POINT_DEFINITION_DRIFT';
  END IF;
  EXECUTE pg_catalog.replace(source,'$function$'||proc.prosrc||'$function$',
    '$function$'||target_body||'$function$');
  IF (SELECT md5(p.prosrc) IS DISTINCT FROM 'f737d3d37ec85c669c3bbd7cb81c773f' OR
    (to_jsonb(p)-'prosrc') IS DISTINCT FROM before_metadata FROM pg_catalog.pg_proc p WHERE p.oid=identity) THEN
    RAISE EXCEPTION 'PCP_PROGRESS_POINT_INSTALLATION_DRIFT';
  END IF;
END;
$pcp_progress_point$;
COMMIT;
