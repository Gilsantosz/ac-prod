-- Roll back the frontend first; old page/revision contracts are retained.
DROP FUNCTION public.get_order_consultation_view_v2(text,uuid,jsonb,boolean,text,integer);
