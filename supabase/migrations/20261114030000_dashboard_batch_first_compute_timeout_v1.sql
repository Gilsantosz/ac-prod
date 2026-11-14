-- O primeiro cálculo do detalhe de alguns lotes grandes (histórico de ~20 dias)
-- passava de 20 s e era cancelado antes de entrar no cache; a tela tentava de novo
-- e falhava outra vez. Com 45 s o cálculo termina uma vez e passa a responder do
-- cache (milissegundos) até os dados do lote mudarem.
ALTER FUNCTION private.dashboard_external_completion_batch_v2(date,date,uuid) SET statement_timeout = '45s';
ALTER FUNCTION private.dashboard_external_completion_cached_v1(text,date,date,uuid) SET statement_timeout = '45s';
ALTER FUNCTION public.get_dashboard_external_completion_batch_v2(date,date,uuid) SET statement_timeout = '45s';

-- Marcador de release: mesma configuração esperada pelo gate do deploy.
DO $marker$
DECLARE src text; meta jsonb; patched jsonb;
BEGIN
 src:=pg_get_functiondef('public.get_dashboard_external_completion_release_v2()'::regprocedure);
 meta:=(regexp_match(src,'\$release_metadata\$(.*)\$release_metadata\$'))[1]::jsonb;
 SELECT jsonb_agg(CASE e->>'signature'
   WHEN 'private.dashboard_external_completion_batch_v2(date,date,uuid)'
     THEN e||'{"proconfig":["search_path=pg_catalog","statement_timeout=45s","plan_cache_mode=force_generic_plan","enable_nestloop=off"]}'::jsonb
   WHEN 'public.get_dashboard_external_completion_batch_v2(date,date,uuid)'
     THEN e||'{"proconfig":["search_path=pg_catalog","statement_timeout=45s"]}'::jsonb
   ELSE e END ORDER BY ord) INTO patched
 FROM jsonb_array_elements(meta) WITH ORDINALITY x(e,ord);
 src:=regexp_replace(src,'\$release_metadata\$.*\$release_metadata\$','$release_metadata$'||patched::text||'$release_metadata$');
 src:=replace(src,'''release_version'',''20261114_dashboard_revision_cache_v1'',''migration_version'',''20261114010000''',
   '''release_version'',''20261114_dashboard_first_compute_v1'',''migration_version'',''20261114030000''');
 IF position('20261114_dashboard_first_compute_v1' in src)=0 THEN RAISE EXCEPTION 'DASHBOARD_RELEASE_MARKER_SHAPE_CHANGED'; END IF;
 EXECUTE src;
END
$marker$;
