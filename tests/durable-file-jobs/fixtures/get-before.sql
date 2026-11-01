CREATE OR REPLACE FUNCTION private.external_packaging_get(p_batch_id uuid, p_offset integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare selected uuid; latest_id uuid; active_id uuid; can_mutate boolean; code text; data jsonb;
 v_source_items jsonb:='[]'::jsonb; v_source_item_count bigint:=0; v_source_quantity_total bigint:=0;
 v_source_unknown_quantity_count bigint:=0; v_source_metadata_conflict boolean:=false; v_source_items_complete boolean:=false;
 v_source_summary jsonb; v_expected_source_count numeric; v_expected_source_quantity numeric;
begin
 selected:=private.external_packaging_authorize(p_batch_id,false);
 if p_offset is null or p_offset<0 or p_offset>20000 then raise exception 'Página inválida.';end if;
 select general_lot_code into code from public.promob_import_batches where id=p_batch_id;
 select private.external_packaging_can_manage() into can_mutate from public.profiles where id=auth.uid();
 select id into active_id from private.external_packaging_official_imports where batch_id=p_batch_id and is_active;
 select id into latest_id from private.external_packaging_official_imports where batch_id=p_batch_id and (state<>'preview' or created_by=auth.uid()) order by (state='applying') desc,created_at desc,id desc limit 1;
 -- View-only profiles see the accepted file. Mutation users also see their current preview/run.
 if not coalesce(can_mutate,false) then latest_id:=active_id;end if;
 select coalesce(jsonb_agg(row),'[]') into data from (
  select d.piece_id,coalesce(p.traceability_code,d.identifier) traceability_code,d.identifier source_identifier,d.source_machining,d.source_description,d.source_customer,d.source_quantity,d.source_unit,d.match_method,d.match_context,coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number,d.match_context->>'source_order') order_number,p.piece_name,d.source_row,
   d.replacement_order_id,r.replacement_code,coalesce(d.result,d.action) result,d.reason
  from private.external_packaging_decisions d left join public.production_pieces p on p.id=d.piece_id
  left join public.production_lots l on l.id=p.lot_id
  left join public.production_orders o on o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
  left join public.replacement_orders r on r.id=d.replacement_order_id
  where d.import_id=latest_id and d.source_row is not null order by d.source_row,d.id limit 100 offset p_offset
 ) row;
 -- Full CSV source population is separate from paginated physical decisions.
 -- Quantities repeat on group/composition decisions, so aggregate by source_row
 -- exactly once; never infer quantity from the number of allocated UUIDs.
 if latest_id is not null then
  if exists(select 1 from private.external_packaging_decisions d where d.import_id=latest_id
   and ((d.source_row is not null and d.source_row<1) or (d.action='missing' and d.source_row is null))) then
   raise exception 'EXTERNAL_PACKAGING_SOURCE_ROW_INVALID' using errcode='22023';
  end if;
  with source_rows as materialized (
   select d.source_row,d.identifier source_identifier,d.source_machining,d.source_description,d.source_customer,d.source_quantity,d.match_method,d.action,d.piece_id,d.root_piece_id,
    coalesce(nullif(d.match_context->>'source_order',''),nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number) order_number
   from private.external_packaging_decisions d
   left join public.production_pieces p on p.id=d.piece_id
   left join public.production_lots l on l.id=p.lot_id
   left join public.production_orders o on o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
   where d.import_id=latest_id and d.source_row is not null
  ), grouped as materialized (
   select s.source_row,min(s.order_number) order_number,min(s.source_identifier) source_identifier,min(s.source_machining) source_machining,
    min(s.source_description) source_description,min(s.source_customer) source_customer,min(s.source_quantity) source_quantity,min(s.match_method) match_method,
    count(distinct jsonb_build_array(s.order_number,s.source_identifier,s.source_machining,s.source_description,s.source_customer,s.source_quantity,s.match_method)) metadata_variants,
    coalesce(jsonb_agg(distinct s.piece_id order by s.piece_id) filter(where s.action='missing' and s.piece_id is not null),'[]'::jsonb) physical_piece_ids,
    coalesce(jsonb_agg(distinct s.root_piece_id order by s.root_piece_id) filter(where s.action='missing' and s.root_piece_id is not null),'[]'::jsonb) physical_root_piece_ids
   from source_rows s group by s.source_row
  )
  select coalesce(jsonb_agg(jsonb_build_object('source_row',g.source_row,'order_number',g.order_number,'lot_code',code,
    'source_identifier',g.source_identifier,'source_machining',g.source_machining,'source_description',g.source_description,
    'source_customer',g.source_customer,'source_quantity',g.source_quantity,'match_method',g.match_method,
    'physical_piece_ids',g.physical_piece_ids,'physical_root_piece_ids',g.physical_root_piece_ids) order by g.source_row),'[]'::jsonb),
   count(*),coalesce(sum(g.source_quantity),0),count(*) filter(where g.source_quantity is null or g.source_quantity not between 1 and 20000 or g.source_quantity<>trunc(g.source_quantity)),
   coalesce(bool_or(g.metadata_variants<>1),false)
  into v_source_items,v_source_item_count,v_source_quantity_total,v_source_unknown_quantity_count,v_source_metadata_conflict
  from grouped g;
  if v_source_metadata_conflict then raise exception 'EXTERNAL_PACKAGING_SOURCE_ROW_CONFLICT' using errcode='22023'; end if;
  if v_source_item_count>20000 then raise exception 'EXTERNAL_PACKAGING_SOURCE_POPULATION_LIMIT' using errcode='22023'; end if;
  select i.summary into v_source_summary from private.external_packaging_official_imports i where i.id=latest_id;
  -- Legacy/incomplete summaries do not prove completeness. Preserve the rows
  -- and unknown quantities for a fail-closed client, without fabricating units.
  if jsonb_typeof(v_source_summary->'source_row_count')='number'
   and (v_source_summary->>'source_row_count') ~ '^[0-9]{1,5}([.]0+)?$' then
   v_expected_source_count:=(v_source_summary->>'source_row_count')::numeric;
  end if;
  if jsonb_typeof(v_source_summary->'declared_missing_quantity')='number'
   and (v_source_summary->>'declared_missing_quantity') ~ '^[0-9]{1,5}([.]0+)?$' then
   v_expected_source_quantity:=(v_source_summary->>'declared_missing_quantity')::numeric;
  end if;
  if v_expected_source_count is not null and v_expected_source_count<>v_source_item_count then
   raise exception 'EXTERNAL_PACKAGING_SOURCE_POPULATION_MISMATCH' using errcode='22023';
  end if;
  if v_source_unknown_quantity_count>0 then v_source_quantity_total:=null;
  elsif v_source_quantity_total>20000 then raise exception 'EXTERNAL_PACKAGING_SOURCE_POPULATION_LIMIT' using errcode='22023';
  elsif v_expected_source_quantity is not null and v_expected_source_quantity<>v_source_quantity_total then
   raise exception 'EXTERNAL_PACKAGING_SOURCE_QUANTITY_MISMATCH' using errcode='22023';
  end if;
  v_source_items_complete:=v_expected_source_count is not null and v_expected_source_quantity is not null
   and v_source_unknown_quantity_count=0;
 end if;
 return jsonb_build_object('sector_id',selected,'batch_id',p_batch_id,'lot_code',code,'can_mutate',coalesce(can_mutate,false),
  'active',private.external_packaging_summary(active_id),'latest',private.external_packaging_summary(latest_id),
  'history',(select coalesce(jsonb_agg(private.external_packaging_summary(id) order by created_at desc),'[]') from (select id,created_at from private.external_packaging_official_imports where batch_id=p_batch_id and state in('completed','stopped') order by created_at desc limit 20) h),
  'selection',(select i.summary || jsonb_build_object(
    'import_id',i.id,'state',i.state,'file_name',i.file_name,
    'source_items',v_source_items,'source_items_complete',v_source_items_complete,
    'source_item_count',v_source_item_count,'source_quantity_total',v_source_quantity_total,'source_unknown_quantity_count',v_source_unknown_quantity_count,
    'missing_piece_ids',(select coalesce(jsonb_agg(distinct d.piece_id order by d.piece_id) filter(where d.piece_id is not null),'[]'::jsonb) from private.external_packaging_decisions d where d.import_id=i.id and d.action='missing'),
    'missing_root_piece_ids',(select coalesce(jsonb_agg(distinct d.root_piece_id order by d.root_piece_id) filter(where d.root_piece_id is not null),'[]'::jsonb) from private.external_packaging_decisions d where d.import_id=i.id and d.action='missing')
  ) from private.external_packaging_official_imports i where i.id=latest_id),
  'pending_rows',(select coalesce(jsonb_agg(jsonb_build_object('source_row',d.source_row,'source_machining',d.source_machining,'source_description',d.source_description,'order_number',d.match_context->>'source_order') order by d.source_row),'[]') from private.external_packaging_decisions d where d.import_id=latest_id and d.action='invalid' and d.match_context->>'resolution_eligible'='true'),
  'rows',data,'has_more',(select count(*)>p_offset+100 from private.external_packaging_decisions where import_id=latest_id and source_row is not null));
end $function$

