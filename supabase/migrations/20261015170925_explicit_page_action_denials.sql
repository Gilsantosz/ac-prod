BEGIN;

-- This is an additional restriction, never an authorization by itself.
-- Existing role, sector and object ownership checks remain in force.
CREATE OR REPLACE FUNCTION public.current_profile_page_action_not_denied(p_view_key text,p_action_key text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $fn$
 SELECT auth.role()='service_role' OR EXISTS (
  SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE
  AND (p.role='admin' OR (
   CASE WHEN p.permissions ? p_view_key THEN p.permissions->p_view_key='true'::jsonb ELSE true END
   AND CASE WHEN p.permissions ? p_action_key THEN p.permissions->p_action_key='true'::jsonb ELSE true END
  ))
 );
$fn$;
REVOKE ALL ON FUNCTION public.current_profile_page_action_not_denied(text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.current_profile_page_action_not_denied(text,text) TO authenticated,service_role;

DO $patch$
DECLARE item record; source text; body text; expression text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('public.can_manage_operators()','4696158ae8d0e4c0b9443cc6e561d4ac','view_operators','manage_operators'),
  ('public.can_manage_quality()','2ad40b573469cf8dffe5850df943d1f7','view_quality','manage_quality'),
  ('public.current_profile_can_decide_replacement()','fa1b7daeed7e6add36104e74006bb0e2','view_replacements','manage_replacements')
 ) t(identity,source_hash,view_key,action_key) LOOP
  SELECT pg_get_functiondef(item.identity::regprocedure),prosrc INTO source,body FROM pg_proc WHERE oid=item.identity::regprocedure;
  IF strpos(body,'public.current_profile_page_action_not_denied(')>0 THEN CONTINUE; END IF;
  IF md5(source)<>item.source_hash THEN RAISE EXCEPTION 'PAGE_ACTION_FUNCTION_CHANGED: %',item.identity; END IF;
  expression:=regexp_replace(regexp_replace(body,'^\s*SELECT\s+','','i'),';\s*$','');
  IF expression=body THEN RAISE EXCEPTION 'PAGE_ACTION_GUARD_NOT_FOUND: %',item.identity; END IF;
  EXECUTE replace(source,body,format(E'\n SELECT public.current_profile_page_action_not_denied(%L,%L) AND (\n%s\n );\n',item.view_key,item.action_key,expression));
 END LOOP;
END;
$patch$;

-- These are configuration tables actually edited by Cells/Goals and Routes.
-- Do not touch quantitative collection ledgers or shared operational event tables.
DO $policies$
DECLARE item record;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('cells','view_cells','manage_cells'),
  ('production_machines','view_cells','manage_cells'),
  ('production_daily_goals','view_cells','manage_cells'),
  ('daily_goals','view_cells','manage_cells'),
  ('monthly_goals','view_cells','manage_cells'),
  ('workday_calendar','view_cells','manage_cells'),
  ('route_templates','view_routes','manage_routes'),
  ('route_template_steps','view_routes','manage_routes')
 ) t(relation,view_key,action_key) LOOP
  IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=item.relation AND policyname='page_action_insert_guard') THEN
   EXECUTE format('CREATE POLICY page_action_insert_guard ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.current_profile_page_action_not_denied(%L,%L)))',item.relation,item.view_key,item.action_key);
   EXECUTE format('CREATE POLICY page_action_update_guard ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.current_profile_page_action_not_denied(%L,%L))) WITH CHECK ((SELECT public.current_profile_page_action_not_denied(%L,%L)))',item.relation,item.view_key,item.action_key,item.view_key,item.action_key);
   EXECUTE format('CREATE POLICY page_action_delete_guard ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.current_profile_page_action_not_denied(%L,%L)))',item.relation,item.view_key,item.action_key);
  END IF;
 END LOOP;
END;
$policies$;
COMMIT;
