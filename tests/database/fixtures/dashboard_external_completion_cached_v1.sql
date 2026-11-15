-- Definição de produção (14/11/2026, md5 do pg_get_functiondef bd64a0a6fe744337069ba3bc88cc37e8)
-- de private.dashboard_external_completion_cached_v1, criada por
-- supabase/migrations/20261114010000_dashboard_cache_collection_snapshot_indexes_v1.sql
-- e 20261114030000_dashboard_batch_first_compute_timeout_v1.sql.
CREATE OR REPLACE FUNCTION private.dashboard_external_completion_cached_v1(p_kind text, p_from date, p_to date, p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '45s'
AS $function$
DECLARE selected uuid; batches uuid[]; actor text; tok text; k text; hit jsonb; result jsonb;
BEGIN
 IF p_kind NOT IN ('manifest','batch') THEN RAISE EXCEPTION 'DASHBOARD_CACHE_KIND_INVALID' USING errcode='22023'; END IF;
 selected:=private.dashboard_external_completion_selected_v1();
 IF p_from IS NULL OR p_to IS NULL OR p_to<p_from OR p_to-p_from>3660
    OR NOT coalesce(private.consultation_paging_enabled_v2(),false) THEN
  RETURN CASE p_kind WHEN 'manifest' THEN private.dashboard_external_completion_manifest_v2(p_from,p_to)
    ELSE private.dashboard_external_completion_batch_v2(p_from,p_to,p_batch_id) END;
 END IF;
 IF p_kind='manifest' THEN
  batches:=ARRAY(SELECT DISTINCT imported.batch_id FROM private.external_packaging_imports imported
   WHERE imported.sector_id=selected AND (
    (imported.source_kind='official_csv' AND imported.state='completed'
     AND imported.completed_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
     AND imported.completed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))
    OR (imported.source_kind='admin_confirmation' AND imported.confirmed_at IS NOT NULL
     AND imported.state IN('applying','stopped','completed')
     AND EXISTS(SELECT 1 FROM private.external_packaging_decisions applied
      WHERE applied.import_id=imported.id AND applied.processed AND applied.action='complete'
       AND applied.result='externally_completed'
       AND applied.processed_at >= (p_from::timestamp AT TIME ZONE 'America/Sao_Paulo')
       AND applied.processed_at < ((p_to+1)::timestamp AT TIME ZONE 'America/Sao_Paulo'))))
   ORDER BY 1);
 ELSE
  batches:=ARRAY[p_batch_id];
 END IF;
 SELECT jsonb_build_object('id',p.id,'active',p.active,'role',p.role,'permissions',p.permissions,
   'permission_version',to_jsonb(p)->'permission_version')::text INTO actor
 FROM public.profiles p WHERE p.id=auth.uid();
 tok:=md5(concat_ws('|',actor,private.dashboard_external_completion_revision_v1(batches)));
 k:=md5(concat_ws('|',p_kind,selected,auth.uid(),p_from,p_to,p_batch_id));
 SELECT cached.payload INTO hit FROM private.dashboard_external_completion_cache_v1 cached
 WHERE cached.cache_key=k AND cached.token=tok AND cached.computed_at > clock_timestamp()-interval '15 minutes';
 IF hit IS NOT NULL THEN RETURN hit; END IF;
 result:=CASE p_kind WHEN 'manifest' THEN private.dashboard_external_completion_manifest_v2(p_from,p_to)
   ELSE private.dashboard_external_completion_batch_v2(p_from,p_to,p_batch_id) END;
 IF result IS NOT NULL THEN
  INSERT INTO private.dashboard_external_completion_cache_v1 AS cached(cache_key,token,payload,computed_at)
  VALUES(k,tok,result,clock_timestamp())
  ON CONFLICT(cache_key) DO UPDATE SET token=excluded.token,payload=excluded.payload,computed_at=excluded.computed_at;
  DELETE FROM private.dashboard_external_completion_cache_v1 old
  WHERE old.ctid IN (SELECT x.ctid FROM private.dashboard_external_completion_cache_v1 x
    WHERE x.computed_at < clock_timestamp()-interval '2 days' LIMIT 200);
 END IF;
 RETURN result;
END
$function$;
