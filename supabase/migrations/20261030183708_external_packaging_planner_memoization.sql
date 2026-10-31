-- Memoize canonical route resolution from the captured batch population and evaluate conflict classification once.
-- Authorization, matching, original route arrays, decisions, fingerprints and all business writes remain unchanged.
-- CREATE OR REPLACE keeps the function identity and grants; assert all catalog metadata before/after.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='15s';
DO $migration$
DECLARE
  target_oid oid := pg_catalog.to_regprocedure('private.external_packaging_plan(uuid,bytea,jsonb)');
  previous_metadata jsonb;
  resulting_metadata jsonb;
BEGIN
  IF target_oid IS NULL OR pg_catalog.md5(pg_catalog.pg_get_functiondef(target_oid)) IS DISTINCT FROM '215fe38e5ea72e866ec66c994942e883' THEN
    RAISE EXCEPTION 'EXTERNAL_PACKAGING_PLANNER_SOURCE_DRIFT';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid=target_oid
    AND pg_catalog.pg_get_userbyid(p.proowner)='postgres'
    AND p.proacl::text='{postgres=X/postgres}'
    AND p.prosecdef AND p.provolatile='v'
    AND p.proconfig=ARRAY['search_path=pg_catalog']::text[]) THEN
    RAISE EXCEPTION 'EXTERNAL_PACKAGING_PLANNER_METADATA_DRIFT';
  END IF;
  SELECT pg_catalog.to_jsonb(p)-'prosrc' INTO previous_metadata FROM pg_catalog.pg_proc p WHERE p.oid=target_oid;
  EXECUTE $replacement$CREATE OR REPLACE FUNCTION private.external_packaging_plan(p_batch_id uuid, p_bytes bytea, p_mapping jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare selected uuid; mapping_index integer; mapping_key text; column_count integer; lot_code text; d jsonb; totals jsonb; v record; ref record; g record; request_row record;
 physical_count integer; item_count integer; spec_count integer; v_candidate_ids uuid[]; eligible_ids uuid[]; physical_id uuid; reference_spec jsonb; failure text;
 group_context jsonb; requested integer; unit integer; allocated integer; target_root uuid; v_resolution jsonb; resolution_map jsonb; source_key text; reused_import_id uuid;
begin
 if jsonb_typeof(coalesce(p_mapping->'resolutions','{}'))<>'object' then raise exception 'Resoluções inválidas.';end if;
 resolution_map:=coalesce(p_mapping->'resolutions','{}');
 p_mapping:=p_mapping-'resolutions';
 selected:=private.external_packaging_authorize(p_batch_id,true);
 select general_lot_code into lot_code from public.promob_import_batches where id=p_batch_id and lower(btrim(status)) in('completed','processed','imported');
 if nullif(btrim(lot_code),'') is null then raise exception 'A importação do lote ainda não foi concluída.';end if;
 if exists(select 1 from private.external_packaging_imports where batch_id=p_batch_id and state='applying') then
  raise exception 'Existe uma conciliação em andamento. Retome a aplicação antes de enviar outro arquivo.';end if;
 drop table if exists pg_temp.external_packaging_csv;
 create temp table external_packaging_csv on commit drop as select * from private.external_packaging_csv_rows(p_bytes);
 select jsonb_array_length(cells) into column_count from pg_temp.external_packaging_csv where row_number=1;
 if column_count is null or (select count(*) from pg_temp.external_packaging_csv)<1 then raise exception 'O arquivo precisa de cabeçalho e peças faltantes.';end if;
 -- Identity is either an actual physical barcode or a complete Item that is
 -- unique within this lot and order. Description/customer only validate identity.
 if jsonb_typeof(p_mapping) is distinct from 'object' then raise exception 'Mapeamento de colunas inválido.';end if;
 for mapping_key in select unnest(array['identifier','lot','order','quantity','machining','description','customer']) loop
  if p_mapping->>mapping_key is not null and p_mapping->>mapping_key !~ '^(-1|[0-9]+)$' then
   raise exception 'Índice de coluna inválido: %.',mapping_key;end if;
  mapping_index:=coalesce((p_mapping->>mapping_key)::integer,-1);
  if mapping_index < -1 or mapping_index>=column_count then raise exception 'Coluna fora do arquivo: %.',mapping_key;end if;
  if mapping_key in('lot','order','quantity') and mapping_index<0 then raise exception 'Mapeie lote, pedido e quantidade.';end if;
 end loop;
 if coalesce((p_mapping->>'identifier')::integer,-1)<0 and coalesce((p_mapping->>'machining')::integer,-1)<0
  and (coalesce((p_mapping->>'description')::integer,-1)<0 or coalesce((p_mapping->>'customer')::integer,-1)<0) then
  raise exception 'Mapeie código de barras, Item/usinagem completo ou descrição + cliente, além de lote, pedido e quantidade.';end if;
 if (select count(*)<>count(distinct value::integer) from jsonb_each_text(p_mapping)
   where key in('identifier','lot','order','quantity','machining','description','customer') and value::integer>=0) then
  raise exception 'Cada informação deve usar uma coluna diferente.';end if;
 drop table if exists pg_temp.external_packaging_population;
 create temp table external_packaging_population on commit drop as
 select a.root_piece_id,p.id piece_id,r.traceability_code root_barcode,p.traceability_code,coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number) order_number,
  p.piece_name,r.piece_name original_description,coalesce(nullif(btrim(r.customer_name),''),nullif(btrim(ro.customer_name),'')) original_customer,
  coalesce(nullif(r.piece_code,''),p.piece_code) machining_code,p.route_steps,p.completed_steps,to_jsonb(p) before_state,a.open_replacement_id,a.replacement_pending,
  upper(regexp_replace(btrim(r.piece_name),'[[:space:]]+',' ','g')) description_key,
  upper(regexp_replace(coalesce(nullif(btrim(r.customer_name),''),nullif(btrim(ro.customer_name),'')),'[[:space:]]+',' ','g')) customer_key,
  null::jsonb specification,
  coalesce((r.width>0 and coalesce(nullif(r.length,0),r.height)>0) and r.thickness>0 and nullif(btrim(r.material),'') is not null,false) specification_ready,
  false packaging_done,0::integer packaging_index
 from public.production_piece_accounting_for_scope(p_batch_id,null) a
 join public.production_pieces r on r.id=a.root_piece_id
 join public.production_pieces p on p.id=a.leaf_piece_id
 left join public.production_lots rl on rl.id=r.lot_id
 left join public.production_orders ro on ro.id=coalesce(r.production_order_id,rl.production_order_id,rl.order_id)
 left join public.production_lots l on l.id=p.lot_id
 left join public.production_orders o on o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 where p.pcp_import_batch_id=p_batch_id and coalesce(p.status,'') not in('cancelled') and coalesce(r.status,'')<>'cancelled';
 -- Memoize this statement's canonical route resolution per distinct raw value.
 -- The authoritative normalizer remains unchanged and is evaluated once/key.
 drop table if exists pg_temp.external_packaging_route_codes;
 create temp table external_packaging_route_codes(input text primary key,code text) on commit drop;
 insert into pg_temp.external_packaging_route_codes(input,code)
 select input,public.normalize_route_step_code(input)
 from (select distinct coalesce(step,'') input
  from pg_temp.external_packaging_population piece
  cross join lateral unnest(coalesce(piece.route_steps,'{}')||coalesce(piece.completed_steps,'{}')) step
 ) distinct_inputs;
 analyze pg_temp.external_packaging_route_codes;
 update pg_temp.external_packaging_population p set
  packaging_done=coalesce(p.before_state->>'packaging_status'='packed' or p.before_state->>'status' in('packed','inspected','ready_for_shipping','shipped')
    or exists(select 1 from unnest(p.completed_steps) z where (select route_code.code from pg_temp.external_packaging_route_codes route_code where route_code.input=coalesce(z,''))='packaging'),false),
  packaging_index=coalesce((select max(ord)::integer from unnest(p.route_steps) with ordinality s(step,ord) where (select route_code.code from pg_temp.external_packaging_route_codes route_code where route_code.input=coalesce(step,''))='packaging'),0);
 if not exists(select 1 from pg_temp.external_packaging_population) then raise exception 'Lote sem composição física para conciliar.';end if;
 if (select count(*) from pg_temp.external_packaging_population)>20000 then raise exception 'Conciliação limitada a 20.000 peças por lote.';end if;
 if exists(select 1 from public.production_pieces p where p.pcp_import_batch_id=p_batch_id and not private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(p))) then
  raise exception 'Composição do lote fora do setor selecionado.' using errcode='42501';end if;
 update pg_temp.external_packaging_population set specification_ready=false where specification->>'drawing_ambiguous'='true' or specification->>'origin_available'='false';
 create unique index on pg_temp.external_packaging_population(root_piece_id);
 create index on pg_temp.external_packaging_population(piece_id);
 create index on pg_temp.external_packaging_population(order_number,upper(btrim(machining_code)));
 drop table if exists pg_temp.external_packaging_aliases;
 create temp table external_packaging_aliases on commit drop as
 select distinct upper(btrim(code)) code,p.root_piece_id,p.piece_id from pg_temp.external_packaging_population p
 cross join lateral unnest(array[p.root_barcode,p.traceability_code]) code where nullif(btrim(code),'') is not null
 union select distinct upper(btrim(t.tag_value)),p.root_piece_id,p.piece_id from pg_temp.external_packaging_population p
 join public.production_tags t on t.piece_id=p.piece_id and t.active is true where nullif(btrim(t.tag_value),'') is not null;
 create index on pg_temp.external_packaging_aliases(code);
 create index on pg_temp.external_packaging_population(order_number,description_key,customer_key);
 drop table if exists pg_temp.external_packaging_requests;
 create temp table external_packaging_requests on commit drop as
 with source as (
  select row_number source_row,
   case when coalesce((p_mapping->>'identifier')::integer,-1)>=0 then nullif(btrim(cells->>(p_mapping->>'identifier')::integer),'') end identifier,
   btrim(cells->>(p_mapping->>'lot')::integer) lot,btrim(cells->>(p_mapping->>'order')::integer) order_code,
   case when coalesce((p_mapping->>'machining')::integer,-1)>=0 then nullif(btrim(cells->>(p_mapping->>'machining')::integer),'') end source_machining,
   case when coalesce((p_mapping->>'description')::integer,-1)>=0 then nullif(btrim(cells->>(p_mapping->>'description')::integer),'') end source_description,
   case when coalesce((p_mapping->>'customer')::integer,-1)>=0 then nullif(btrim(cells->>(p_mapping->>'customer')::integer),'') end source_customer,
   btrim(cells->>(p_mapping->>'quantity')::integer) quantity_text,jsonb_array_length(cells)=column_count valid_columns
  from pg_temp.external_packaging_csv where row_number>1
 ), parsed as (
  select *,case when quantity_text ~ '^0*[1-9][0-9]*([.,]0+)?$' then replace(quantity_text,',','.')::numeric end source_quantity,
   upper(regexp_replace(source_description,'[[:space:]]+',' ','g')) description_key,
   upper(regexp_replace(source_customer,'[[:space:]]+',' ','g')) customer_key
  from source
 ) select *,case when identifier is null then 1 else count(*) over(partition by upper(identifier)) end occurrences,
  sum(source_quantity) over(partition by order_code,upper(source_machining),description_key,customer_key) item_amount, row_number() over(partition by order_code,upper(source_machining),description_key,customer_key,source_quantity order by source_row) source_occurrence,
  null::uuid root_piece_id,null::uuid piece_id,null::text match_method,null::text group_key,
  null::uuid[] candidate_ids,null::jsonb specification,null::text reason,null::jsonb resolution
 from parsed;
 -- Source-row updates and duplicate reservations must be indexed. Without
 -- these indexes the row loop repeatedly scans the entire uploaded request set.
 create unique index on pg_temp.external_packaging_requests(source_row);
 create index on pg_temp.external_packaging_requests(root_piece_id);
 create index on pg_temp.external_packaging_requests(group_key);
 analyze pg_temp.external_packaging_population;
 analyze pg_temp.external_packaging_aliases;
 analyze pg_temp.external_packaging_requests;
 -- Validate the cardinality before creating any per-unit allocations.
 if (select coalesce(sum(source_quantity),0)>20000 from pg_temp.external_packaging_requests) then
  raise exception 'O arquivo excede 20.000 unidades faltantes; nenhuma quantidade foi expandida.';end if;
 for v in select * from pg_temp.external_packaging_requests order by source_row loop
  failure:=null;physical_count:=0;item_count:=0;physical_id:=null;v_candidate_ids:=null;reference_spec:=null;
  if not v.valid_columns then failure:='Colunas diferentes do cabeçalho.';
  elsif v.lot is distinct from lot_code then failure:='Lote do arquivo diferente do lote selecionado.';
  elsif nullif(v.order_code,'') is null then failure:='Pedido ausente.';
  elsif v.occurrences<>1 then failure:='Código de barras repetido no arquivo.';
  elsif v.source_quantity is null or v.source_quantity<1 or v.source_quantity>20000 then failure:='Quantidade deve ser inteira, positiva e limitada a 20.000 unidades.';
  elsif coalesce((p_mapping->>'description')::integer,-1)>=0 and v.source_description is null then failure:='Descrição ausente na origem.';
  elsif coalesce((p_mapping->>'customer')::integer,-1)>=0 and v.source_customer is null then failure:='Cliente ausente na origem.';
  else
   select count(*),(array_agg(a.root_piece_id))[1] into physical_count,physical_id
    from pg_temp.external_packaging_aliases a where a.code=upper(v.identifier);
   select count(*) into item_count from pg_temp.external_packaging_population x
    where x.order_number=v.order_code and upper(btrim(x.machining_code))=upper(v.source_machining);
   if physical_count>1 then failure:='Código de barras corresponde a mais de uma peça física.';
   elsif physical_count=1 and v.source_quantity>1 then failure:='Código físico conhecido admite quantidade 1; informe o grupo por Item, cliente e descrição sem esse código.';
   elsif physical_count=1 and v.source_quantity=1 then
    select * into ref from pg_temp.external_packaging_population where root_piece_id=physical_id;
    if v.occurrences<>1 then failure:='Código de barras repetido no arquivo.';
    elsif v.order_code is distinct from ref.order_number then failure:='Pedido divergente da peça física.';
    elsif v.source_machining is not null and upper(v.source_machining) is distinct from upper(btrim(ref.machining_code)) then failure:='Item/usinagem divergente da peça física localizada.';
    else
     update pg_temp.external_packaging_requests set root_piece_id=ref.root_piece_id,piece_id=ref.piece_id,match_method='barcode' where source_row=v.source_row;
    end if;
   elsif item_count=1 and v.source_quantity=1 and v.item_amount=1 then
    select * into ref from pg_temp.external_packaging_population x where x.order_number=v.order_code and upper(btrim(x.machining_code))=upper(v.source_machining);
    update pg_temp.external_packaging_requests set root_piece_id=ref.root_piece_id,piece_id=ref.piece_id,match_method='order_item' where source_row=v.source_row;
   else
    -- The operator explicitly authorized logical unit equivalence, not a claim
    -- that a physical barcode was observed. Every specification field compares.
    if v.source_description is null or v.source_customer is null then
     failure:='Conciliação por quantidade exige cliente e descrição completos.';
    else
     -- Exact Item/barcode paths do not need expensive origin/drawing signatures.
     -- Compute a signature once, only for the compatible groups being examined.
     update pg_temp.external_packaging_population x set
      specification=private.external_packaging_specification(x.root_piece_id,x.piece_id)
      where x.specification is null and x.order_number=v.order_code
       and (upper(btrim(x.machining_code))=upper(v.source_machining)
         or (x.description_key=v.description_key and x.customer_key=v.customer_key));
     update pg_temp.external_packaging_population x set specification_ready=false
      where x.order_number=v.order_code and (x.specification->>'drawing_ambiguous'='true' or x.specification->>'origin_available'='false');
     if item_count>0 then
      select count(distinct x.specification),(array_agg(x.root_piece_id order by x.root_piece_id))[1]
       into spec_count,physical_id from pg_temp.external_packaging_population x
       where x.order_number=v.order_code and upper(btrim(x.machining_code))=upper(v.source_machining);
     else
      select count(distinct x.specification),(array_agg(x.root_piece_id order by x.root_piece_id))[1]
       into spec_count,physical_id from pg_temp.external_packaging_population x
       where x.order_number=v.order_code and x.description_key=v.description_key and x.customer_key=v.customer_key;
     end if;
     if spec_count<>1 then failure:='Não há um único grupo de especificações compatíveis no lote e pedido.';
     else
      select * into ref from pg_temp.external_packaging_population where root_piece_id=physical_id;
      if not ref.specification_ready then failure:='Grupo sem medidas positivas, espessura ou material confiáveis no PCP.';
      elsif ref.description_key is distinct from v.description_key then failure:='Descrição divergente da origem da peça física.';
      elsif ref.customer_key is distinct from v.customer_key then failure:='Cliente divergente da origem da peça física.';
      else
       reference_spec:=ref.specification;
       select array_agg(x.root_piece_id order by x.root_piece_id) into v_candidate_ids from pg_temp.external_packaging_population x
        where x.order_number=v.order_code and x.specification=reference_spec;
       update pg_temp.external_packaging_requests set
        match_method=case when item_count>0 then 'order_item_group' else 'order_spec_group' end,
        group_key=encode(sha256(convert_to(reference_spec::text,'UTF8')),'hex'),candidate_ids=v_candidate_ids,specification=reference_spec
        where source_row=v.source_row;
      end if;
     end if;
    end if;
   end if;
   -- Optional source fields always constrain exact identity too.
   if failure is null and (physical_count=1 and v.source_quantity=1 or item_count=1 and v.source_quantity=1 and v.item_amount=1) then
    if coalesce((p_mapping->>'description')::integer,-1)>=0 and v.description_key is distinct from ref.description_key then failure:='Descrição divergente da origem da peça física.';
    elsif coalesce((p_mapping->>'customer')::integer,-1)>=0 and v.customer_key is distinct from ref.customer_key then failure:='Cliente divergente da origem da peça física.';end if;
   end if;
  end if;
  if failure is not null then update pg_temp.external_packaging_requests set reason=failure where source_row=v.source_row;end if;
 end loop;
 -- Only genuinely unmatched, structurally valid source rows can be resolved.
 -- A human may assert a composition link or an item outside this PCP; neither is
 -- inferred from a similar name or the raw material's sheet dimensions.
 for v in select * from pg_temp.external_packaging_requests
  where reason='Não há um único grupo de especificações compatíveis no lote e pedido.' loop
  source_key:=encode(sha256(convert_to(jsonb_build_array(v.order_code,upper(v.source_machining),v.description_key,v.customer_key,v.source_quantity::integer,v.source_occurrence)::text,'UTF8')),'hex');
  reused_import_id:=null;
  v_resolution:=resolution_map->source_key;
  if v_resolution is null then
   select i.mapping->'resolutions'->source_key,i.id into v_resolution,reused_import_id from private.external_packaging_imports i
    where i.batch_id=p_batch_id and i.state='completed' and i.mapping->'resolutions' ? source_key
    order by i.completed_at desc,i.id desc limit 1;
  end if;
  if v_resolution is null then continue;end if;
  if jsonb_typeof(v_resolution)<>'object' or v_resolution->>'mode' is null or v_resolution->>'mode' not in('components','outside_pcp')
   or length(btrim(coalesce(v_resolution->>'reason','')))<10 or length(v_resolution->>'reason')>1000
   or nullif(v_resolution->>'reviewed_by','') is null then raise exception 'Resolução sem tipo, responsável ou justificativa válida.';end if;
  if not exists(select 1 from pg_temp.external_packaging_population x where x.order_number=v.order_code) then
   raise exception 'Pedido da resolução não pertence à composição deste lote.';end if;
  if exists(select 1 from pg_temp.external_packaging_population x where x.order_number=v.order_code and upper(btrim(x.machining_code))=upper(v.source_machining)) then
   raise exception 'Item conhecido não pode ser excluído ou substituído por resolução manual.';end if;
  if v_resolution->>'mode'='components' then
   if jsonb_typeof(v_resolution->'root_piece_ids') is distinct from 'array' or jsonb_array_length(v_resolution->'root_piece_ids') not between 1 and 500 then
    raise exception 'Selecione de 1 a 500 componentes reais do mesmo pedido.';end if;
   select array_agg(value::uuid order by value::uuid) into v_candidate_ids from jsonb_array_elements_text(v_resolution->'root_piece_ids');
   if cardinality(v_candidate_ids)<>(select count(distinct z) from unnest(v_candidate_ids) z)
    or cardinality(v_candidate_ids)<>(select count(*) from pg_temp.external_packaging_population x where x.root_piece_id=any(v_candidate_ids) and x.order_number=v.order_code) then
    if reused_import_id is not null then continue;end if;
    raise exception 'Componentes repetidos, fora do lote ou de outro pedido.';end if;
   update pg_temp.external_packaging_population x set specification=private.external_packaging_specification(x.root_piece_id,x.piece_id)
    where x.root_piece_id=any(v_candidate_ids) and specification is null;
   -- A verified composition is reusable only while its actual specifications
   -- still agree with the accepted decision. Stale learning becomes reviewable.
   if reused_import_id is not null and exists(
    select 1 from pg_temp.external_packaging_population x where x.root_piece_id=any(v_candidate_ids)
     and not exists(select 1 from private.external_packaging_decisions history
      where history.import_id=reused_import_id and history.root_piece_id=x.root_piece_id
       and history.match_context->>'source_key'=source_key
       and history.match_context->'specification'=x.specification)
   ) then continue;end if;
  else
   if jsonb_array_length(coalesce(v_resolution->'root_piece_ids','[]'))<>0 then raise exception 'Item fora do PCP não recebe componentes.';end if;
   v_candidate_ids:=null;
  end if;
  update pg_temp.external_packaging_requests set reason=null,match_method=case when v_resolution->>'mode'='components' then 'manual_components' else 'outside_pcp' end,
   candidate_ids=v_candidate_ids,resolution=v_resolution||jsonb_build_object('source_key',source_key,'source_order',v.order_code)
   where source_row=v.source_row;
 end loop;
 -- A structurally valid unmatched source item is accepted under the official
 -- lot + order rule. Stronger matches and reviewed compositions above win.
 -- The source item remains a pending finished product of this order, separate
 -- from the PCP units. Only the physical complement receives completion.
 for v in select * from pg_temp.external_packaging_requests
  where reason='Não há um único grupo de especificações compatíveis no lote e pedido.' loop
  if not exists(select 1 from pg_temp.external_packaging_population x where x.order_number=v.order_code) then continue;end if;
  -- Known physical Items with incompatible groups still require their actual
  -- quantity/specification resolution; do not turn them into external products.
  if exists(select 1 from pg_temp.external_packaging_population x where x.order_number=v.order_code
    and upper(btrim(x.machining_code))=upper(v.source_machining)) then continue;end if;
  source_key:=encode(sha256(convert_to(jsonb_build_array(v.order_code,upper(v.source_machining),v.description_key,v.customer_key,v.source_quantity::integer,v.source_occurrence)::text,'UTF8')),'hex');
  -- A stale explicitly reviewed composition must be reviewed again, rather
  -- than silently discarded by an automatic fallback.
  if resolution_map ? source_key or exists(select 1 from private.external_packaging_imports i
    where i.batch_id=p_batch_id and i.state='completed' and i.mapping->'resolutions' ? source_key) then continue;end if;
  update pg_temp.external_packaging_requests set reason=null,match_method='order_scope',
   resolution=jsonb_build_object('association','official_lot_order','source_key',source_key,'source_lot',lot_code,
    'source_order',v.order_code,'unit_identity_proven',false,'physical_component_linked',false,
    'reason','Faltante do relatório oficial associado por lote + pedido; sem vínculo físico de componente no PCP.')
   where source_row=v.source_row;
 end loop;
 -- Unit references remain exclusive. Distinct overlapping groups are rejected
 -- rather than counting a reservation twice or assuming a hidden assembly BOM.
 update pg_temp.external_packaging_requests x set reason='Duas ou mais linhas do CSV correspondem à mesma peça física.'
  where x.reason is null and x.root_piece_id is not null and (select count(*) from pg_temp.external_packaging_requests y where y.root_piece_id=x.root_piece_id)>1;
 update pg_temp.external_packaging_requests x set reason='Grupo sobreposto a outra referência ou grupo; revise a composição do arquivo.'
  where x.reason is null and x.group_key is not null and (
   exists(select 1 from pg_temp.external_packaging_requests y where y.reason is null and y.root_piece_id=any(x.candidate_ids))
   or exists(select 1 from pg_temp.external_packaging_requests y where y.group_key is not null and y.group_key<>x.group_key and y.candidate_ids && x.candidate_ids));
 drop table if exists pg_temp.external_packaging_groups;
 create temp table external_packaging_groups(group_key text primary key,candidate_ids uuid[],match_context jsonb) on commit drop;
 drop table if exists pg_temp.external_packaging_allocations;
 create temp table external_packaging_allocations(root_piece_id uuid,piece_id uuid,source_row integer,identifier text,source_machining text,
  source_description text,source_customer text,source_quantity integer,source_unit integer,match_method text,match_context jsonb) on commit drop;
 insert into pg_temp.external_packaging_allocations
 select root_piece_id,piece_id,source_row,identifier,source_machining,source_description,source_customer,source_quantity::integer,1,match_method,'{}'::jsonb
 from pg_temp.external_packaging_requests where reason is null and root_piece_id is not null;
 insert into pg_temp.external_packaging_allocations
 select x.root_piece_id,x.piece_id,r.source_row,r.identifier,r.source_machining,r.source_description,r.source_customer,r.source_quantity::integer,
  row_number() over(partition by r.source_row order by x.root_piece_id)::integer,'manual_components',
  r.resolution||jsonb_build_object('unit_identity_proven',false,'specification',x.specification,'association','responsible_declared_composition')
 from pg_temp.external_packaging_requests r join pg_temp.external_packaging_population x on x.root_piece_id=any(r.candidate_ids)
 where r.reason is null and r.match_method='manual_components';
 for g in select distinct group_key from pg_temp.external_packaging_requests where reason is null and group_key is not null order by group_key loop
  select x.candidate_ids,x.specification into v_candidate_ids,reference_spec from pg_temp.external_packaging_requests x where x.group_key=g.group_key and x.reason is null order by source_row limit 1;
  select sum(source_quantity)::integer into requested from pg_temp.external_packaging_requests where group_key=g.group_key and reason is null;
  select array_agg(x.root_piece_id order by x.root_piece_id) into eligible_ids from pg_temp.external_packaging_population x where x.root_piece_id=any(v_candidate_ids) and not x.packaging_done;
  if requested>coalesce(cardinality(eligible_ids),0) then
   update pg_temp.external_packaging_requests set reason='Quantidade faltante excede as unidades equivalentes ainda não embaladas.' where group_key=g.group_key;
   continue;
  end if;
  group_context:=jsonb_build_object('group_key',g.group_key,'group_population',cardinality(v_candidate_ids),'group_missing_requested',requested,
   'aggregate_packaging_proven',true,'unit_identity_proven',false,'allocation_order','root_piece_id','specification',reference_spec);
  insert into pg_temp.external_packaging_groups values(g.group_key,v_candidate_ids,group_context);
  allocated:=0;
  for request_row in select * from pg_temp.external_packaging_requests where group_key=g.group_key and reason is null order by source_row loop
   for unit in 1..request_row.source_quantity::integer loop
    allocated:=allocated+1;target_root:=eligible_ids[allocated];
    insert into pg_temp.external_packaging_allocations
    select x.root_piece_id,x.piece_id,request_row.source_row,request_row.identifier,request_row.source_machining,request_row.source_description,request_row.source_customer,request_row.source_quantity::integer,unit,request_row.match_method,
     group_context||jsonb_build_object('source_quantity',request_row.source_quantity,'source_unit',unit)
    from pg_temp.external_packaging_population x where x.root_piece_id=target_root;
   end loop;
  end loop;
 end loop;
 -- A composition cannot reserve an already pinned or group-allocated root twice.
 if exists(select 1 from pg_temp.external_packaging_allocations group by root_piece_id having count(*)>1) then
  raise exception 'Duas linhas reservam o mesmo componente. Revise os vínculos de composição.';end if;
 -- Every root has one physical decision; invalid CSV rows remain explicit and
 -- block the entire complement before any unit or replacement can be changed.
 with decisions as (
 select root_piece_id,piece_id,source_row,identifier,source_machining,source_description,source_customer,source_quantity,source_unit,match_method,match_context,'missing'::text action,null::text reason
 from pg_temp.external_packaging_allocations
 union all
 select root_piece_id,piece_id,source_row,identifier,source_machining,source_description,source_customer,
  case when source_quantity between 1 and 20000 then source_quantity::integer end,null,coalesce(match_method,'unmatched'),jsonb_build_object('source_order',order_code,'source_occurrence',source_occurrence,'resolution_eligible',reason='Não há um único grupo de especificações compatíveis no lote e pedido.'),'invalid',reason
 from pg_temp.external_packaging_requests where reason is not null
 union all
 select null::uuid,null::uuid,source_row,identifier,source_machining,source_description,source_customer,source_quantity::integer,null,match_method,resolution,'external',null
 from pg_temp.external_packaging_requests where reason is null and match_method in('outside_pcp','order_scope')
 union all
 select x.root_piece_id,x.piece_id,null,x.traceability_code,null,null,null,null,null,'complement',
  case when x.packaging_done then '{}'::jsonb else coalesce((select h.match_context from pg_temp.external_packaging_groups h where x.root_piece_id=any(h.candidate_ids)),'{}'::jsonb) end,'complete',null
 from pg_temp.external_packaging_population x where not exists(select 1 from pg_temp.external_packaging_allocations a where a.root_piece_id=x.root_piece_id)
  and not exists(select 1 from pg_temp.external_packaging_requests r where r.reason is not null and r.root_piece_id=x.root_piece_id)
 ), checked as materialized (
 select d.*,p.before_state,p.route_steps[1:p.packaging_index] route_prefix,
  case when d.action in('invalid','external') then d.reason
   when p.packaging_index=0 then 'Roteiro real sem etapa de embalagem; revise o cadastro.'
   when exists(select 1 from unnest(p.route_steps[1:p.packaging_index]) s where (select route_code.code from pg_temp.external_packaging_route_codes route_code where route_code.input=coalesce(s,''))='shipping') then 'Roteiro inconsistente: expedição antes da embalagem.'
   when coalesce((p.before_state->>'quantity')::numeric,1)<>1 then 'O cadastro agrupa múltiplas unidades; revise a identidade física antes de conciliar.'
   when coalesce((p.before_state->>'is_active')::boolean,true)=false then 'Peça inativa.'
   when (p.before_state->>'is_blocked')::boolean is true or p.before_state->>'status' in('blocked','rejected','rework','rework_pending','rework_in_progress','cancelled')
    or p.before_state->>'rework_status' in('pending','in_progress') then 'Peça com bloqueio, rejeição ou retrabalho ativo.'
   when exists(select 1 from public.quality_nonconformities q where q.piece_id=p.piece_id and coalesce(q.status,'') not in('closed','cancelled','resolved','completed')) then 'Não conformidade ainda aberta.'
   when d.action='missing' and (p.before_state->>'packaging_status'='packed' or p.before_state->>'status' in('packed','inspected','ready_for_shipping','shipped')
     or exists(select 1 from unnest(p.completed_steps) s where (select route_code.code from pg_temp.external_packaging_route_codes route_code where route_code.input=coalesce(s,''))='packaging')) then 'Arquivo lista como faltante uma peça já embalada; exige revisão, sem reabertura automática.'
   when exists(select 1 from public.production_lots l where l.id=(p.before_state->>'lot_id')::uuid and l.status in('cancelled','shipped','closed','blocked_for_shipping','blocked')) then 'Lote bloqueado, encerrado, cancelado ou expedido.'
   when exists(select 1 from public.production_orders o where o.id=coalesce((p.before_state->>'production_order_id')::uuid,(select coalesce(l.production_order_id,l.order_id) from public.production_lots l where l.id=(p.before_state->>'lot_id')::uuid)) and o.status in('cancelled','closed','shipped','blocked')) then 'Pedido bloqueado, encerrado, cancelado ou expedido.'
   else null end conflict_reason
 from decisions d left join pg_temp.external_packaging_population p using(piece_id,root_piece_id)
 ), final as (
 select root_piece_id,piece_id,source_row,identifier,source_machining,source_description,source_customer,source_quantity,source_unit,match_method,match_context || case when action='complete' then jsonb_build_object('replacement_completion',private.external_packaging_replacement_snapshot(root_piece_id,piece_id)) else '{}'::jsonb end match_context,case when action<>'invalid' and conflict_reason is not null then 'conflict' else action end action,
  coalesce(conflict_reason,reason) reason,before_state,coalesce(route_prefix,'{}') route_prefix from checked)
 select coalesce(jsonb_agg(to_jsonb(final) order by piece_id nulls last,source_row),'[]') into d from final;
 select jsonb_build_object('total',(select count(*) from pg_temp.external_packaging_population),'processed',0,
  'missing_count',count(*) filter(where e->>'action'='missing'), 'completion_count',count(*) filter(where e->>'action'='complete'),
  'conflict_count',count(*) filter(where e->>'action'='conflict'),'invalid_count',count(*) filter(where e->>'action'='invalid'),
  'external_missing_count',coalesce(sum((e->>'source_quantity')::integer) filter(where e->>'action'='external'),0),
  'order_scope_missing_count',coalesce(sum((e->>'source_quantity')::integer) filter(where e->>'action'='external' and e->>'match_method'='order_scope'),0),
  'outside_pcp_missing_count',coalesce(sum((e->>'source_quantity')::integer) filter(where e->>'action'='external' and e->>'match_method'='outside_pcp'),0),
  'replacement_completion_count',coalesce(sum(jsonb_array_length(e->'match_context'->'replacement_completion'->'orders')) filter(where e->>'action'='complete'),0),
  'matching_rule_version','official_lot_order_v1',
  'manual_component_count',count(*) filter(where e->>'match_method'='manual_components'),
  'exact_match_count',count(*) filter(where e->>'match_method'='barcode' and e->>'action'<>'invalid'),
  'compound_match_count',count(*) filter(where e->>'match_method'='order_item' and e->>'action'<>'invalid'),
  'group_match_count',count(*) filter(where e->>'match_method' in('order_item_group','order_spec_group') and e->>'action'<>'invalid'),
  'group_count',count(distinct e->'match_context'->>'group_key') filter(where e->>'action'<>'invalid'),
  'source_row_count',(select count(*) from pg_temp.external_packaging_requests),
  'declared_missing_quantity',(select coalesce(sum(source_quantity),0) from pg_temp.external_packaging_requests),
  'can_apply',count(*) filter(where e->>'action' in('conflict','invalid'))=0,
  'errors',coalesce(jsonb_agg(distinct e->>'reason') filter(where e->>'reason' is not null),'[]')) into totals from jsonb_array_elements(d) e;
 return jsonb_build_object('decisions',d,'summary',totals,'fingerprint',md5(d::text));
end $function$
$replacement$;
  SELECT pg_catalog.to_jsonb(p)-'prosrc' INTO resulting_metadata FROM pg_catalog.pg_proc p
    WHERE p.oid=pg_catalog.to_regprocedure('private.external_packaging_plan(uuid,bytea,jsonb)');
  IF resulting_metadata IS DISTINCT FROM previous_metadata THEN
    RAISE EXCEPTION 'EXTERNAL_PACKAGING_PLANNER_METADATA_CHANGED';
  END IF;
  IF pg_catalog.md5(pg_catalog.pg_get_functiondef(target_oid)) IS DISTINCT FROM 'bfae5abe581cc6ff5d94b0e9f15c5bd0' THEN
    RAISE EXCEPTION 'EXTERNAL_PACKAGING_PLANNER_RESULT_DRIFT';
  END IF;
END $migration$;
COMMIT;
