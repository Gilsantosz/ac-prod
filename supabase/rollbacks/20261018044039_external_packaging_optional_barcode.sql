begin;
-- Restore reviewed functions only; retain original CSVs and all allocation
-- evidence/audit columns. Regenerate unconfirmed previews after rollback.
do $rollback$
declare signatures text[]:=array['private.external_packaging_plan(uuid,bytea,jsonb)','private.external_packaging_preview(uuid,text,text,jsonb)','private.external_packaging_get(uuid,integer)','private.external_packaging_apply(uuid)'];
 old_hashes text[]:=array['bb2bf99173647b03105cda3123245b0d','b450818f9a77f88950b4715becc272ee','b9f502091f824fac31e88ec62069ef38','48bbf85d43dbe6337835aeaa533977b5'];
 new_hashes text[]:=array['13110fad7f6d8cbd942e87ba5f0c711c','b86444f3a85a6d2ba65fc8799178a4e9','0b9262bb2e786dfcb56b314c698a886b','56b0db224854883a8fc3c3953c136e43'];
 n integer; current_hash text;
begin
 if exists(select 1 from private.external_packaging_imports where state='applying') then
  raise exception 'EXTERNAL_PACKAGING_OPTIONAL_BARCODE_ROLLBACK_RUNNING';
 end if;
 for n in 1..4 loop
  current_hash:=md5(pg_get_functiondef(to_regprocedure(signatures[n])));
  if current_hash is distinct from old_hashes[n] and current_hash is distinct from new_hashes[n] then
   raise exception 'EXTERNAL_PACKAGING_OPTIONAL_BARCODE_ROLLBACK_FUNCTION_CHANGED: %',signatures[n];
  end if;
 end loop;
 execute $restore_function$
CREATE OR REPLACE FUNCTION private.external_packaging_plan(p_batch_id uuid, p_bytes bytea, p_mapping jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare selected uuid; mapping_index integer; column_count integer; lot_code text; d jsonb; totals jsonb;
begin
 selected:=private.external_packaging_authorize(p_batch_id,true);
 select general_lot_code into lot_code from public.promob_import_batches where id=p_batch_id and lower(btrim(status)) in('completed','processed','imported');
 if nullif(btrim(lot_code),'') is null then raise exception 'A importação do lote ainda não foi concluída.';end if;
 if exists(select 1 from private.external_packaging_imports where batch_id=p_batch_id and state='applying') then
  raise exception 'Existe uma conciliação em andamento. Retome a aplicação antes de enviar outro arquivo.';end if;
 drop table if exists pg_temp.external_packaging_csv;
 create temp table external_packaging_csv on commit drop as select * from private.external_packaging_csv_rows(p_bytes);
 select jsonb_array_length(cells) into column_count from pg_temp.external_packaging_csv where row_number=1;
 if column_count is null or (select count(*) from pg_temp.external_packaging_csv)<2 then raise exception 'O arquivo precisa de cabeçalho e peças faltantes.';end if;
 for mapping_index in select (p_mapping->>key)::integer from unnest(array['identifier','lot','order','quantity']) key loop
  if mapping_index is null or mapping_index<0 or mapping_index>=column_count then raise exception 'Mapeie código de barras, lote, pedido e quantidade.';end if;
 end loop;
 if coalesce((p_mapping->>'machining')::integer,-1)>=0 and ((p_mapping->>'machining')::integer>=column_count or (p_mapping->>'machining')::integer in(select (p_mapping->>key)::integer from unnest(array['identifier','lot','order','quantity']) key)) then raise exception 'A coluna Item/usinagem deve ser própria e válida.';end if;
 if (select count(distinct value) from jsonb_each_text(p_mapping) where key in('identifier','lot','order','quantity'))<>4 then raise exception 'Colunas obrigatórias devem ser diferentes.';end if;
 drop table if exists pg_temp.external_packaging_population;
 create temp table external_packaging_population on commit drop as
 select a.root_piece_id,p.id piece_id,r.traceability_code root_barcode,p.traceability_code,coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number) order_number,
  p.piece_name,coalesce(nullif(r.piece_code,''),p.piece_code) machining_code,p.route_steps,p.completed_steps,to_jsonb(p) before_state,a.open_replacement_id,a.replacement_pending,
  coalesce((select max(ord)::integer from unnest(p.route_steps) with ordinality s(step,ord) where public.normalize_route_step_code(step)='packaging'),0) packaging_index
 from public.production_piece_accounting_for_scope(p_batch_id,null) a
 join public.production_pieces r on r.id=a.root_piece_id
 join public.production_pieces p on p.id=a.leaf_piece_id
 left join public.production_lots l on l.id=p.lot_id
 left join public.production_orders o on o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 where p.pcp_import_batch_id=p_batch_id and coalesce(p.status,'') not in('cancelled') and coalesce(r.status,'')<>'cancelled';
 if not exists(select 1 from pg_temp.external_packaging_population) then raise exception 'Lote sem composição física para conciliar.';end if;
 if (select count(*) from pg_temp.external_packaging_population)>20000 then raise exception 'Conciliação limitada a 20.000 peças por lote.';end if;
 if exists(select 1 from public.production_pieces p where p.pcp_import_batch_id=p_batch_id and not private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(p))) then
  raise exception 'Composição do lote fora do setor selecionado.' using errcode='42501';end if;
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
 drop table if exists pg_temp.external_packaging_matches;
 create temp table external_packaging_matches on commit drop as
 with source as (
  select row_number,btrim(cells->>(p_mapping->>'identifier')::integer) identifier,
   btrim(cells->>(p_mapping->>'lot')::integer) lot,btrim(cells->>(p_mapping->>'order')::integer) order_code,
   case when coalesce((p_mapping->>'machining')::integer,-1)>=0 then btrim(cells->>(p_mapping->>'machining')::integer) end source_machining,
   btrim(cells->>(p_mapping->>'quantity')::integer) quantity,jsonb_array_length(cells)=column_count valid_columns
  from pg_temp.external_packaging_csv where row_number>1
 ), numbered as(select *,count(*) over(partition by upper(identifier)) occurrences from source), matched as (
 select s.*,
  case when physical.matches>0 then physical.root_piece_id else compound.root_piece_id end root_piece_id,
  case when physical.matches>0 then physical.piece_id else compound.piece_id end piece_id,
  case when physical.matches>0 then physical.matches else compound.matches end matches,
  case when physical.matches>0 then 'barcode' when compound.matches>0 then 'order_item' else 'unmatched' end match_method
 from numbered s left join lateral (
  select count(*) matches,(array_agg(p.root_piece_id))[1] root_piece_id,(array_agg(p.piece_id))[1] piece_id
  from pg_temp.external_packaging_aliases p where p.code=upper(s.identifier)
 ) physical on true left join lateral (
  select count(*) matches,(array_agg(p.root_piece_id))[1] root_piece_id,(array_agg(p.piece_id))[1] piece_id
  from pg_temp.external_packaging_population p where physical.matches=0 and s.lot=lot_code
   and nullif(s.order_code,'') is not null and nullif(s.source_machining,'') is not null
   and p.order_number=s.order_code and upper(btrim(p.machining_code))=upper(s.source_machining)
 ) compound on true)
 select *,count(*) filter(where piece_id is not null) over(partition by piece_id) piece_occurrences from matched;
 -- Each missing row and each absent population member has exactly one decision.
 with decisions as (
 select m.root_piece_id,m.piece_id,m.row_number source_row,m.identifier,m.source_machining,m.match_method,
  case when not m.valid_columns or nullif(m.identifier,'') is null or m.lot is distinct from lot_code
    or nullif(m.order_code,'') is null or nullif(m.quantity,'') is null or m.quantity !~ '^0*1([.,]0+)?$' or m.occurrences<>1 or m.matches<>1 or m.piece_occurrences<>1
    or m.order_code is distinct from p.order_number then 'invalid'
   else 'missing' end action,
  case when not m.valid_columns then 'Colunas diferentes do cabeçalho.' when nullif(m.identifier,'') is null then 'Código de barras ausente.'
   when m.lot is distinct from lot_code then 'Lote do arquivo diferente do lote selecionado.' when m.quantity is null or m.quantity !~ '^0*1([.,]0+)?$' then 'Quantidade deve ser 1 por peça física.'
   when m.occurrences<>1 then 'Código de barras repetido no arquivo.' when m.matches<>1 then 'Não foi possível localizar uma única peça pelo código de barras ou por lote + pedido + Item/usinagem.'
   when m.piece_occurrences<>1 then 'Duas ou mais linhas do CSV correspondem à mesma peça física.'
   when m.order_code is distinct from p.order_number then 'Pedido divergente da peça física.' else null end reason
 from pg_temp.external_packaging_matches m left join pg_temp.external_packaging_population p using(piece_id,root_piece_id)
 union all
 select p.root_piece_id,p.piece_id,null,p.traceability_code,null,'complement','complete',null
 from pg_temp.external_packaging_population p where not exists(select 1 from pg_temp.external_packaging_matches m where m.root_piece_id=p.root_piece_id)
 ), checked as (
 select d.*,p.before_state,p.route_steps[1:p.packaging_index] route_prefix,
  case when d.action='invalid' then d.reason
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
 select root_piece_id,piece_id,source_row,identifier,source_machining,match_method,case when action<>'invalid' and conflict_reason is not null then 'conflict' else action end action,
  coalesce(conflict_reason,reason) reason,before_state,coalesce(route_prefix,'{}') route_prefix from checked)
 select coalesce(jsonb_agg(to_jsonb(final) order by piece_id nulls last,source_row),'[]') into d from final;
 select jsonb_build_object('total',(select count(*) from pg_temp.external_packaging_population),'processed',0,
  'missing_count',count(*) filter(where e->>'action'='missing'), 'completion_count',count(*) filter(where e->>'action'='complete'),
  'conflict_count',count(*) filter(where e->>'action'='conflict'),'invalid_count',count(*) filter(where e->>'action'='invalid'),
  'exact_match_count',count(*) filter(where e->>'match_method'='barcode' and e->>'action'<>'invalid'),
  'compound_match_count',count(*) filter(where e->>'match_method'='order_item' and e->>'action'<>'invalid'),
  'can_apply',count(*) filter(where e->>'action' in('conflict','invalid'))=0,
  'errors',coalesce(jsonb_agg(distinct e->>'reason') filter(where e->>'reason' is not null),'[]')) into totals from jsonb_array_elements(d) e;
 return jsonb_build_object('decisions',d,'summary',totals,'fingerprint',md5(d::text));
end $function$
;
$restore_function$;
 execute $restore_function$
CREATE OR REPLACE FUNCTION private.external_packaging_preview(p_batch_id uuid, p_file_name text, p_file_base64 text, p_mapping jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare selected uuid; bytes bytea; plan jsonb; import_id uuid; hash text;
begin
 selected:=private.external_packaging_authorize(p_batch_id,true);
 perform pg_advisory_xact_lock(hashtextextended('external_packaging/'||p_batch_id::text,0));
 if length(p_file_base64)>2796204 then raise exception 'Selecione um CSV de até 2 MB.';end if;
 bytes:=decode(p_file_base64,'base64');hash:=encode(sha256(bytes),'hex');
 select id into import_id from private.external_packaging_imports where batch_id=p_batch_id and file_hash=hash and mapping=p_mapping and (is_active or state='applying') order by created_at desc limit 1;
 if import_id is not null then return private.external_packaging_summary(import_id);end if;
 plan:=private.external_packaging_plan(p_batch_id,bytes,p_mapping);
 insert into private.external_packaging_imports(batch_id,sector_id,file_name,file_hash,file_bytes,mapping,created_by,summary,fingerprint)
 values(p_batch_id,selected,p_file_name,hash,bytes,p_mapping,auth.uid(),plan->'summary',plan->>'fingerprint') returning id into import_id;
 insert into private.external_packaging_decisions(import_id,root_piece_id,piece_id,source_row,identifier,source_machining,match_method,action,reason,before_state,route_prefix)
 select import_id,x.root_piece_id,x.piece_id,x.source_row,x.identifier,x.source_machining,x.match_method,x.action,x.reason,x.before_state,x.route_prefix
 from jsonb_to_recordset(plan->'decisions') as x(root_piece_id uuid,piece_id uuid,source_row integer,identifier text,source_machining text,match_method text,action text,reason text,before_state jsonb,route_prefix text[]);
 return private.external_packaging_summary(import_id);
end $function$
;
$restore_function$;
 execute $restore_function$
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
  select d.piece_id,coalesce(p.traceability_code,d.identifier) traceability_code,d.identifier source_identifier,d.source_machining,d.match_method,coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number) order_number,p.piece_name,d.source_row,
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
$restore_function$;
 execute $restore_function$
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
 insert into private.external_packaging_context values(txid_current(),auth.uid(),i.batch_id);
 for d in select * from private.external_packaging_decisions where import_id=i.id and not processed order by piece_id,id limit 25 for update loop
  -- Parent lifecycle changes serialize with this decision, just like piece changes.
  perform 1 from public.production_lots l where l.id=(d.before_state->>'lot_id')::uuid for share;
  perform 1 from public.production_orders o where o.id=coalesce((d.before_state->>'production_order_id')::uuid,(select coalesce(l.production_order_id,l.order_id) from public.production_lots l where l.id=(d.before_state->>'lot_id')::uuid)) for share;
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
   else request_result:=public.request_piece_replacement_impl(jsonb_build_object('original_piece_id',p.id,'reason','Peça não embalada na lista externa',
    'priority','normal','notes','Conciliação externa '||i.id::text||' | '||i.file_name||' | linha '||d.source_row));end if;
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
    values(i.id,p.id,public.normalize_route_step_code(step),public.normalize_route_step_code(step)='packaging') on conflict do nothing;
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
end $function$
;
$restore_function$;
end $rollback$;
commit;
