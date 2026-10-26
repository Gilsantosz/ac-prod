BEGIN;
DROP FUNCTION public.get_general_lot_consultation_v1(uuid);
NOTIFY pgrst,'reload schema';
COMMIT;
