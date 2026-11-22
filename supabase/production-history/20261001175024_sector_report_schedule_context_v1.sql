-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261001175024 / nome sector_report_schedule_context_v1. Registro histórico: NÃO reaplicar.

BEGIN;
CREATE OR REPLACE FUNCTION private.ws_report_schedule_context(p_schedule_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE selected uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED' USING errcode='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.report_schedules WHERE id=p_schedule_id) THEN RAISE EXCEPTION 'REPORT_SCHEDULE_NOT_FOUND' USING errcode='P0002'; END IF;
 SELECT sector_id INTO selected FROM private.ws_ownership WHERE relation_name='report_schedules' AND resource_id=p_schedule_id::text;
 IF selected IS NULL THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.sectors WHERE id=selected AND active IS TRUE) THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501'; END IF;
 RETURN jsonb_build_object('id',selected,'active',true,'scopedRelations',(SELECT jsonb_agg(relation_name ORDER BY relation_name) FROM private.ws_relations WHERE kind<>'c'));
END; $f$;
CREATE OR REPLACE FUNCTION public.get_report_schedule_workspace_v1(p_schedule_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$ SELECT private.ws_report_schedule_context(p_schedule_id); $f$;
REVOKE ALL ON FUNCTION private.ws_report_schedule_context(uuid),public.get_report_schedule_workspace_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.ws_report_schedule_context(uuid),public.get_report_schedule_workspace_v1(uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
