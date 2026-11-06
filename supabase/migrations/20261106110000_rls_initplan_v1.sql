-- RLS initplan: auth.uid()/auth.role() avaliados uma vez por consulta, não por linha. Mesma regra de acesso.
-- 13 políticas citadas em tests/consultation-cache/guards ficam para uma etapa própria.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=public,extensions;
ALTER POLICY ai_action_runs_authorized_read ON public.ai_action_runs USING (((user_id = (select auth.uid())) OR (get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text]))));
ALTER POLICY ai_action_runs_own_insert ON public.ai_action_runs WITH CHECK (((user_id = (select auth.uid())) AND has_ai_permission()));
ALTER POLICY ai_requests_insert ON public.ai_requests WITH CHECK (((user_id = (select auth.uid())) AND has_ai_permission()));
ALTER POLICY ai_requests_select ON public.ai_requests USING (((user_id = (select auth.uid())) OR (get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text]))));
ALTER POLICY ai_system_logs_insert ON public.ai_system_logs WITH CHECK ((user_id = (select auth.uid())));
ALTER POLICY ai_system_logs_select ON public.ai_system_logs USING (((get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text])) OR (user_id = (select auth.uid()))));
ALTER POLICY capacity_test_runs_admin_select ON public.capacity_test_runs USING ((EXISTS ( SELECT 1
   FROM profiles profile
  WHERE ((profile.id = (select auth.uid())) AND (profile.active IS TRUE) AND (profile.role = 'admin'::text)))));
ALTER POLICY cce_delete ON public.customer_cover_events USING ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = (select auth.uid())) AND (profiles.role = ANY (ARRAY['admin'::text, 'manager'::text]))))));
ALTER POLICY cce_insert ON public.customer_cover_events WITH CHECK ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = (select auth.uid())) AND ((profiles.role = ANY (ARRAY['admin'::text, 'manager'::text])) OR (profiles.permissions ? 'manage_packaging'::text))))));
ALTER POLICY daily_goals_operator_insert ON public.daily_goals WITH CHECK (((select auth.role()) = 'authenticated'::text));
ALTER POLICY daily_goals_read ON public.daily_goals USING (((select auth.role()) = 'authenticated'::text));
ALTER POLICY monthly_goals_read ON public.monthly_goals USING (((select auth.role()) = 'authenticated'::text));
ALTER POLICY policy_admin_access_attempts ON public.operator_access_attempts USING (((get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text])) OR ((( SELECT (profiles.permissions ->> 'manage_operators'::text)
   FROM profiles
  WHERE (profiles.id = (select auth.uid()))))::boolean = true)));
ALTER POLICY operator_cell_assignments_authorized_read ON public.operator_cell_assignments USING ((has_permission('view_operators'::text) OR has_permission('manage_operators'::text) OR (EXISTS ( SELECT 1
   FROM operators o
  WHERE ((o.id = operator_cell_assignments.operator_id) AND (o.profile_id = (select auth.uid())))))));
ALTER POLICY operator_machine_assignments_authorized_read ON public.operator_machine_assignments USING ((has_permission('view_operators'::text) OR has_permission('manage_operators'::text) OR (EXISTS ( SELECT 1
   FROM operators o
  WHERE ((o.id = operator_machine_assignments.operator_id) AND (o.profile_id = (select auth.uid())))))));
ALTER POLICY operators_authorized_read ON public.operators USING (((profile_id = (select auth.uid())) OR has_permission('view_operators'::text) OR has_permission('manage_operators'::text)));
ALTER POLICY packing_scans_delete ON public.packing_scans USING ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = (select auth.uid())) AND (profiles.role = ANY (ARRAY['admin'::text, 'manager'::text]))))));
ALTER POLICY packing_scans_insert ON public.packing_scans WITH CHECK ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = (select auth.uid())) AND ((profiles.role = ANY (ARRAY['admin'::text, 'manager'::text])) OR (profiles.permissions ? 'manage_packaging'::text))))));
ALTER POLICY packing_volume_items_delete ON public.packing_volume_items USING ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = (select auth.uid())) AND ((profiles.role = ANY (ARRAY['admin'::text, 'manager'::text])) OR (profiles.permissions ? 'manage_packaging'::text))))));
ALTER POLICY packing_volume_items_insert ON public.packing_volume_items WITH CHECK ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = (select auth.uid())) AND ((profiles.role = ANY (ARRAY['admin'::text, 'manager'::text])) OR (profiles.permissions ? 'manage_packaging'::text))))));
ALTER POLICY report_email_logs_select ON public.report_email_logs USING (((get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text])) OR (sent_by = (select auth.uid()))));
ALTER POLICY report_jobs_insert ON public.report_jobs WITH CHECK (((requested_by = (select auth.uid())) AND has_ai_permission()));
ALTER POLICY report_jobs_select ON public.report_jobs USING (((requested_by = (select auth.uid())) OR (get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text]))));
ALTER POLICY report_jobs_update ON public.report_jobs USING (((requested_by = (select auth.uid())) OR (get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text]))));
COMMIT;
