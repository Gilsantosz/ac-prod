DROP FUNCTION IF EXISTS public.apply_pcp_load_workbook_v1(uuid,text,jsonb);
DROP FUNCTION IF EXISTS public.get_pcp_load_order_numbers_v1(uuid);
DROP FUNCTION IF EXISTS private.apply_pcp_load_workbook_v1(uuid,text,jsonb);
DROP FUNCTION IF EXISTS private.get_pcp_load_order_numbers_v1(uuid);
DROP TABLE IF EXISTS public.pcp_order_load_assignments;
