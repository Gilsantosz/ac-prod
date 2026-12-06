-- Volta a exclusão de contas para a definição anterior, guardada pela migração.
BEGIN;
DO $rollback$ DECLARE previous text; BEGIN
 SELECT definition INTO previous FROM private.account_delete_rollback_v1 WHERE identity='public.delete_user_from_auth(uuid)';
 IF previous IS NULL THEN RAISE EXCEPTION 'ACCOUNT_DELETE_ROLLBACK_MISSING'; END IF;
 EXECUTE previous;
END $rollback$;
DROP TABLE private.account_delete_rollback_v1;
NOTIFY pgrst,'reload schema';
COMMIT;
