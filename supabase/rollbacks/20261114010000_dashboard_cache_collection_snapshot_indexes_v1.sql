-- Reverte 20261114010000: funções originais do Painel (salvas na migração),
-- sem cache, sem gatilhos extras de revisão, sem renovação agendada da coleta,
-- sem reserva do diagnóstico de alertas; índices duplicados recriados.
DO $restore$
DECLARE def text;
BEGIN
 FOR def IN SELECT definition FROM private.function_definition_backups_v1 WHERE migration='20261114010000' LOOP
   EXECUTE def;
 END LOOP;
END
$restore$;
REVOKE EXECUTE ON FUNCTION public.get_dashboard_external_completion_manifest_v2(date,date) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_dashboard_external_completion_batch_v2(date,date,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_dashboard_external_completion_manifest_v2(date,date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_dashboard_external_completion_batch_v2(date,date,uuid) TO authenticated;

DO $triggers$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['private.external_packaging_evidence','private.external_completion_decision_projections',
   'public.pcp_import_rows','public.pcp_piece_images','public.lot_step_events','public.routing_steps'] LOOP
   EXECUTE format('DROP TRIGGER IF EXISTS external_completion_revision_insert_v1 ON %s', t);
   EXECUTE format('DROP TRIGGER IF EXISTS external_completion_revision_update_v1 ON %s', t);
   EXECUTE format('DROP TRIGGER IF EXISTS external_completion_revision_delete_v1 ON %s', t);
 END LOOP;
 PERFORM cron.unschedule(jobid) FROM cron.job WHERE jobname='refresh-stale-collection-snapshots-v1';
END
$triggers$;

DROP FUNCTION IF EXISTS private.bump_external_completion_sources_v1();
DROP FUNCTION IF EXISTS private.dashboard_external_completion_cached_v1(text,date,date,uuid);
DROP FUNCTION IF EXISTS private.dashboard_external_completion_selected_v1();
DROP FUNCTION IF EXISTS private.dashboard_external_completion_revision_v1(uuid[]);
DROP FUNCTION IF EXISTS private.refresh_stale_collection_batch_snapshots_v1(integer);
DROP FUNCTION IF EXISTS public.claim_mes_alert_diagnostic_v1(integer);
DROP TABLE IF EXISTS private.dashboard_external_completion_cache_v1;
DROP TABLE IF EXISTS private.mes_alert_diagnostic_claims_v1;

CREATE INDEX IF NOT EXISTS idx_prod_tags_lookup ON public.production_tags USING btree (tag_value) WHERE (active = true);
CREATE INDEX IF NOT EXISTS idx_production_pieces_piece_uid ON public.production_pieces USING btree (piece_uid);
CREATE INDEX IF NOT EXISTS idx_production_pieces_traceability_code ON public.production_pieces USING btree (traceability_code);
-- Os índices novos de chave estrangeira são inofensivos e permanecem.
