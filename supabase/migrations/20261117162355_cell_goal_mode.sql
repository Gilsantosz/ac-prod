-- Como a meta da célula é formada:
--  'cell'     = meta própria da célula (padrão, comportamento atual);
--  'machines' = soma das metas das máquinas da célula que produziram no turno.
--               Máquina sem produção fica inativa e fora da meta da célula.
-- Revertível por supabase/rollbacks/20261117162355_cell_goal_mode.sql
SET lock_timeout='5s';
ALTER TABLE public.cells ADD COLUMN IF NOT EXISTS goal_mode text NOT NULL DEFAULT 'cell';
ALTER TABLE public.cells DROP CONSTRAINT IF EXISTS cells_goal_mode_check;
ALTER TABLE public.cells ADD CONSTRAINT cells_goal_mode_check CHECK (goal_mode IN ('cell','machines'));
COMMENT ON COLUMN public.cells.goal_mode IS 'cell = meta própria; machines = soma das máquinas que produziram no turno.';
NOTIFY pgrst,'reload schema';
