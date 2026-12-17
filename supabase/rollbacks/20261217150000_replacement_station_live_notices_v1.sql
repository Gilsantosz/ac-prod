-- Volta à regra anterior dos avisos ao vivo do Posto de Reposição, guardada no diário da migração. Contas que não são
-- de administrador, gerente ou supervisor voltam a ver "Realtime da célula: Indisponível".
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $notices_rollback$
DECLARE before_text text; current_text text;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'REPLACEMENT_NOTICES_ROLLBACK_AUTHORITY_DRIFT'; END IF;
 SELECT before_snapshot->>'replacement_cell_broadcast_read' INTO STRICT before_text FROM private.file_job_contract_journal_v1 WHERE name='replacement_station_live_notices_v1' FOR UPDATE;
 SELECT pg_get_expr(polqual,polrelid) INTO STRICT current_text FROM pg_policy WHERE polrelid='realtime.messages'::regclass AND polname='replacement_cell_broadcast_read';
 IF md5(before_text) IS DISTINCT FROM '4e60239477eabbe799068a0c68dd1293' OR md5(current_text) IS DISTINCT FROM '04e705ee76375986ace4132d46bfbacc' THEN RAISE EXCEPTION 'REPLACEMENT_NOTICES_ROLLBACK_DRIFT'; END IF;
 EXECUTE format('ALTER POLICY replacement_cell_broadcast_read ON realtime.messages USING (%s)',before_text);
 SELECT pg_get_expr(polqual,polrelid) INTO STRICT current_text FROM pg_policy WHERE polrelid='realtime.messages'::regclass AND polname='replacement_cell_broadcast_read';
 IF current_text IS DISTINCT FROM before_text THEN RAISE EXCEPTION 'REPLACEMENT_NOTICES_ROLLBACK_POSTFLIGHT_DRIFT'; END IF;
 DELETE FROM private.file_job_contract_journal_v1 WHERE name='replacement_station_live_notices_v1';
END $notices_rollback$;
DROP FUNCTION private.can_hear_replacement_cell_v1(text);
COMMIT;
