begin;
-- Restore the read shape only. Retain imports, original bytes, decisions and audit.
do $guard$
begin
 if md5(pg_get_functiondef('private.external_packaging_get(uuid,integer)'::regprocedure)) not in ('0b9262bb2e786dfcb56b314c698a886b',md5($expected$CREATE OR REPLACE FUNCTION private.external_packaging_get(p_batch_id uuid, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare selected uuid; latest_id uuid; active_id uuid; can_mutate boolean; code text; data jsonb;
begin
 selected:=private.external_packaging_authorize(p_batch_id,false);
 if p_offset is null or p_offset<0 or p_offset>20000 then raise exception 'Página inválida.';end if;
 select general_lot_code into code from public.promob_import_batches where id=p_batch_id;
 select role='admin' or permissions->'manage_external_packaging'='true'::jsonb into can_mutate from public.profiles where id=auth.uid();
 select id into active_id from private.external_packaging_imports where batch_id=p_batch_id and is_active;
 select id into latest_id from private.external_packaging_imports where batch_id=p_batch_id and (state<>'preview' or created_by=auth.uid()) order by (state='applying') desc,created_at desc,id desc limit 1;
 -- View-only profiles see the accepted file. Mutation users also see their current preview/run.
 if not coalesce(can_mutate,false) then latest_id:=active_id;end if;
 select coalesce(jsonb_agg(row),'[]') into data from (
  select d.piece_id,coalesce(p.traceability_code,d.identifier) traceability_code,d.identifier source_identifier,d.source_machining,d.source_description,d.source_customer,d.source_quantity,d.source_unit,d.match_method,d.match_context,coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number) order_number,p.piece_name,d.source_row,
   d.replacement_order_id,r.replacement_code,coalesce(d.result,d.action) result,d.reason
  from private.external_packaging_decisions d left join public.production_pieces p on p.id=d.piece_id
  left join public.production_lots l on l.id=p.lot_id
  left join public.production_orders o on o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
  left join public.replacement_orders r on r.id=d.replacement_order_id
  where d.import_id=latest_id and d.source_row is not null order by d.source_row,d.id limit 100 offset p_offset
 ) row;
 return jsonb_build_object('sector_id',selected,'batch_id',p_batch_id,'lot_code',code,'can_mutate',coalesce(can_mutate,false),
  'active',private.external_packaging_summary(active_id),'latest',private.external_packaging_summary(latest_id),
  'history',(select coalesce(jsonb_agg(private.external_packaging_summary(id) order by created_at desc),'[]') from (select id,created_at from private.external_packaging_imports where batch_id=p_batch_id and state in('completed','stopped') order by created_at desc limit 20) h),
  'selection',(select i.summary || jsonb_build_object(
    'import_id',i.id,'state',i.state,'file_name',i.file_name,
    'missing_piece_ids',(select coalesce(jsonb_agg(distinct d.piece_id order by d.piece_id) filter(where d.piece_id is not null),'[]'::jsonb) from private.external_packaging_decisions d where d.import_id=i.id and d.action='missing'),
    'missing_root_piece_ids',(select coalesce(jsonb_agg(distinct d.root_piece_id order by d.root_piece_id) filter(where d.root_piece_id is not null),'[]'::jsonb) from private.external_packaging_decisions d where d.import_id=i.id and d.action='missing')
  ) from private.external_packaging_imports i where i.id=latest_id),
  'rows',data,'has_more',(select count(*)>p_offset+100 from private.external_packaging_decisions where import_id=latest_id and source_row is not null));
end $function$
$expected$)) then
  raise exception 'EXTERNAL_PACKAGING_GET_ROLLBACK_SOURCE_DRIFT';
 end if;
end $guard$;
CREATE OR REPLACE FUNCTION private.external_packaging_get(p_batch_id uuid, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare selected uuid; latest_id uuid; active_id uuid; can_mutate boolean; code text; data jsonb;
begin
 selected:=private.external_packaging_authorize(p_batch_id,false);
 if p_offset is null or p_offset<0 or p_offset>20000 then raise exception 'Página inválida.';end if;
 select general_lot_code into code from public.promob_import_batches where id=p_batch_id;
 select role='admin' or permissions->'manage_external_packaging'='true'::jsonb into can_mutate from public.profiles where id=auth.uid();
 select id into active_id from private.external_packaging_imports where batch_id=p_batch_id and is_active;
 select id into latest_id from private.external_packaging_imports where batch_id=p_batch_id and (state<>'preview' or created_by=auth.uid()) order by (state='applying') desc,created_at desc,id desc limit 1;
 -- View-only profiles see the accepted file. Mutation users also see their current preview/run.
 if not coalesce(can_mutate,false) then latest_id:=active_id;end if;
 select coalesce(jsonb_agg(row),'[]') into data from (
  select d.piece_id,coalesce(p.traceability_code,d.identifier) traceability_code,d.identifier source_identifier,d.source_machining,d.source_description,d.source_customer,d.source_quantity,d.source_unit,d.match_method,d.match_context,coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number) order_number,p.piece_name,d.source_row,
   d.replacement_order_id,r.replacement_code,coalesce(d.result,d.action) result,d.reason
  from private.external_packaging_decisions d left join public.production_pieces p on p.id=d.piece_id
  left join public.production_lots l on l.id=p.lot_id
  left join public.production_orders o on o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
  left join public.replacement_orders r on r.id=d.replacement_order_id
  where d.import_id=latest_id and d.source_row is not null order by d.source_row,d.id limit 100 offset p_offset
 ) row;
 return jsonb_build_object('sector_id',selected,'batch_id',p_batch_id,'lot_code',code,'can_mutate',coalesce(can_mutate,false),
  'active',private.external_packaging_summary(active_id),'latest',private.external_packaging_summary(latest_id),
  'history',(select coalesce(jsonb_agg(private.external_packaging_summary(id) order by created_at desc),'[]') from (select id,created_at from private.external_packaging_imports where batch_id=p_batch_id and state in('completed','stopped') order by created_at desc limit 20) h),
  'rows',data,'has_more',(select count(*)>p_offset+100 from private.external_packaging_decisions where import_id=latest_id and source_row is not null));
end $function$

;
commit;

