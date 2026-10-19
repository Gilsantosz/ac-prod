BEGIN;
DROP FUNCTION public.search_replacement_orders_by_name_v1(text,boolean);
NOTIFY pgrst,'reload schema';
COMMIT;
