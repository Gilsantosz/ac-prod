-- Revert only an unused installation; real administrator evidence requires roll-forward.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
DO $admin_rollback$
DECLARE journal jsonb; item jsonb; target regprocedure;
BEGIN
 SELECT payload INTO journal FROM private.admin_batch_completion_rollout_v1 WHERE phase='foundation';
 IF NOT FOUND THEN RAISE EXCEPTION 'ADMIN_COMPLETION_ROLLBACK_SNAPSHOT_MISSING'; END IF;
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE source_kind='admin_confirmation')
  OR EXISTS(SELECT 1 FROM public.promob_import_batches WHERE production_closed_at IS NOT NULL OR production_closure_pending) THEN
  RAISE EXCEPTION 'ADMIN_COMPLETION_EVIDENCE_EXISTS_REQUIRES_FORWARD'; END IF;
 IF (SELECT jsonb_agg(jsonb_build_object('name',n.nspname||'.'||c.relname,'owner',pg_get_userbyid(c.relowner),'kind',c.relkind,'acl',c.relacl,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'options',c.reloptions,'view',CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid,true) END,'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'acl',a.attacl,'type',format_type(a.atttypid,a.atttypmod),'null',a.attnotnull,'generated',a.attgenerated,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),'constraints',(SELECT jsonb_agg(jsonb_build_object('name',con.conname,'type',con.contype,'validated',con.convalidated,'def',pg_get_constraintdef(con.oid,true)) ORDER BY con.conname) FROM pg_constraint con WHERE con.conrelid=c.oid),'policies',(SELECT jsonb_agg(to_jsonb(p)-'oid' ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid),'triggers',(SELECT jsonb_agg(jsonb_build_object('name',t.tgname,'enabled',t.tgenabled,'def',pg_get_triggerdef(t.oid,true)) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal)) ORDER BY n.nspname,c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname||'.'||c.relname=ANY('{private.admin_batch_completion_rollout_v1,private.admin_batch_completion_changes,private.admin_batch_completion_context,private.external_packaging_official_imports,public.active_traceability_lots,public.active_traceability_pieces,sector_workspace.promob_import_batches,private.external_packaging_imports,public.promob_import_batches}'::text[])) IS DISTINCT FROM journal->'relation_contract' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_ROLLBACK_RELATION_DRIFT'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(journal->'after_functions') LOOP
  IF (SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(item->>'identity')) IS DISTINCT FROM item->'metadata' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_ROLLBACK_FUNCTION_DRIFT'; END IF;
 END LOOP;
 IF to_regprocedure('private.dashboard_external_completion_metrics_v1(date,date)') IS NOT NULL AND (SELECT md5(prosrc) FROM pg_proc WHERE oid=to_regprocedure('private.dashboard_external_completion_metrics_v1(date,date)')) IS DISTINCT FROM 'ce0f29d113797d32397756e9349cf6ab' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_ROLLBACK_METRICS_FIRST'; END IF;
 IF EXISTS(SELECT 1 FROM private.admin_batch_completion_rollout_v1 WHERE phase='jobs') THEN RAISE EXCEPTION 'ADMIN_COMPLETION_ROLLBACK_JOBS_FIRST'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(journal->'before_functions') LOOP EXECUTE item->>'definition'; IF (SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(item->>'identity')) IS DISTINCT FROM item->'metadata' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_RESTORE_METADATA_FAILED'; END IF; END LOOP;
 DROP VIEW public.active_traceability_pieces; DROP VIEW public.active_traceability_lots; DROP VIEW private.external_packaging_official_imports;
 DROP TRIGGER admin_batch_completion_origin_guard ON private.external_packaging_imports; DROP TRIGGER admin_batch_completion_fields_guard ON public.promob_import_batches;
 DROP TRIGGER admin_batch_closed_lifecycle_guard ON public.production_pieces;
 DROP TRIGGER admin_batch_closed_lifecycle_guard ON public.production_lots;
 DROP TRIGGER admin_batch_closed_lifecycle_guard ON public.production_stage_readings;
 DROP TRIGGER admin_batch_closed_lifecycle_guard ON public.replacement_orders;
 DROP TRIGGER admin_batch_closed_lifecycle_guard ON public.rework_orders;
 DROP TRIGGER admin_batch_closed_lifecycle_guard ON public.quality_nonconformities;
 DROP TRIGGER admin_batch_closed_lifecycle_guard ON public.quality_actions;
 FOR item IN SELECT value FROM jsonb_array_elements(journal->'after_functions') WHERE (value->>'new')::boolean ORDER BY value->>'identity' DESC LOOP EXECUTE format('DROP FUNCTION %s',to_regprocedure(item->>'identity')); END LOOP;
 DROP VIEW sector_workspace.promob_import_batches; EXECUTE 'CREATE VIEW sector_workspace.promob_import_batches WITH(security_barrier=true,security_invoker=true) AS '||(journal->>'before_batch_view'); GRANT SELECT ON sector_workspace.promob_import_batches TO authenticated,service_role;
 DROP TABLE private.admin_batch_completion_changes; DROP TABLE private.admin_batch_completion_context;
 ALTER TABLE public.promob_import_batches DROP COLUMN production_archived,DROP COLUMN production_closure_pending,DROP COLUMN production_closed_reason,DROP COLUMN production_closed_by,DROP COLUMN production_closed_at;
 ALTER TABLE private.external_packaging_imports DROP CONSTRAINT external_packaging_imports_source_kind_check,DROP COLUMN admin_declaration,DROP COLUMN admin_reason,DROP COLUMN source_kind;
 DROP TABLE private.admin_batch_completion_rollout_v1;
END;
$admin_rollback$;
NOTIFY pgrst,'reload schema';
COMMIT;
