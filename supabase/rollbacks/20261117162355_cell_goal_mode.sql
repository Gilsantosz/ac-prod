-- Volta a usar somente a meta própria da célula. Metas por máquina continuam salvas.
SET lock_timeout='5s';
ALTER TABLE public.cells DROP CONSTRAINT IF EXISTS cells_goal_mode_check;
ALTER TABLE public.cells DROP COLUMN IF EXISTS goal_mode;
NOTIFY pgrst,'reload schema';
