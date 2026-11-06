-- Une políticas permissivas repetidas (mesma tabela, mesmos papéis) em uma por comando.
-- As originais ficam em private.policy_merge_backup_20261106; o rollback as recria de lá.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=public,extensions;
CREATE TABLE private.policy_merge_backup_20261106 AS
 SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check,now() AS saved_at
 FROM pg_policies
 WHERE schemaname='public' AND permissive='PERMISSIVE' AND tablename = ANY (ARRAY['backup_policies','cells','daily_goals','email_recipient_group_members','email_recipient_groups','flow_exceptions','monthly_goals','pcp_import_rows','pcp_integration_settings','pcp_mapping_profiles','pcp_order_load_assignments','production_daily_goals','production_search_index','promob_import_batches','promob_integrations','reader_devices','report_recipients','report_schedule_recipients','report_schedule_runs','report_schedules','report_templates','route_template_steps','route_templates','routing_steps','workday_calendar','production_machines']);
ALTER TABLE private.policy_merge_backup_20261106 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.policy_merge_backup_20261106 FROM PUBLIC, anon, authenticated;
DO $merge$
DECLARE stmt text; creates text[];
BEGIN
 -- Só une políticas que valem para o mesmo conjunto de papéis (OU entre políticas permissivas = mesmo acesso).
 IF EXISTS (SELECT 1 FROM private.policy_merge_backup_20261106 WHERE tablename<>'production_machines' GROUP BY tablename HAVING count(DISTINCT roles::text)>1) THEN
  RAISE EXCEPTION 'Papéis diferentes na mesma tabela; união interrompida.';
 END IF;
 WITH p AS (SELECT * FROM private.policy_merge_backup_20261106 WHERE tablename<>'production_machines'),
 cmds AS (SELECT unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) c),
 agg AS (SELECT p.tablename t, cmds.c, min(array_to_string(p.roles, ', ')) r,
   CASE WHEN cmds.c IN ('SELECT','UPDATE','DELETE') THEN CASE WHEN bool_or(p.qual='true') THEN 'true' ELSE string_agg('('||p.qual||')',' OR ' ORDER BY p.policyname) END END u,
   CASE WHEN cmds.c IN ('INSERT','UPDATE') THEN CASE WHEN bool_or(coalesce(p.with_check,p.qual)='true') THEN 'true' ELSE string_agg('('||coalesce(p.with_check,p.qual)||')',' OR ' ORDER BY p.policyname) END END ch
   FROM p JOIN cmds ON p.cmd=cmds.c OR p.cmd='ALL' GROUP BY p.tablename, cmds.c)
 SELECT array_agg(format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR %s TO %s%s%s', t||'_'||lower(c), t, c, r,
   CASE WHEN u IS NOT NULL THEN ' USING ('||u||')' ELSE '' END, CASE WHEN ch IS NOT NULL THEN ' WITH CHECK ('||ch||')' ELSE '' END)
   ORDER BY t, array_position(ARRAY['SELECT','INSERT','UPDATE','DELETE'],c)) INTO creates FROM agg;
 FOR stmt IN SELECT format('DROP POLICY %I ON public.%I', policyname, tablename) FROM private.policy_merge_backup_20261106 WHERE tablename<>'production_machines' LOOP
  EXECUTE stmt;
 END LOOP;
 FOREACH stmt IN ARRAY creates LOOP EXECUTE stmt; END LOOP;
END $merge$;
-- production_machines: a leitura já é "true" para anon e authenticated; a política de escrita deixa de cobrir SELECT.
DROP POLICY production_machines_write ON public.production_machines;
CREATE POLICY production_machines_insert ON public.production_machines AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text])));
CREATE POLICY production_machines_update ON public.production_machines AS PERMISSIVE FOR UPDATE TO authenticated USING ((get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text]))) WITH CHECK ((get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text])));
CREATE POLICY production_machines_delete ON public.production_machines AS PERMISSIVE FOR DELETE TO authenticated USING ((get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text])));
COMMIT;
