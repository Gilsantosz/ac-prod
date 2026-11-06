-- Recria exatamente as políticas originais salvas em private.policy_merge_backup_20261106.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL search_path=public,extensions;
DO $rollback$
DECLARE r record;
BEGIN
 -- Remove as políticas criadas pela união (nomes <tabela>_<comando>); as originais voltam no laço seguinte.
 FOR r IN SELECT p.policyname, p.tablename FROM pg_policies p
   WHERE p.schemaname='public' AND p.permissive='PERMISSIVE'
     AND p.tablename IN (SELECT DISTINCT tablename FROM private.policy_merge_backup_20261106)
     AND p.policyname IN (p.tablename||'_select', p.tablename||'_insert', p.tablename||'_update', p.tablename||'_delete') LOOP
  EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename);
 END LOOP;
 FOR r IN SELECT * FROM private.policy_merge_backup_20261106 b
   WHERE NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname='public' AND p.tablename=b.tablename AND p.policyname=b.policyname) LOOP
  EXECUTE format('CREATE POLICY %I ON public.%I AS PERMISSIVE FOR %s TO %s%s%s', r.policyname, r.tablename, r.cmd, array_to_string(r.roles, ', '),
    CASE WHEN r.qual IS NOT NULL THEN ' USING ('||r.qual||')' ELSE '' END, CASE WHEN r.with_check IS NOT NULL THEN ' WITH CHECK ('||r.with_check||')' ELSE '' END);
 END LOOP;
END $rollback$;
COMMIT;
