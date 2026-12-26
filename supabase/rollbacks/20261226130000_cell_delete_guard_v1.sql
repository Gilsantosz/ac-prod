-- Volta à regra anterior: nenhuma célula com setor pode ser excluída.
BEGIN;
SET LOCAL lock_timeout='5s';
DROP TRIGGER IF EXISTS zz_cell_delete_guard_v1 ON public.cells;
DROP FUNCTION IF EXISTS private.cell_delete_guard_v1();
COMMIT;
NOTIFY pgrst, 'reload schema';
