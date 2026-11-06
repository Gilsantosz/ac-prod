-- RLS initplan, etapa 2: as 13 políticas restantes. Mesma regra de acesso.
-- Remove 3 índices duplicados (mesma coluna, nenhum sustenta restrição); os equivalentes ficam.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=public,extensions;
ALTER POLICY cc_delete ON public.customer_covers USING ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = (select auth.uid())) AND (profiles.role = ANY (ARRAY['admin'::text, 'manager'::text]))))));
ALTER POLICY cc_insert ON public.customer_covers WITH CHECK ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = (select auth.uid())) AND ((profiles.role = ANY (ARRAY['admin'::text, 'manager'::text])) OR (profiles.permissions ? 'manage_packaging'::text) OR (profiles.permissions ? 'manage_pcp'::text))))));
ALTER POLICY occurrences_delete ON public.occurrences USING ((((select auth.uid()) = created_by) OR (get_my_role() = 'admin'::text)));
ALTER POLICY occurrences_insert ON public.occurrences WITH CHECK ((((select auth.uid()) = created_by) OR (get_my_role() = 'admin'::text)));
ALTER POLICY occurrences_update ON public.occurrences USING ((((select auth.uid()) = created_by) OR (get_my_role() = 'admin'::text)));
ALTER POLICY packing_volumes_delete ON public.packing_volumes USING ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = (select auth.uid())) AND (profiles.role = ANY (ARRAY['admin'::text, 'manager'::text]))))));
ALTER POLICY packing_volumes_insert ON public.packing_volumes WITH CHECK ((EXISTS ( SELECT 1
   FROM profiles
  WHERE ((profiles.id = (select auth.uid())) AND ((profiles.role = ANY (ARRAY['admin'::text, 'manager'::text])) OR (profiles.permissions ? 'manage_packaging'::text))))));
ALTER POLICY production_entries_scoped_insert ON public.production_entries WITH CHECK ((profile_can_access_cell(cell) AND (has_permission('register_production'::text) OR has_permission('register_manual_production'::text) OR has_permission('traceability_collect'::text)) AND ((created_by = (select auth.uid())) OR (get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text])))));
ALTER POLICY profiles_self_read ON public.profiles USING ((id = (select auth.uid())));
ALTER POLICY profiles_self_update ON public.profiles USING ((id = (select auth.uid())));
ALTER POLICY report_schedules_own_manual_delete ON public.report_schedules USING (((created_by = (select auth.uid())) AND (enabled = false) AND (source_page = ANY (ARRAY['ai_manual_rich_report'::text, 'daily_summary_manual'::text])) AND ((get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text, 'supervisor'::text])) OR has_permission('send_reports'::text))));
ALTER POLICY report_schedules_own_manual_insert ON public.report_schedules WITH CHECK (((created_by = (select auth.uid())) AND (enabled = false) AND (source_page = ANY (ARRAY['ai_manual_rich_report'::text, 'daily_summary_manual'::text])) AND (COALESCE(array_length(extra_emails, 1), 0) = 0) AND ((get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text, 'supervisor'::text])) OR has_permission('send_reports'::text))));
ALTER POLICY report_schedules_own_manual_select ON public.report_schedules USING (((created_by = (select auth.uid())) AND (enabled = false) AND (source_page = ANY (ARRAY['ai_manual_rich_report'::text, 'daily_summary_manual'::text])) AND ((get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text, 'supervisor'::text])) OR has_permission('send_reports'::text))));
DROP INDEX IF EXISTS public.idx_lots_lot_code_context;
DROP INDEX IF EXISTS public.idx_lots_production_order;
DROP INDEX IF EXISTS public.idx_qnc_piece_id;
COMMIT;
