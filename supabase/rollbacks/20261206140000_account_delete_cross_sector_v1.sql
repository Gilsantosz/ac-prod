-- Volta a exclusão de contas para a definição anterior, guardada pela migração.
-- A coluna deleted_at só sai se nenhuma conta tiver sido arquivada; se houver,
-- ela fica (sem ela as contas arquivadas voltariam a aparecer como inativas).
BEGIN;
DO $rollback$ DECLARE previous text; BEGIN
 SELECT definition INTO previous FROM private.account_delete_rollback_v1 WHERE identity='public.delete_user_from_auth(uuid)';
 IF previous IS NULL THEN RAISE EXCEPTION 'ACCOUNT_DELETE_ROLLBACK_MISSING'; END IF;
 EXECUTE previous;
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE deleted_at IS NOT NULL) THEN
  ALTER TABLE public.profiles DROP COLUMN deleted_at;
 ELSE RAISE NOTICE 'ACCOUNT_DELETE_ROLLBACK_KEEPS_ARCHIVED_ACCOUNTS'; END IF;
END $rollback$;
DROP TABLE private.account_delete_rollback_v1;
NOTIFY pgrst,'reload schema';
COMMIT;
