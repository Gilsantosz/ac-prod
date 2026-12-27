-- Volta ao texto anterior do caminho rápido. O contrato anterior também volta: ele não valida, então a coleta
-- passa a ler pela política da tabela (mais lento, mesmo resultado).
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $rollback_piece_scope$
DECLARE saved private.file_job_contract_journal_v1; point_signature constant text:='private.get_collection_piece_statuses_point_v1(uuid[])';
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'PIECE_SCOPE_ROLLBACK_AUTHORITY_DRIFT'; END IF;
 SELECT * INTO STRICT saved FROM private.file_job_contract_journal_v1 WHERE name='collection_piece_lot_scope_current_v1' FOR UPDATE;
 IF md5(saved.before_snapshot->>'definition') IS DISTINCT FROM '7b02360e753fe710bc3551820b696e0c'
 OR md5(pg_get_functiondef(to_regprocedure(point_signature))) IS DISTINCT FROM 'a930d6015c8f822aed62e429899d2b41' THEN RAISE EXCEPTION 'PIECE_SCOPE_ROLLBACK_DRIFT'; END IF;
 EXECUTE saved.before_snapshot->>'definition';
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=saved.before_snapshot->'status_contract',
  envelope=(SELECT jsonb_agg(CASE WHEN e->>'signature'=point_signature THEN jsonb_set(e,'{body_md5}',to_jsonb('7b02360e753fe710bc3551820b696e0c'::text)) ELSE e END ORDER BY n)
   FROM jsonb_array_elements(envelope) WITH ORDINALITY x(e,n)) WHERE singleton;
 UPDATE private.collection_piece_details_contract_v1 SET contract=saved.before_snapshot->'details_contract' WHERE singleton;
 DROP FUNCTION private.current_profile_readable_lot_ids_among_v1(uuid[]);
 IF md5(pg_get_functiondef(to_regprocedure(point_signature))) IS DISTINCT FROM '7b02360e753fe710bc3551820b696e0c'
 OR NOT private.collection_piece_details_contract_valid_v1() THEN RAISE EXCEPTION 'PIECE_SCOPE_ROLLBACK_POSTFLIGHT_DRIFT'; END IF;
 DELETE FROM private.file_job_contract_journal_v1 WHERE name='collection_piece_lot_scope_current_v1';
END $rollback_piece_scope$;
COMMIT;
