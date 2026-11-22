-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261102011318 / nome leoflow_file_consultation_activate_5b42092. Registro histórico: NÃO reaplicar.

BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $activation$
DECLARE before_state jsonb;after_state jsonb;projection jsonb;slot integer;
BEGIN
 IF current_user<>'postgres' OR current_database()<>'postgres' THEN RAISE EXCEPTION 'FUNCTIONAL_ACTIVATION_OWNER_REQUIRED'; END IF;
 IF EXISTS(SELECT 1 FROM private.file_job_contract_journal_v1 WHERE name='production_functional_activation_5b42092') THEN RAISE EXCEPTION 'FUNCTIONAL_ACTIVATION_ALREADY_RECORDED_RECONCILE'; END IF;
 FOR slot IN 0..7 LOOP PERFORM pg_advisory_xact_lock(hashtextextended('file-job/global/'||slot,0)); END LOOP;
 IF EXISTS(SELECT 1 FROM private.file_jobs_v1 WHERE state NOT IN('completed','failed','conflict','stopped') OR lease_until IS NOT NULL) OR EXISTS(SELECT 1 FROM private.file_job_context_v1) THEN RAISE EXCEPTION 'FUNCTIONAL_ACTIVATION_DRAIN_REQUIRED'; END IF;
 IF NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'FUNCTIONAL_ACTIVATION_CONTRACT_DRIFT'; END IF;
 IF md5(pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure))<>'b6e49f74a100ee79e17614d60b568de6' OR md5(pg_get_functiondef('public.queue_external_packaging_preview_v1(uuid,text,text,jsonb)'::regprocedure))<>'e7b6016acbf2afeda399131b91212de1' THEN RAISE EXCEPTION 'FUNCTIONAL_ACTIVATION_FUNCTION_DRIFT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM private.file_job_settings_v1 WHERE singleton AND NOT external_enabled AND NOT pcp_enabled AND NOT consumer_enabled AND max_global=2 AND max_per_class=1) OR NOT EXISTS(SELECT 1 FROM private.consultation_paging_config_v2 WHERE id AND NOT enabled AND capture_enabled AND generation=1) OR to_regclass('private.consultation_cache_entries_v3') IS NOT NULL THEN RAISE EXCEPTION 'FUNCTIONAL_ACTIVATION_FLAGS_DRIFT'; END IF;
 SELECT jsonb_build_object('executor',(SELECT to_jsonb(s) FROM private.file_job_settings_v1 s WHERE singleton),'paging',(SELECT to_jsonb(c) FROM private.consultation_paging_config_v2 c WHERE id),'workers',(SELECT count(*) FROM cron.job WHERE jobname LIKE 'leoflow-file-jobs-v1-%'),'pieces',(SELECT count(*) FROM public.production_pieces),'database_bytes',pg_database_size(current_database()),'source_sha','5b42092cffeaf908b4267f556c810bdacb9a27de','installed_sql_source_sha','afc406536687873ab3ab1baac65feafa6941c205') INTO before_state;
 projection:=private.activate_consultation_paging_v2();
 PERFORM private.configure_file_job_executor_v1(true,true,true,2,1);
 IF NOT coalesce((projection->>'enabled')::boolean,false) OR (SELECT count(*) FROM cron.job WHERE jobname LIKE 'leoflow-file-jobs-v1-%' AND active)<>2 OR NOT EXISTS(SELECT 1 FROM private.file_job_settings_v1 WHERE singleton AND external_enabled AND pcp_enabled AND consumer_enabled AND max_global=2 AND max_per_class=1) OR NOT private.file_job_context_trusted_v1() OR NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'FUNCTIONAL_ACTIVATION_POSTFLIGHT'; END IF;
 SELECT jsonb_build_object('executor',(SELECT to_jsonb(s) FROM private.file_job_settings_v1 s WHERE singleton),'paging',(SELECT to_jsonb(c) FROM private.consultation_paging_config_v2 c WHERE id),'workers',(SELECT count(*) FROM cron.job WHERE jobname LIKE 'leoflow-file-jobs-v1-%' AND active),'source_sha','5b42092cffeaf908b4267f556c810bdacb9a27de','project_ref','uozuzdfvnufsjsonswag','current_plan_only',true,'synthetic_data_created',false,'cache_enabled',false) INTO after_state;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot,after_snapshot) VALUES('production_functional_activation_5b42092',before_state,after_state);
END $activation$;
COMMIT;
