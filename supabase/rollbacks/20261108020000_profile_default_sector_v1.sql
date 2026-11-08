BEGIN;
DROP FUNCTION IF EXISTS public.set_my_default_sector_v1(uuid);
ALTER TABLE public.profiles DROP COLUMN IF EXISTS default_sector_id;
NOTIFY pgrst, 'reload schema';
COMMIT;
