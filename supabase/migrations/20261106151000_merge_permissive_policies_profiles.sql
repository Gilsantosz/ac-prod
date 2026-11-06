-- profiles: une admin_all, self_read e self_update (todas TO public) em uma política por comando.
-- profiles_ai_recipient_read (TO authenticated) continua separada. Originais salvas no backup da v1.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=public,extensions;
INSERT INTO private.policy_merge_backup_20261106
 SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check,now()
 FROM pg_policies WHERE schemaname='public' AND tablename='profiles' AND permissive='PERMISSIVE'
   AND policyname IN ('profiles_admin_all','profiles_self_read','profiles_self_update');
DROP POLICY profiles_admin_all ON public.profiles;
DROP POLICY profiles_self_read ON public.profiles;
DROP POLICY profiles_self_update ON public.profiles;
CREATE POLICY profiles_select ON public.profiles AS PERMISSIVE FOR SELECT TO public USING (((get_my_role() = 'admin'::text)) OR ((id = ( SELECT auth.uid() AS uid))));
CREATE POLICY profiles_insert ON public.profiles AS PERMISSIVE FOR INSERT TO public WITH CHECK (((get_my_role() = 'admin'::text)));
CREATE POLICY profiles_update ON public.profiles AS PERMISSIVE FOR UPDATE TO public USING (((get_my_role() = 'admin'::text)) OR ((id = ( SELECT auth.uid() AS uid)))) WITH CHECK (((get_my_role() = 'admin'::text)) OR ((id = ( SELECT auth.uid() AS uid))));
CREATE POLICY profiles_delete ON public.profiles AS PERMISSIVE FOR DELETE TO public USING (((get_my_role() = 'admin'::text)));
COMMIT;
