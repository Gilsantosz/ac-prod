begin;
-- Scoped, additive self-service resolutions. No manufactured scans or productivity.
do $$ begin
 if exists(select 1 from private.external_packaging_imports where state='applying') then raise exception 'UPGRADE_RUNNING';end if;
 if md5(pg_get_functiondef(to_regprocedure('private.external_packaging_plan(uuid,bytea,jsonb)'))) is distinct from '13110fad7f6d8cbd942e87ba5f0c711c' or (select proacl::text from pg_proc where oid=to_regprocedure('private.external_packaging_plan(uuid,bytea,jsonb)')) is distinct from '{postgres=X/postgres}' then raise exception 'SELF_SERVICE_SOURCE_DRIFT: private.external_packaging_plan(uuid,bytea,jsonb)';end if;
 if md5(pg_get_functiondef(to_regprocedure('private.external_packaging_preview(uuid,text,text,jsonb)'))) is distinct from 'b86444f3a85a6d2ba65fc8799178a4e9' or (select proacl::text from pg_proc where oid=to_regprocedure('private.external_packaging_preview(uuid,text,text,jsonb)')) is distinct from '{postgres=X/postgres,authenticated=X/postgres}' then raise exception 'SELF_SERVICE_SOURCE_DRIFT: private.external_packaging_preview(uuid,text,text,jsonb)';end if;
 if md5(pg_get_functiondef(to_regprocedure('private.external_packaging_apply(uuid)'))) is distinct from '56b0db224854883a8fc3c3953c136e43' or (select proacl::text from pg_proc where oid=to_regprocedure('private.external_packaging_apply(uuid)')) is distinct from '{postgres=X/postgres,authenticated=X/postgres}' then raise exception 'SELF_SERVICE_SOURCE_DRIFT: private.external_packaging_apply(uuid)';end if;
 if md5(pg_get_functiondef(to_regprocedure('private.external_packaging_summary(uuid)'))) is distinct from 'f7ffe2645dc7f54790b209bf672c8107' or (select proacl::text from pg_proc where oid=to_regprocedure('private.external_packaging_summary(uuid)')) is distinct from '{postgres=X/postgres}' then raise exception 'SELF_SERVICE_SOURCE_DRIFT: private.external_packaging_summary(uuid)';end if;
 if md5(pg_get_functiondef(to_regprocedure('private.external_packaging_get(uuid,integer)'))) is distinct from '46f3993b6f722f9a5ef0d1db3c5a903d' or (select proacl::text from pg_proc where oid=to_regprocedure('private.external_packaging_get(uuid,integer)')) is distinct from '{postgres=X/postgres,authenticated=X/postgres}' then raise exception 'SELF_SERVICE_SOURCE_DRIFT: private.external_packaging_get(uuid,integer)';end if;
end $$;
alter table private.external_packaging_decisions drop constraint external_packaging_decisions_action_check;
alter table private.external_packaging_decisions add constraint external_packaging_decisions_action_check check(action in('missing','complete','conflict','invalid','external'));
CREATE OR REPLACE FUNCTION private.external_packaging_plan(p_batch_id uuid, p_bytes bytea, p_mapping jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare selected uuid; mapping_index integer; mapping_key text; column_count integer; lot_code text; d jsonb; totals jsonb; v record; ref record; g record; request_row record;
 physical_count integer; item_count integer; spec_count integer; v_candidate_ids uuid[]; eligible_ids uuid[]; physical_id uuid; reference_spec jsonb; failure text;
 group_context jsonb; requested integer; unit integer; allocated integer; target_root uuid; v_resolution jsonb; resolution_map jsonb; source_key text;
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
 if column_count is null or (select count(*) from pg_temp.external_packaging_csv)<2 then raise exception 'O arquivo precisa de cabeçalho e peças faltantes.';end if;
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
  coalesce(p.packaging_status='packed' or p.status in('packed','inspected','ready_for_shipping','shipped')
    or exists(select 1 from unnest(p.completed_steps) z where public.normalize_route_step_code(z)='packaging'),false) packaging_done,
  coalesce((select max(ord)::integer from unnest(p.route_steps) with ordinality s(step,ord) where public.normalize_route_step_code(step)='packaging'),0) packaging_index
 from public.production_piece_accounting_for_scope(p_batch_id,null) a
 join public.production_pieces r on r.id=a.root_piece_id
 join public.production_pieces p on p.id=a.leaf_piece_id
 left join public.production_lots rl on rl.id=r.lot_id
 left join public.production_orders ro on ro.id=coalesce(r.production_order_id,rl.production_order_id,rl.order_id)
 left join public.production_lots l on l.id=p.lot_id
 left join public.production_orders o on o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 where p.pcp_import_batch_id=p_batch_id and coalesce(p.status,'') not in('cancelled') and coalesce(r.status,'')<>'cancelled';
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
  v_resolution:=resolution_map->source_key;
  if v_resolution is null then
   select i.mapping->'resolutions'->source_key into v_resolution from private.external_packaging_imports i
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
    raise exception 'Componentes repetidos, fora do lote ou de outro pedido.';end if;
   update pg_temp.external_packaging_population x set specification=private.external_packaging_specification(x.root_piece_id,x.piece_id)
    where x.root_piece_id=any(v_candidate_ids) and specification is null;
  else
   if jsonb_array_length(coalesce(v_resolution->'root_piece_ids','[]'))<>0 then raise exception 'Item fora do PCP não recebe componentes.';end if;
   v_candidate_ids:=null;
  end if;
  update pg_temp.external_packaging_requests set reason=null,match_method=case when v_resolution->>'mode'='components' then 'manual_components' else 'outside_pcp' end,
   candidate_ids=v_candidate_ids,resolution=v_resolution||jsonb_build_object('source_key',source_key,'source_order',v.order_code)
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
 select null::uuid,null::uuid,source_row,identifier,source_machining,source_description,source_customer,source_quantity::integer,null,'outside_pcp',resolution,'external',null
 from pg_temp.external_packaging_requests where reason is null and match_method='outside_pcp'
 union all
 select x.root_piece_id,x.piece_id,null,x.traceability_code,null,null,null,null,null,'complement',
  case when x.packaging_done then '{}'::jsonb else coalesce((select h.match_context from pg_temp.external_packaging_groups h where x.root_piece_id=any(h.candidate_ids)),'{}'::jsonb) end,'complete',null
 from pg_temp.external_packaging_population x where not exists(select 1 from pg_temp.external_packaging_allocations a where a.root_piece_id=x.root_piece_id)
  and not exists(select 1 from pg_temp.external_packaging_requests r where r.reason is not null and r.root_piece_id=x.root_piece_id)
 ), checked as (
 select d.*,p.before_state,p.route_steps[1:p.packaging_index] route_prefix,
  case when d.action in('invalid','external') then d.reason
   when p.packaging_index=0 then 'Roteiro real sem etapa de embalagem; revise o cadastro.'
   when exists(select 1 from unnest(p.route_steps[1:p.packaging_index]) s where public.normalize_route_step_code(s)='shipping') then 'Roteiro inconsistente: expedição antes da embalagem.'
   when coalesce((p.before_state->>'quantity')::numeric,1)<>1 then 'O cadastro agrupa múltiplas unidades; revise a identidade física antes de conciliar.'
   when coalesce((p.before_state->>'is_active')::boolean,true)=false then 'Peça inativa.'
   when (p.before_state->>'is_blocked')::boolean is true or p.before_state->>'status' in('blocked','rejected','rework','rework_pending','rework_in_progress','cancelled')
    or p.before_state->>'rework_status' in('pending','in_progress') then 'Peça com bloqueio, rejeição ou retrabalho ativo.'
   when exists(select 1 from public.quality_nonconformities q where q.piece_id=p.piece_id and coalesce(q.status,'') not in('closed','cancelled','resolved','completed')) then 'Não conformidade ainda aberta.'
   when d.action='complete' and (p.replacement_pending or p.before_state->>'replacement_status' in('requested','in_production')) then 'Reposição em aberto impede baixa automática da peça ausente do arquivo.'
   when d.action='missing' and (p.before_state->>'packaging_status'='packed' or p.before_state->>'status' in('packed','inspected','ready_for_shipping','shipped')
     or exists(select 1 from unnest(p.completed_steps) s where public.normalize_route_step_code(s)='packaging')) then 'Arquivo lista como faltante uma peça já embalada; exige revisão, sem reabertura automática.'
   when exists(select 1 from public.production_lots l where l.id=(p.before_state->>'lot_id')::uuid and l.status in('cancelled','shipped','closed','blocked_for_shipping','blocked')) then 'Lote bloqueado, encerrado, cancelado ou expedido.'
   when exists(select 1 from public.production_orders o where o.id=coalesce((p.before_state->>'production_order_id')::uuid,(select coalesce(l.production_order_id,l.order_id) from public.production_lots l where l.id=(p.before_state->>'lot_id')::uuid)) and o.status in('cancelled','closed','shipped','blocked')) then 'Pedido bloqueado, encerrado, cancelado ou expedido.'
   else null end conflict_reason
 from decisions d left join pg_temp.external_packaging_population p using(piece_id,root_piece_id)
 ), final as (
 select root_piece_id,piece_id,source_row,identifier,source_machining,source_description,source_customer,source_quantity,source_unit,match_method,match_context,case when action<>'invalid' and conflict_reason is not null then 'conflict' else action end action,
  coalesce(conflict_reason,reason) reason,before_state,coalesce(route_prefix,'{}') route_prefix from checked)
 select coalesce(jsonb_agg(to_jsonb(final) order by piece_id nulls last,source_row),'[]') into d from final;
 select jsonb_build_object('total',(select count(*) from pg_temp.external_packaging_population),'processed',0,
  'missing_count',count(*) filter(where e->>'action'='missing'), 'completion_count',count(*) filter(where e->>'action'='complete'),
  'conflict_count',count(*) filter(where e->>'action'='conflict'),'invalid_count',count(*) filter(where e->>'action'='invalid'),
  'external_missing_count',coalesce(sum((e->>'source_quantity')::integer) filter(where e->>'action'='external'),0),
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
end $function$;
CREATE OR REPLACE FUNCTION private.external_packaging_preview(p_batch_id uuid, p_file_name text, p_file_base64 text, p_mapping jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare selected uuid; bytes bytea; plan jsonb; import_id uuid; hash text;
begin
 if p_mapping ? 'resolutions' then
  if jsonb_typeof(p_mapping->'resolutions') is distinct from 'object' then raise exception 'Resoluções inválidas.';end if;
  p_mapping:=jsonb_set(p_mapping,'{resolutions}',coalesce((select jsonb_object_agg(key,value||jsonb_build_object('reviewed_by',auth.uid())) from jsonb_each(p_mapping->'resolutions')),'{}'));
 end if;
 selected:=private.external_packaging_authorize(p_batch_id,true);
 perform pg_advisory_xact_lock(hashtextextended('external_packaging/'||p_batch_id::text,0));
 if length(p_file_base64)>2796204 then raise exception 'Selecione um CSV de até 2 MB.';end if;
 bytes:=decode(p_file_base64,'base64');hash:=encode(sha256(bytes),'hex');
 select id into import_id from private.external_packaging_imports where batch_id=p_batch_id and file_hash=hash and mapping=p_mapping and (is_active or state='applying') order by created_at desc limit 1;
 if import_id is not null then return private.external_packaging_summary(import_id);end if;
 plan:=private.external_packaging_plan(p_batch_id,bytes,p_mapping);
 insert into private.external_packaging_imports(batch_id,sector_id,file_name,file_hash,file_bytes,mapping,created_by,summary,fingerprint)
 values(p_batch_id,selected,p_file_name,hash,bytes,p_mapping,auth.uid(),plan->'summary',plan->>'fingerprint') returning id into import_id;
 insert into private.external_packaging_decisions(import_id,root_piece_id,piece_id,source_row,identifier,source_machining,source_description,source_customer,source_quantity,source_unit,match_method,match_context,action,reason,before_state,route_prefix)
 select import_id,x.root_piece_id,x.piece_id,x.source_row,x.identifier,x.source_machining,x.source_description,x.source_customer,x.source_quantity,x.source_unit,x.match_method,x.match_context,x.action,x.reason,x.before_state,x.route_prefix
 from jsonb_to_recordset(plan->'decisions') as x(root_piece_id uuid,piece_id uuid,source_row integer,identifier text,source_machining text,source_description text,source_customer text,source_quantity integer,source_unit integer,match_method text,match_context jsonb,action text,reason text,before_state jsonb,route_prefix text[]);
 return private.external_packaging_summary(import_id);
end $function$;
CREATE OR REPLACE FUNCTION private.external_packaging_apply(p_import_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET lock_timeout TO '3s'
 SET statement_timeout TO '25s'
AS $function$
declare i private.external_packaging_imports; d private.external_packaging_decisions; p public.production_pieces; request_result jsonb; existing_id uuid; step text; remaining integer;
begin
 select * into i from private.external_packaging_imports where id=p_import_id;
 if not found then raise exception 'Conciliação não localizada.';end if;
 perform private.external_packaging_authorize(i.batch_id,true);
 perform pg_advisory_xact_lock(hashtextextended('external_packaging/'||i.batch_id::text,0));
 select * into i from private.external_packaging_imports where id=p_import_id for update;
 if i.state='completed' then return private.external_packaging_summary(i.id);end if;
 if i.state<>'applying' then raise exception 'Confirme a prévia antes de aplicar.';end if;
 update private.external_packaging_decisions set processed=true,result='external_missing',processed_at=now() where import_id=i.id and action='external' and not processed;
 insert into private.external_packaging_context values(txid_current(),auth.uid(),i.batch_id);
 for d in select * from private.external_packaging_decisions where import_id=i.id and not processed order by piece_id,id limit 25 for update loop
  -- Parent lifecycle changes serialize with this decision, just like piece changes.
  perform 1 from public.production_lots l where l.id=(d.before_state->>'lot_id')::uuid for share;
  perform 1 from public.production_orders o where o.id=coalesce((d.before_state->>'production_order_id')::uuid,(select coalesce(l.production_order_id,l.order_id) from public.production_lots l where l.id=(d.before_state->>'lot_id')::uuid)) for share;
  if d.match_context->>'unit_identity_proven'='false' then
   perform 1 from public.production_lots l where l.id=(select r.lot_id from public.production_pieces r where r.id=d.root_piece_id) for share;
   perform 1 from public.production_orders o where o.id=(select coalesce(r.production_order_id,l.production_order_id,l.order_id) from public.production_pieces r left join public.production_lots l on l.id=r.lot_id where r.id=d.root_piece_id) for share;
   perform 1 from public.production_pieces r where r.id=d.root_piece_id for share;
   perform 1 from public.pcp_import_rows origin join public.production_pieces root on root.id=d.root_piece_id
    where origin.batch_id=root.pcp_import_batch_id and origin.barcode_normalized=root.traceability_code for share of origin;
   perform 1 from public.pcp_piece_images image where image.batch_id=i.batch_id for share;
   if private.external_packaging_specification(d.root_piece_id,d.piece_id) is distinct from d.match_context->'specification' then
    raise exception 'A especificação original do grupo mudou após a prévia; revise a conciliação.' using errcode='40001';
   end if;
  end if;
  select * into p from public.production_pieces where id=d.piece_id for update;
  if not found or p.pcp_import_batch_id is distinct from i.batch_id then raise exception 'A composição do lote mudou. Aplicação interrompida para revisão.' using errcode='40001';end if;
  -- A real scan may add valid progress while the chunk waits; all other state
  -- changes are revalidated. An old preview cannot clear a new block or replacement.
  if (to_jsonb(p)-array['completed_steps','updated_at','current_stage','status']) is distinct from (d.before_state-array['completed_steps','updated_at','current_stage','status'])
   or p.status not in('planned','created','in_progress','in_production','completed','packed','inspected','ready_for_shipping','shipped','replacement_requested','replacement_in_production')
   or exists(select 1 from public.production_lots l where l.id=p.lot_id and l.status in('cancelled','closed','shipped','blocked','blocked_for_shipping'))
   or exists(select 1 from public.production_orders o where o.id=coalesce(p.production_order_id,(select coalesce(l.production_order_id,l.order_id) from public.production_lots l where l.id=p.lot_id)) and o.status in('cancelled','closed','shipped','blocked'))
   or p.is_blocked is true or p.rework_status in('pending','in_progress')
   or exists(select 1 from public.quality_nonconformities q where q.piece_id=p.id and coalesce(q.status,'') not in('closed','cancelled','resolved','completed')) then
   raise exception 'A peça % mudou ou recebeu bloqueio após a prévia. Bloco não aplicado; revise antes de retomar.',p.traceability_code using errcode='40001';end if;
  update private.external_packaging_decisions set apply_before_state=to_jsonb(p) where id=d.id;
  if d.action='missing' then
   if p.packaging_status='packed' or p.status in('packed','inspected','ready_for_shipping','shipped')
    or exists(select 1 from unnest(p.completed_steps) s where public.normalize_route_step_code(s)='packaging') then
    raise exception 'A peça faltante % foi embalada após a prévia. Bloco não aplicado.',p.traceability_code using errcode='40001';end if;
   select r.id into existing_id from public.replacement_orders r where (r.original_piece_id=p.id or r.replacement_piece_id=p.id) and r.status not in('completed','cancelled','Finalizada','Cancelada') order by r.created_at desc,r.id limit 1;
   if existing_id is not null then request_result:=jsonb_build_object('idempotent',true,'replacement_order_id',existing_id);
   else request_result:=public.request_piece_replacement_impl(jsonb_build_object('original_piece_id',p.id,'reason',case when d.match_context->>'unit_identity_proven'='false' then 'Demanda por quantidade equivalente; alocação lógica, identidade física não comprovada' else 'Peça não embalada na lista externa' end,
    'priority','normal','notes','Conciliação externa '||i.id::text||' | '||i.file_name||' | linha '||d.source_row||case when d.match_context->>'unit_identity_proven'='false' then ' | grupo '||(d.match_context->>'group_key')||' | quantidade da origem '||d.source_quantity||' | unidade lógica '||d.source_unit else '' end));end if;
   update private.external_packaging_decisions set processed=true,result=case when (request_result->>'idempotent')::boolean is true then 'replacement_existing' else 'replacement_requested' end,
    replacement_order_id=(request_result->>'replacement_order_id')::uuid,after_state=(select to_jsonb(x) from public.production_pieces x where id=p.id),processed_at=now() where id=d.id;
  elsif d.action='complete' then
   if p.status in('replacement_requested','replacement_in_production') then raise exception 'Reposição em aberto impede baixa externa.';end if;
   if exists(select 1 from unnest(p.completed_steps) s where public.normalize_route_step_code(s)='packaging') or p.status in('packed','inspected','ready_for_shipping','shipped') then
    update private.external_packaging_decisions set processed=true,result='already_completed',after_state=to_jsonb(p),processed_at=now() where id=d.id;
    continue;
   end if;
   foreach step in array d.route_prefix loop
    insert into private.external_packaging_evidence(import_id,piece_id,step_code,proven)
    values(i.id,p.id,public.normalize_route_step_code(step),public.normalize_route_step_code(step)='packaging' and coalesce(d.match_context->>'unit_identity_proven','true')<>'false') on conflict do nothing;
   end loop;
   -- Force the audited route trigger to recompute its two legitimate sources.
   update public.production_pieces set completed_steps=route_steps,current_stage='completed',
    packaging_status='packed',updated_at=now() where id=p.id;
   update private.external_packaging_decisions set processed=true,result='externally_completed',after_state=(select to_jsonb(x) from public.production_pieces x where id=p.id),processed_at=now() where id=d.id;
  else raise exception 'A prévia contém conflitos e não pode ser aplicada.';end if;
 end loop;
 delete from private.external_packaging_context where txid=txid_current();
 perform public.refresh_pcp_batch_progress(i.batch_id);
 select count(*) into remaining from private.external_packaging_decisions where import_id=i.id and not processed;
 if remaining=0 then
  if exists(select 1 from public.production_piece_accounting_for_scope(i.batch_id,null) a join public.production_pieces root on root.id=a.root_piece_id join public.production_pieces leaf on leaf.id=a.leaf_piece_id where root.status<>'cancelled' and leaf.status<>'cancelled' and leaf.pcp_import_batch_id=i.batch_id and not exists(select 1 from private.external_packaging_decisions decision_row where decision_row.import_id=i.id and decision_row.root_piece_id=a.root_piece_id)) then
   raise exception 'Novas peças entraram no lote durante a conciliação. O último bloco não foi aplicado; revise a composição.' using errcode='40001';end if;
  update private.external_packaging_imports set is_active=false where batch_id=i.batch_id and is_active;
  update private.external_packaging_imports set state='completed',is_active=true,completed_at=now() where id=i.id;
  insert into public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
  values(auth.uid(),'external_packaging.completed','promob_import_batches',i.batch_id::text,
   jsonb_build_object('import_id',i.id,'file_hash',i.file_hash,'origin','complete_missing_packaging_list','summary',i.summary),true);
 end if;
 return private.external_packaging_summary(i.id);
end $function$;
CREATE OR REPLACE FUNCTION private.external_packaging_summary(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 select i.summary||jsonb_build_object('id',i.id,'file_name',i.file_name,'file_hash',i.file_hash,'state',i.state,'created_at',i.created_at,
  'created_by',i.created_by,'confirmed_at',i.confirmed_at,'completed_at',i.completed_at,'is_active',i.is_active,
  'processed',(select count(*) from private.external_packaging_decisions d where d.import_id=i.id and d.processed and d.action<>'external'))
 from private.external_packaging_imports i where i.id=p_id
$function$;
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
  select d.piece_id,coalesce(p.traceability_code,d.identifier) traceability_code,d.identifier source_identifier,d.source_machining,d.source_description,d.source_customer,d.source_quantity,d.source_unit,d.match_method,d.match_context,coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number,d.match_context->>'source_order') order_number,p.piece_name,d.source_row,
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
  'pending_rows',(select coalesce(jsonb_agg(jsonb_build_object('source_row',d.source_row,'source_machining',d.source_machining,'source_description',d.source_description,'order_number',d.match_context->>'source_order') order by d.source_row),'[]') from private.external_packaging_decisions d where d.import_id=latest_id and d.action='invalid' and d.match_context->>'resolution_eligible'='true'),
  'rows',data,'has_more',(select count(*)>p_offset+100 from private.external_packaging_decisions where import_id=latest_id and source_row is not null));
end $function$;

create function public.get_external_packaging_resolution_v1(p_import_id uuid,p_source_row integer) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog as $$
declare i private.external_packaging_imports; d private.external_packaging_decisions;begin
 select * into i from private.external_packaging_imports where id=p_import_id;
 if not found then raise exception 'Prévia não localizada.';end if;
 perform private.external_packaging_authorize(i.batch_id,true);
 if i.created_by<>auth.uid() or i.state<>'preview' then raise exception 'Revise sua própria prévia.' using errcode='42501';end if;
 select * into d from private.external_packaging_decisions where import_id=i.id and source_row=p_source_row and action='invalid';
 if not found or (d.match_context->>'resolution_eligible')::boolean is not true then raise exception 'Esta pendência exige correção dos dados de origem.';end if;
 return jsonb_build_object('source_row',d.source_row,'source_description',d.source_description,'source_machining',d.source_machining,
  'source_customer',d.source_customer,'order_number',d.match_context->>'source_order',
  'candidates',(select coalesce(jsonb_agg(jsonb_build_object('root_piece_id',r.id,'traceability_code',r.traceability_code,'machining_code',r.piece_code,'piece_name',r.piece_name,'material',r.material) order by r.traceability_code),'[]')
   from public.production_pieces r left join public.production_lots l on l.id=r.lot_id left join public.production_orders o on o.id=coalesce(r.production_order_id,l.production_order_id,l.order_id)
   where r.pcp_import_batch_id=i.batch_id and not coalesce(r.is_replacement,false) and coalesce(r.status,'')<>'cancelled'
    and coalesce(nullif(r.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number)=d.match_context->>'source_order'));
end $$;
create function public.resolve_external_packaging_v1(p_import_id uuid,p_source_row integer,p_mode text,p_root_piece_ids uuid[],p_reason text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare i private.external_packaging_imports; d private.external_packaging_decisions; k text; m jsonb;begin
 select * into i from private.external_packaging_imports where id=p_import_id;
 if not found then raise exception 'Prévia não localizada.';end if;
 perform private.external_packaging_authorize(i.batch_id,true);
 perform pg_advisory_xact_lock(hashtextextended('external_packaging/'||i.batch_id::text,0));
 if i.created_by<>auth.uid() or i.state<>'preview' then raise exception 'Revise sua própria prévia.' using errcode='42501';end if;
 if p_mode is null or p_mode not in('components','outside_pcp') or length(btrim(coalesce(p_reason,''))) not between 10 and 1000 then raise exception 'Escolha o tratamento e justifique com pelo menos 10 caracteres.';end if;
 select * into d from private.external_packaging_decisions where import_id=i.id and source_row=p_source_row and action='invalid';
 if not found or (d.match_context->>'resolution_eligible')::boolean is not true then raise exception 'Esta pendência exige correção dos dados de origem.';end if;
 k:=encode(sha256(convert_to(jsonb_build_array(d.match_context->>'source_order',upper(d.source_machining),upper(regexp_replace(btrim(d.source_description),'[[:space:]]+',' ','g')),upper(regexp_replace(btrim(d.source_customer),'[[:space:]]+',' ','g')),d.source_quantity,(d.match_context->>'source_occurrence')::integer)::text,'UTF8')),'hex');
 m:=jsonb_set(i.mapping,'{resolutions}',coalesce(i.mapping->'resolutions','{}')||jsonb_build_object(k,jsonb_build_object('mode',p_mode,'root_piece_ids',coalesce(to_jsonb(p_root_piece_ids),'[]'),'reason',btrim(p_reason),'reviewed_by',auth.uid())));
 return private.external_packaging_preview(i.batch_id,i.file_name,encode(i.file_bytes,'base64'),m);
end $$;
revoke all on function public.get_external_packaging_resolution_v1(uuid,integer),public.resolve_external_packaging_v1(uuid,integer,text,uuid[],text) from public,anon;
grant execute on function public.get_external_packaging_resolution_v1(uuid,integer),public.resolve_external_packaging_v1(uuid,integer,text,uuid[],text) to authenticated;
notify pgrst,'reload schema';
commit;
