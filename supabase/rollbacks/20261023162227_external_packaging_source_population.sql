-- Add a complete source-row projection; do not mutate declarations, decisions,
-- physical IDs, summaries, policies, accepted-file choice or paginated rows.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $csv_source_population$
DECLARE proc pg_catalog.pg_proc%ROWTYPE; saved jsonb; body text; definition text;
BEGIN
 SELECT * INTO STRICT proc FROM pg_proc WHERE oid='private.external_packaging_get(uuid,integer)'::regprocedure;
 IF proc.proowner<>'postgres'::regrole OR NOT proc.prosecdef OR proc.provolatile<>'s' OR proc.proparallel<>'u'
   OR proc.proisstrict OR proc.proretset OR proc.prokind<>'f' OR proc.prorettype<>'jsonb'::regtype
   OR proc.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql') OR proc.proargtypes::text<>'2950 23'
   OR proc.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
   OR proc.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}' THEN RAISE EXCEPTION 'CSV_SOURCE_POPULATION_METADATA_DRIFT'; END IF;
 IF md5(proc.prosrc)='c4f4edabfe614931d95a59f542867fa4' THEN RETURN; END IF;
 IF md5(proc.prosrc)<>'be9ebe0bbd9856acee66fce9594de189' THEN RAISE EXCEPTION 'CSV_SOURCE_POPULATION_SOURCE_DRIFT'; END IF;
 saved:=to_jsonb(proc)-'prosrc'; body:=proc.prosrc;
 IF length(body)-length(replace(body,$before_0$'import_id',i.id,'state',i.state,'file_name',i.file_name,
    'source_items',v_source_items,'source_items_complete',v_source_items_complete,
    'source_item_count',v_source_item_count,'source_quantity_total',v_source_quantity_total,'source_unknown_quantity_count',v_source_unknown_quantity_count,$before_0$,''))<>length($before_0$'import_id',i.id,'state',i.state,'file_name',i.file_name,
    'source_items',v_source_items,'source_items_complete',v_source_items_complete,
    'source_item_count',v_source_item_count,'source_quantity_total',v_source_quantity_total,'source_unknown_quantity_count',v_source_unknown_quantity_count,$before_0$) THEN RAISE EXCEPTION 'CSV_SOURCE_POPULATION_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_0$'import_id',i.id,'state',i.state,'file_name',i.file_name,
    'source_items',v_source_items,'source_items_complete',v_source_items_complete,
    'source_item_count',v_source_item_count,'source_quantity_total',v_source_quantity_total,'source_unknown_quantity_count',v_source_unknown_quantity_count,$before_0$,$after_0$'import_id',i.id,'state',i.state,'file_name',i.file_name,$after_0$);
 IF length(body)-length(replace(body,$before_1$ -- Full CSV source population is separate from paginated physical decisions.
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
 return jsonb_build_object('sector_id',selected$before_1$,''))<>length($before_1$ -- Full CSV source population is separate from paginated physical decisions.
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
 return jsonb_build_object('sector_id',selected$before_1$) THEN RAISE EXCEPTION 'CSV_SOURCE_POPULATION_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_1$ -- Full CSV source population is separate from paginated physical decisions.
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
 return jsonb_build_object('sector_id',selected$before_1$,$after_1$ return jsonb_build_object('sector_id',selected$after_1$);
 IF length(body)-length(replace(body,$before_2$code text; data jsonb;
 v_source_items jsonb:='[]'::jsonb; v_source_item_count bigint:=0; v_source_quantity_total bigint:=0;
 v_source_unknown_quantity_count bigint:=0; v_source_metadata_conflict boolean:=false; v_source_items_complete boolean:=false;
 v_source_summary jsonb; v_expected_source_count numeric; v_expected_source_quantity numeric;$before_2$,''))<>length($before_2$code text; data jsonb;
 v_source_items jsonb:='[]'::jsonb; v_source_item_count bigint:=0; v_source_quantity_total bigint:=0;
 v_source_unknown_quantity_count bigint:=0; v_source_metadata_conflict boolean:=false; v_source_items_complete boolean:=false;
 v_source_summary jsonb; v_expected_source_count numeric; v_expected_source_quantity numeric;$before_2$) THEN RAISE EXCEPTION 'CSV_SOURCE_POPULATION_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_2$code text; data jsonb;
 v_source_items jsonb:='[]'::jsonb; v_source_item_count bigint:=0; v_source_quantity_total bigint:=0;
 v_source_unknown_quantity_count bigint:=0; v_source_metadata_conflict boolean:=false; v_source_items_complete boolean:=false;
 v_source_summary jsonb; v_expected_source_count numeric; v_expected_source_quantity numeric;$before_2$,$after_2$code text; data jsonb;$after_2$);
 IF md5(body)<>'c4f4edabfe614931d95a59f542867fa4' THEN RAISE EXCEPTION 'CSV_SOURCE_POPULATION_TARGET_DRIFT'; END IF;
 definition:=pg_get_functiondef(proc.oid);
 IF strpos(definition,'$function$'||proc.prosrc||'$function$')=0 THEN RAISE EXCEPTION 'CSV_SOURCE_POPULATION_DEFINITION_DRIFT'; END IF;
 EXECUTE replace(definition,'$function$'||proc.prosrc||'$function$','$function$'||body||'$function$');
 IF (SELECT md5(p.prosrc)<>'c4f4edabfe614931d95a59f542867fa4' OR (to_jsonb(p)-'prosrc') IS DISTINCT FROM saved FROM pg_proc p WHERE p.oid=proc.oid)
 THEN RAISE EXCEPTION 'CSV_SOURCE_POPULATION_VERIFICATION_FAILED'; END IF;
END $csv_source_population$;
NOTIFY pgrst,'reload schema';
COMMIT;
