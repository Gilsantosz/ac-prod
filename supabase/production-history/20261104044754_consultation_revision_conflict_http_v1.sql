-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261104044754 / nome consultation_revision_conflict_http_v1. Registro histórico: NÃO reaplicar.

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
-- A stale read is an application conflict. A real 40001 makes the API
-- repeat the same request and revision before it can inform the client.
DO $revision_conflict$
DECLARE
  target record;
  definition text;
  before_catalog jsonb;
  after_catalog jsonb;
  old_error constant text := $old$RAISE EXCEPTION 'CONSULTATION_REVISION_CHANGED' USING errcode='40001'$old$;
  new_error constant text := $new$RAISE SQLSTATE 'PGRST' USING MESSAGE='{"code":"40001","message":"CONSULTATION_REVISION_CHANGED","details":null,"hint":null}', DETAIL='{"status":409,"headers":{}}'$new$;
BEGIN
  FOR target IN SELECT * FROM (VALUES
    ('public.get_order_consultation_initial_v2(text,uuid,integer,integer)', 'df716a05aa35197b69587bf5f6a86ce1', '1ca1122a4bef9b6255e16ee0d3ea9c3f'),
    ('public.list_order_consultation_missing_v2(uuid,text,text,integer,jsonb,boolean)', '14a51b142bc4547586d326c23fe626c9', '0c4bd6f9e6d965e74b4be76e33f26196'),
    ('public.list_order_consultation_pieces_v2(text,uuid,text,uuid,integer,jsonb,boolean)', '65ff776e12d87a18542d4e26cb13a75c', '6c85e494fcfd9281f167e981c8b27d3c')
  ) AS functions(signature, old_hash, new_hash) LOOP
    SELECT pg_get_functiondef(p.oid), to_jsonb(p) - 'prosrc'
      INTO definition, before_catalog FROM pg_proc p WHERE p.oid = target.signature::regprocedure;
    IF md5(definition) = target.new_hash THEN CONTINUE; END IF;
    IF md5(definition) IS DISTINCT FROM target.old_hash
       OR md5(replace(definition, old_error, new_error)) IS DISTINCT FROM target.new_hash THEN
      RAISE EXCEPTION 'CONSULTATION_REVISION_CONFLICT_BASELINE_DRIFT: %', target.signature;
    END IF;
    EXECUTE replace(definition, old_error, new_error);
    SELECT pg_get_functiondef(p.oid), to_jsonb(p) - 'prosrc'
      INTO definition, after_catalog FROM pg_proc p WHERE p.oid = target.signature::regprocedure;
    IF md5(definition) IS DISTINCT FROM target.new_hash OR after_catalog IS DISTINCT FROM before_catalog THEN
      RAISE EXCEPTION 'CONSULTATION_REVISION_CONFLICT_CONTRACT_CHANGED: %', target.signature;
    END IF;
  END LOOP;
END
$revision_conflict$;
COMMIT;
