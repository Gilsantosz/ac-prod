-- Remove a exclusão definitiva de contatos. Contatos já apagados não voltam.
BEGIN;
DROP FUNCTION IF EXISTS public.report_contact_purge_v1(uuid,uuid,uuid);
NOTIFY pgrst,'reload schema';
COMMIT;
