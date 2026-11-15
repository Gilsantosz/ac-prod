-- Reverte supabase/migrations/20261115030000_production_machine_goals_v1.sql.
-- Atenção: remove a tabela e as metas por máquina cadastradas.
SET lock_timeout='5s';
DROP TRIGGER IF EXISTS production_machine_goal_follow_cell_v1 ON public.production_machines;
DROP FUNCTION IF EXISTS private.production_machine_goal_follow_cell_v1();
DROP TABLE IF EXISTS public.production_machine_goals;
DROP FUNCTION IF EXISTS private.production_machine_goal_stamp_v1();
NOTIFY pgrst, 'reload schema';
