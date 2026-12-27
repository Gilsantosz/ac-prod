-- Remove a capacidade nominal. A capacidade real (capacity) e as metas ficam intactas.
SET lock_timeout='5s';
ALTER TABLE public.production_machine_goals DROP CONSTRAINT IF EXISTS production_machine_goals_real_within_nominal_check;
ALTER TABLE public.production_machine_goals DROP CONSTRAINT IF EXISTS production_machine_goals_nominal_capacity_check;
ALTER TABLE public.production_machine_goals DROP COLUMN IF EXISTS nominal_capacity;
COMMENT ON COLUMN public.production_machine_goals.capacity IS NULL;
NOTIFY pgrst,'reload schema';
