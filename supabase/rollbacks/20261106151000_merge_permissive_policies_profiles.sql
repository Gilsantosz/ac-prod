-- Volta as três políticas originais de profiles.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=public,extensions;
DROP POLICY IF EXISTS profiles_select ON public.profiles;
DROP POLICY IF EXISTS profiles_insert ON public.profiles;
DROP POLICY IF EXISTS profiles_update ON public.profiles;
DROP POLICY IF EXISTS profiles_delete ON public.profiles;
CREATE POLICY profiles_admin_all ON public.profiles AS PERMISSIVE FOR ALL TO public USING ((get_my_role() = 'admin'::text));
CREATE POLICY profiles_self_read ON public.profiles AS PERMISSIVE FOR SELECT TO public USING ((id = ( SELECT auth.uid() AS uid)));
CREATE POLICY profiles_self_update ON public.profiles AS PERMISSIVE FOR UPDATE TO public USING ((id = ( SELECT auth.uid() AS uid)));
DELETE FROM private.policy_merge_backup_20261106 WHERE tablename='profiles';
COMMIT;
