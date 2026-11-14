-- Marcador de release do Painel (conferido no deploy por
-- scripts/assertDashboardAuditBatchRelease.mjs): passa a esperar o resumo com
-- assinatura por revisão e os wrappers públicos com cache (20261114010000).
DO $marker$
DECLARE src text; meta jsonb; patched jsonb;
BEGIN
 src:=pg_get_functiondef('public.get_dashboard_external_completion_release_v2()'::regprocedure);
 meta:=(regexp_match(src,'\$release_metadata\$(.*)\$release_metadata\$'))[1]::jsonb;
 SELECT jsonb_agg(CASE e->>'signature'
   WHEN 'private.dashboard_external_completion_manifest_v2(date,date)'
     THEN e||'{"body_md5":"0e8cd512c90919e398fb209498294b2b"}'::jsonb
   WHEN 'public.get_dashboard_external_completion_batch_v2(date,date,uuid)'
     THEN e||'{"body_md5":"b4ecd2ba496263e33c5b431a06e210dc","language":"plpgsql","provolatile":"v"}'::jsonb
   WHEN 'public.get_dashboard_external_completion_manifest_v2(date,date)'
     THEN e||'{"body_md5":"6483fdce3ffc148c8e96b06063a2d416","language":"plpgsql","provolatile":"v"}'::jsonb
   ELSE e END ORDER BY ord) INTO patched
 FROM jsonb_array_elements(meta) WITH ORDINALITY x(e,ord);
 src:=regexp_replace(src,'\$release_metadata\$.*\$release_metadata\$','$release_metadata$'||patched::text||'$release_metadata$');
 src:=replace(src,'''release_version'',''20261107_dashboard_batch_hash_joins_v1'',''migration_version'',''20261107233000''',
   '''release_version'',''20261114_dashboard_revision_cache_v1'',''migration_version'',''20261114010000''');
 IF position('20261114_dashboard_revision_cache_v1' in src)=0 THEN RAISE EXCEPTION 'DASHBOARD_RELEASE_MARKER_SHAPE_CHANGED'; END IF;
 EXECUTE src;
END
$marker$;
