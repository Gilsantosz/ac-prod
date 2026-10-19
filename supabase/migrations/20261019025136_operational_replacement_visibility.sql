begin;
do $guard$ begin
 if not exists(select 1 from pg_policy where polrelid='public.replacement_orders'::regclass and polname='sector_read_boundary'
  and not polpermissive and polcmd='r' and polroles=ARRAY['authenticated'::regrole::oid]
  and md5(pg_get_expr(polqual,polrelid))='4df6423c245f8108e85624cefd43bef1') then raise exception 'REPLACEMENT_READ_POLICY_DRIFT';end if;
 if md5(pg_get_functiondef('public.get_replacement_station_queue_v3(text,text)'::regprocedure)) is distinct from '4d12bfd2b9700bc69a8a04e4d93f4ddd'
  or (select proacl::text from pg_proc where oid='public.get_replacement_station_queue_v3(text,text)'::regprocedure) is distinct from '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}' then raise exception 'REPLACEMENT_QUEUE_SOURCE_DRIFT';end if;
end $guard$;
do $policy$
declare qualification text;
begin
 select pg_get_expr(polqual,polrelid) into qualification from pg_policy
 where polrelid='public.replacement_orders'::regclass and polname='sector_read_boundary';
 -- A missing origin cell is legitimate for a whole-lot CSV request. Resolve
 -- its selected-sector ownership rather than comparing NULL with cell keys.
 execute 'alter policy sector_read_boundary on public.replacement_orders using (('||qualification||') or '
  ||'(nullif(btrim(origin_cell_name),'''') is null and private.ws_matches_in_sector('
  ||'(select private.ws_requested_sector()),''replacement_orders'',to_jsonb(replacement_orders.*))))';
end $policy$;
create or replace function public.get_replacement_station_queue_v3(p_session_token text,p_device_id text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,extensions,pg_temp as $function$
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
notify pgrst,'reload schema';
commit;
