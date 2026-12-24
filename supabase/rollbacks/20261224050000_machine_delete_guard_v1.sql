-- Volta à regra anterior: máquina com meta não pode ser excluída e não há guarda de histórico.
BEGIN;
SET LOCAL lock_timeout='5s';
DROP TRIGGER IF EXISTS zz_production_machine_delete_guard_v1 ON public.production_machines;
DROP FUNCTION IF EXISTS private.production_machine_delete_guard_v1();
ALTER TABLE public.production_machine_goals
 DROP CONSTRAINT IF EXISTS production_machine_goals_machine_id_fkey,
 ADD CONSTRAINT production_machine_goals_machine_id_fkey
  FOREIGN KEY (machine_id) REFERENCES public.production_machines(id);
COMMIT;
NOTIFY pgrst, 'reload schema';
