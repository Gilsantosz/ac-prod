-- Reverte o marcador de release para as funções originais (usar junto com o
-- rollback 20261114010000).
DO $marker$
DECLARE src text; meta jsonb; patched jsonb;
BEGIN
 src:=pg_get_functiondef('public.get_dashboard_external_completion_release_v2()'::regprocedure);
 meta:=(regexp_match(src,'\$release_metadata\$(.*)\$release_metadata\$'))[1]::jsonb;
 SELECT jsonb_agg(CASE e->>'signature'
   WHEN 'private.dashboard_external_completion_manifest_v2(date,date)'
     THEN e||'{"body_md5":"382d3d02d1414486f83f5f40d0d0b5ef"}'::jsonb
   WHEN 'public.get_dashboard_external_completion_batch_v2(date,date,uuid)'
     THEN e||'{"body_md5":"e3c523e2d09e10f15beed92ff83653bc","language":"sql","provolatile":"s"}'::jsonb
   WHEN 'public.get_dashboard_external_completion_manifest_v2(date,date)'
     THEN e||'{"body_md5":"b2442c268399a4f4121f6ef44d96ecf2","language":"sql","provolatile":"s"}'::jsonb
   ELSE e END ORDER BY ord) INTO patched
 FROM jsonb_array_elements(meta) WITH ORDINALITY x(e,ord);
 src:=regexp_replace(src,'\$release_metadata\$.*\$release_metadata\$','$release_metadata$'||patched::text||'$release_metadata$');
 src:=replace(src,'''release_version'',''20261114_dashboard_revision_cache_v1'',''migration_version'',''20261114010000''',
   '''release_version'',''20261107_dashboard_batch_hash_joins_v1'',''migration_version'',''20261107233000''');
 EXECUTE src;
END
$marker$;
-- Restaurar também tests/import-read-snapshot/release-contract.json para
-- migration 20261107233000 / markerBody b4c36e49d0f965f44ce28608055e8078.
