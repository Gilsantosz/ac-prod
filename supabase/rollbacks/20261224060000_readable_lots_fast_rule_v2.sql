-- Reverte supabase/migrations/20261224060000_readable_lots_fast_rule_v2.sql: a regra de lotes
-- visíveis volta ao texto original guardado no diário, o contrato volta à impressão digital
-- anterior, e saem a cópia de referência e o índice dos tipos de rota. Nenhum dado é apagado.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';
DO $rollback$
DECLARE
 rule_signature constant text:='private.current_profile_readable_lot_ids_uncached_v1()';
 saved private.file_job_contract_journal_v1; was_valid boolean;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_ROLLBACK_AUTHORITY_DRIFT'; END IF;
 SELECT * INTO saved FROM private.file_job_contract_journal_v1 WHERE name='readable_lots_fast_rule_v2' FOR UPDATE;
 IF NOT FOUND THEN
  -- Já revertida (ou nunca aplicada): não pode sobrar nada da migração.
  IF md5(pg_get_functiondef(rule_signature::regprocedure)) IS DISTINCT FROM '75fecd5fd1c60d6a927dce38164708f7'
  OR to_regprocedure('private.current_profile_readable_lot_ids_reference_v1()') IS NOT NULL THEN
   RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_ROLLBACK_DRIFT'; END IF;
  DROP INDEX IF EXISTS public.production_pieces_completed_route_types_v1;
  RETURN;
 END IF;
 IF md5(saved.before_snapshot->>'definition') IS DISTINCT FROM '75fecd5fd1c60d6a927dce38164708f7'
 OR md5(pg_get_functiondef(rule_signature::regprocedure)) IS DISTINCT FROM '0a84c88f828cf5f0ce91c9ce98b68652' THEN
  RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_ROLLBACK_DRIFT'; END IF;
 was_valid:=coalesce(private.collection_piece_status_contract_valid_v1(),false);
 EXECUTE saved.before_snapshot->>'definition';
 REVOKE ALL ON FUNCTION private.current_profile_readable_lot_ids_uncached_v1() FROM PUBLIC,anon,authenticated,service_role;
 UPDATE private.collection_piece_status_scope_contract_v1 s SET contract=jsonb_set(s.contract,'{functions}',(
  SELECT jsonb_agg(CASE WHEN e->>'signature'=rule_signature THEN jsonb_set(e,'{body_md5}',to_jsonb('75fecd5fd1c60d6a927dce38164708f7'::text)) ELSE e END ORDER BY n)
  FROM jsonb_array_elements(s.contract->'functions') WITH ORDINALITY x(e,n))) WHERE s.singleton;
 DROP FUNCTION private.current_profile_readable_lot_ids_reference_v1();
 IF md5(pg_get_functiondef(rule_signature::regprocedure)) IS DISTINCT FROM '75fecd5fd1c60d6a927dce38164708f7'
 OR (was_valid AND NOT coalesce(private.collection_piece_status_contract_valid_v1(),false)) THEN
  RAISE EXCEPTION 'READABLE_LOTS_FAST_RULE_ROLLBACK_POSTFLIGHT_DRIFT'; END IF;
 DELETE FROM private.file_job_contract_journal_v1 WHERE name='readable_lots_fast_rule_v2';
 DROP INDEX IF EXISTS public.production_pieces_completed_route_types_v1;
END $rollback$;
COMMIT;
