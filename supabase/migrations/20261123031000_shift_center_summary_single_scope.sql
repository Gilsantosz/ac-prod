-- A view sector_workspace reaplicava a checagem de setor já obrigatória na RLS
-- das seis tabelas. Em produção o resumo excedia o statement_timeout. Mantemos
-- SECURITY INVOKER, a RLS e os mesmos filtros, retirando só a checagem duplicada.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE TABLE IF NOT EXISTS private.function_definition_backups_v1 (
  name text NOT NULL, migration text NOT NULL, definition text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(name,migration)
);
DO $patch$
DECLARE fn pg_proc; definition text; relation text;
BEGIN
  SELECT * INTO fn FROM pg_proc WHERE oid='public.get_shift_center_summary_v1(date)'::regprocedure;
  IF fn.prosecdef OR pg_get_userbyid(fn.proowner)<>'postgres' THEN
    RAISE EXCEPTION 'SHIFT_SUMMARY_UNEXPECTED_OWNER_OR_SECURITY';
  END IF;
  FOREACH relation IN ARRAY ARRAY['promob_import_batches','replacement_orders','quality_nonconformities','production_events','occurrences','production_entries'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_policy p ON p.polrelid=c.oid WHERE n.nspname='public' AND c.relname=relation
      AND c.relrowsecurity AND p.polname='workspace_selected_read' AND NOT p.polpermissive AND p.polcmd='r') THEN
      RAISE EXCEPTION 'SHIFT_SUMMARY_REQUIRED_RLS_MISSING: %',relation;
    END IF;
  END LOOP;
  IF position('SHIFT_SUMMARY_AUTHENTICATED_ONLY' IN fn.prosrc)>0 THEN RETURN; END IF;
  IF md5(fn.prosrc)<>'7242ade554e573fb3b55f16a37cfc284' THEN RAISE EXCEPTION 'SHIFT_SUMMARY_UNEXPECTED_BODY'; END IF;
  definition:=pg_get_functiondef(fn.oid);
  INSERT INTO private.function_definition_backups_v1(name,migration,definition)
    VALUES('public.get_shift_center_summary_v1(date)','20261123031000',definition) ON CONFLICT DO NOTHING;
  definition:=replace(definition,E'BEGIN\n PERFORM private.assert_sector_global_read();',E'BEGIN\n IF current_user <> ''authenticated'' OR auth.uid() IS NULL OR auth.role() <> ''authenticated'' THEN\n  RAISE EXCEPTION ''SHIFT_SUMMARY_AUTHENTICATED_ONLY'' USING ERRCODE=''42501'';\n END IF;\n PERFORM private.assert_sector_global_read();');
  FOREACH relation IN ARRAY ARRAY['promob_import_batches','replacement_orders','quality_nonconformities','production_events','occurrences','production_entries'] LOOP
    definition:=replace(definition,'sector_workspace.'||relation,'public.'||relation);
  END LOOP;
  EXECUTE definition;
END
$patch$;
REVOKE ALL ON FUNCTION public.get_shift_center_summary_v1(date) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.get_shift_center_summary_v1(date) TO authenticated;
COMMIT;
