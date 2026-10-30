BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';
CREATE OR REPLACE FUNCTION public.get_replacement_station_queue_v3(p_session_token text, p_device_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
declare v_access jsonb; result jsonb; pending jsonb; total integer;
begin
 v_access:=private.validate_replacement_operator_session_v2(p_session_token,p_device_id,true);
 if coalesce((v_access->>'success')::boolean,false) is not true then return v_access;end if;
 result:=public.get_replacement_station_queue_v2(p_session_token,p_device_id);
 if coalesce((result->>'success')::boolean,false) is not true then return result;end if;
 -- Pending requests are visible to the workstation but are not collectible.
 -- Only the existing released/in-production queues authorize production.
 with eligible as materialized (
  select r.id,r.replacement_code,r.status,r.priority,r.created_at,r.general_lot_code,r.order_number,r.customer_name,
   p.id original_id,p.piece_code,p.piece_name,p.traceability_code,p.route_steps
  from sector_workspace.replacement_orders r join sector_workspace.production_pieces p on p.id=r.original_piece_id
  where r.status in('requested','under_review','approved') and exists(
   select 1 from unnest(p.route_steps) route(step)
   where public.normalize_replacement_step_code(step)=public.normalize_replacement_step_code(result->'session'->>'cell_name'))
 ), limited as (
  select jsonb_build_object('replacement_order_id',id,'replacement_code',replacement_code,'status',status,
   'general_lot_code',general_lot_code,'order_number',order_number,'customer_name',customer_name,'barcode',traceability_code,
   'original_piece',jsonb_build_object('id',original_id,'code',piece_code,'name',piece_name),'route',route_steps) item,
   count(*) over() amount,created_at,id
  from eligible order by created_at,id limit 200
 ) select coalesce(jsonb_agg(item order by created_at,id),'[]'),coalesce(max(amount),0)::integer into pending,total from limited;
 return result||jsonb_build_object('awaiting_release',pending,'summary',coalesce(result->'summary','{}')||jsonb_build_object('awaiting_release',total));
end $function$;


DROP FUNCTION IF EXISTS public.get_replacement_station_queue_v4(text,text,integer,integer,text,text);
NOTIFY pgrst, 'reload schema';
COMMIT;
