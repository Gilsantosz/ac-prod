-- Capacidade nominal por máquina e turno, ao lado da capacidade real.
-- capacity (já existente) = capacidade real esperada no turno; nominal_capacity =
-- capacidade de catálogo/máxima da máquina no turno. Ambas opcionais e > 0.
-- A meta (target) continua sendo o compromisso de produção. Mesma vigência por data.
-- Revertível por supabase/rollbacks/20261117162352_machine_goal_nominal_capacity.sql
SET lock_timeout='5s';
ALTER TABLE public.production_machine_goals ADD COLUMN IF NOT EXISTS nominal_capacity numeric;
ALTER TABLE public.production_machine_goals DROP CONSTRAINT IF EXISTS production_machine_goals_nominal_capacity_check;
ALTER TABLE public.production_machine_goals ADD CONSTRAINT production_machine_goals_nominal_capacity_check
 CHECK (nominal_capacity IS NULL OR nominal_capacity > 0);
-- A capacidade real não pode passar da nominal quando as duas forem informadas.
ALTER TABLE public.production_machine_goals DROP CONSTRAINT IF EXISTS production_machine_goals_real_within_nominal_check;
ALTER TABLE public.production_machine_goals ADD CONSTRAINT production_machine_goals_real_within_nominal_check
 CHECK (nominal_capacity IS NULL OR capacity IS NULL OR capacity <= nominal_capacity);
COMMENT ON COLUMN public.production_machine_goals.capacity IS 'Capacidade real esperada da máquina no turno.';
COMMENT ON COLUMN public.production_machine_goals.nominal_capacity IS 'Capacidade nominal (de catálogo) da máquina no turno.';
NOTIFY pgrst,'reload schema';
