begin;
-- Originals and decisions live in a non-exposed schema. Replacing the active
-- consultation file retains its audit trail; only deleting its PCP lot cascades.
create table private.external_packaging_imports (
 id uuid primary key default gen_random_uuid(), batch_id uuid not null references public.promob_import_batches(id) on delete cascade,
 sector_id uuid not null references public.sectors(id), file_name text not null check(length(file_name) between 1 and 240),
 file_hash text not null, file_bytes bytea not null check(octet_length(file_bytes) between 1 and 2097152), mapping jsonb not null,
 state text not null default 'preview' check(state in('preview','applying','completed','stopped')),
 created_by uuid not null, created_at timestamptz not null default now(), confirmed_at timestamptz, completed_at timestamptz,
 summary jsonb not null default '{}', fingerprint text not null, is_active boolean not null default false
);
create index external_packaging_import_batch on private.external_packaging_imports(batch_id,created_at desc,id);
create unique index external_packaging_active on private.external_packaging_imports(batch_id) where is_active;
create unique index external_packaging_running on private.external_packaging_imports(batch_id) where state='applying';
create table private.external_packaging_decisions (
 id bigint generated always as identity primary key, import_id uuid not null references private.external_packaging_imports(id) on delete cascade,
 root_piece_id uuid, piece_id uuid, source_row integer, identifier text, source_machining text, match_method text, action text not null check(action in('missing','complete','conflict','invalid')),
 reason text, before_state jsonb, route_prefix text[] not null default '{}', processed boolean not null default false,
 replacement_order_id uuid, result text, apply_before_state jsonb, after_state jsonb, processed_at timestamptz
);
create index external_packaging_decision_pending on private.external_packaging_decisions(import_id,processed,piece_id,id);
create table private.external_packaging_evidence (
 import_id uuid not null references private.external_packaging_imports(id) on delete cascade,
 piece_id uuid not null references public.production_pieces(id) on delete cascade, step_code text not null,
 proven boolean not null default false, created_at timestamptz not null default now(), primary key(import_id,piece_id,step_code)
);
create index external_packaging_evidence_piece on private.external_packaging_evidence(piece_id,step_code);
alter table private.external_packaging_imports enable row level security;
alter table private.external_packaging_decisions enable row level security;
alter table private.external_packaging_evidence enable row level security;
revoke all on private.external_packaging_imports,private.external_packaging_decisions,private.external_packaging_evidence from public,anon,authenticated;

create function private.external_packaging_authorize(p_batch_id uuid,p_mutate boolean) returns uuid
language plpgsql stable security definer set search_path=pg_catalog as $$
declare selected uuid:=private.ws_requested_sector(); b public.promob_import_batches; actor public.profiles;
begin
 select * into actor from public.profiles where id=auth.uid() and active is true;
 if actor.id is null or selected is null or not private.sector_can_read(selected) or not public.can_view_order_consultation() then
  raise exception 'Sem permissão de consulta ou setor inválido.' using errcode='42501'; end if;
 if p_mutate and not coalesce(actor.role='admin' or actor.permissions->'manage_external_packaging'='true'::jsonb,false) then
  raise exception 'É necessária a autorização Conciliar faltantes por CSV.' using errcode='42501'; end if;
 select * into b from public.promob_import_batches where id=p_batch_id;
 if not found or not private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b)) then
  raise exception 'Lote não disponível neste setor.' using errcode='42501'; end if;
 -- A complement is meaningful only against the complete lot, never a cell-filtered subset.
 if not exists(select 1 from public.production_lots l where l.pcp_import_batch_id=p_batch_id)
 or exists(select 1 from public.production_lots l where l.pcp_import_batch_id=p_batch_id
   and (not private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l))
    or l.id not in(select public.current_profile_readable_lot_ids()))) then
  raise exception 'A conciliação exige acesso a todos os pedidos e células deste lote.' using errcode='42501'; end if;
 return selected;
end $$;

-- Parse the exact retained bytes on the server. Client mapping cannot substitute
-- an arbitrary set of rows for a differently hashed uploaded document.
create function private.external_packaging_csv_rows(p_bytes bytea) returns table(row_number integer,cells jsonb)
language plpgsql immutable set search_path=pg_catalog as $$
declare body text; delimiter text; c text; token text:=''; quoted boolean:=false; closed boolean:=false;
 line jsonb:='[]'; cursor_pos integer:=1; size integer; header text; characters text[];
begin
 if octet_length(p_bytes) not between 1 and 2097152 then raise exception 'Selecione um CSV de até 2 MB.'; end if;
 begin body:=convert_from(p_bytes,'UTF8'); exception when character_not_in_repertoire or untranslatable_character then body:=convert_from(p_bytes,'WIN1252'); end;
 body:=ltrim(body,chr(65279)); header:=split_part(body,E'\n',1);
 delimiter:=case when position(E'\t' in header)>0 and position(';' in header)=0 then E'\t' else ';' end;
 characters:=regexp_split_to_array(body,'');size:=cardinality(characters); row_number:=1;
 while cursor_pos<=size+1 loop
  c:=case when cursor_pos>size then E'\n' else characters[cursor_pos] end;
  if quoted then
   if c='"' then
    if characters[cursor_pos+1]='"' then token:=token||'"';cursor_pos:=cursor_pos+1;
    else quoted:=false;closed:=true;end if;
   else token:=token||c;end if;
  elsif c='"' and token='' and not closed then quoted:=true;
  elsif c=delimiter then line:=line||jsonb_build_array(token);token:='';closed:=false;
  elsif c in(E'\n',E'\r') then
   if token<>'' or jsonb_array_length(line)>0 then
    cells:=line||jsonb_build_array(token); return next;row_number:=row_number+1;
    if row_number>20001 then raise exception 'O arquivo excede 20.000 registros.';end if;
   end if;
   line:='[]';token:='';closed:=false;
   if c=E'\r' and characters[cursor_pos+1]=E'\n' then cursor_pos:=cursor_pos+1;end if;
  elsif closed then
   if c not in(' ',E'\t') then raise exception 'CSV inválido após fechamento de aspas.';end if;
  else token:=token||c;end if;
  if length(token)>16384 then raise exception 'Campo CSV excede 16.384 caracteres.';end if;
  cursor_pos:=cursor_pos+1;
 end loop;
 if quoted then raise exception 'CSV com aspas não encerradas.';end if;
end $$;

create function private.external_packaging_plan(p_batch_id uuid,p_bytes bytea,p_mapping jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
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
end $$;

create function private.external_packaging_summary(p_id uuid) returns jsonb language sql stable security definer set search_path=pg_catalog as $$
 select i.summary||jsonb_build_object('id',i.id,'file_name',i.file_name,'file_hash',i.file_hash,'state',i.state,'created_at',i.created_at,
  'created_by',i.created_by,'confirmed_at',i.confirmed_at,'completed_at',i.completed_at,'is_active',i.is_active,
  'processed',(select count(*) from private.external_packaging_decisions d where d.import_id=i.id and d.processed))
 from private.external_packaging_imports i where i.id=p_id
$$;

create function private.external_packaging_preview(p_batch_id uuid,p_file_name text,p_file_base64 text,p_mapping jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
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
end $$;

create function private.external_packaging_confirm(p_import_id uuid,p_confirmation text) returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
declare i private.external_packaging_imports; plan jsonb; code text;
begin
 select * into i from private.external_packaging_imports where id=p_import_id;
 if not found then raise exception 'Conciliação não localizada.';end if;
 perform private.external_packaging_authorize(i.batch_id,true);
 perform pg_advisory_xact_lock(hashtextextended('external_packaging/'||i.batch_id::text,0));
 select * into i from private.external_packaging_imports where id=p_import_id for update;
 if i.state in('applying','completed') then return private.external_packaging_summary(i.id);end if;
 if i.created_by<>auth.uid() then raise exception 'Gere sua própria prévia antes de confirmar.' using errcode='42501';end if;
 select general_lot_code into code from public.promob_import_batches where id=i.batch_id;
 if p_confirmation is distinct from code then raise exception 'Digite o número completo do lote para confirmar.';end if;
 -- Rebuild against current route, quality and replacement state before committing any business effect.
 plan:=private.external_packaging_plan(i.batch_id,i.file_bytes,i.mapping);
 if plan->>'fingerprint' is distinct from i.fingerprint or (plan->'summary'->>'can_apply')::boolean is not true then
  raise exception 'Os dados mudaram ou há conflitos. Gere uma nova prévia antes de confirmar.' using errcode='40001';end if;
 update private.external_packaging_imports set state='applying',confirmed_at=now() where id=i.id;
 return private.external_packaging_summary(i.id);
end $$;

-- Only this transaction-local, private context can consolidate per-piece refreshes.
create table private.external_packaging_context(txid bigint primary key,actor_id uuid not null,batch_id uuid not null);
alter table private.external_packaging_context enable row level security;
revoke all on private.external_packaging_context from public,anon,authenticated;
do $patch$
declare source text;
begin
 source:=pg_get_functiondef('public.enforce_piece_route_state()'::regprocedure);
 if md5(source)<>'4da1909b9e1964d5ab10a22461e39827' then raise exception 'EXTERNAL_PACKAGING_ROUTE_SOURCE_DRIFT';end if;
 source:=replace(source,'public.normalize_route_step_code(reading.step_name)=route_step);',
  'public.normalize_route_step_code(reading.step_name)=route_step) OR EXISTS (SELECT 1 FROM private.external_packaging_evidence e WHERE e.piece_id=NEW.id AND e.step_code=public.normalize_route_step_code(route_step));');
 execute source;
 source:=pg_get_functiondef('public.sync_pcp_batch_progress_from_piece()'::regprocedure);
 if md5(source)<>'8706873317b0d09c9e7778bb901f21dc' then raise exception 'EXTERNAL_PACKAGING_REFRESH_SOURCE_DRIFT';end if;
 source:=replace(source,E'BEGIN\n',E'BEGIN\n  IF EXISTS(SELECT 1 FROM private.external_packaging_context c WHERE c.txid=txid_current() AND c.actor_id=auth.uid() AND c.batch_id=NEW.pcp_import_batch_id) THEN RETURN NEW; END IF;\n');
 execute source;
 -- All existing callers now lock before inspecting active requests, closing their race too.
 source:=pg_get_functiondef('public.request_piece_replacement_impl(jsonb)'::regprocedure);
 if md5(source)<>'b3b01b1031f307ffaf5165564debb857' then raise exception 'EXTERNAL_PACKAGING_REPLACEMENT_SOURCE_DRIFT';end if;
 source:=replace(source,'SELECT * INTO v_piece FROM sector_workspace.production_pieces WHERE id = v_original_piece_id;', 'SELECT * INTO v_piece FROM sector_workspace.production_pieces WHERE id = v_original_piece_id FOR UPDATE;');
 source:=replace(source,$old$status NOT IN ('completed','cancelled')$old$,$new$status NOT IN ('completed','cancelled','Finalizada','Cancelada')$new$);
 execute source;
end $patch$;

create function private.external_packaging_apply(p_import_id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog set lock_timeout='3s' set statement_timeout='25s' as $$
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
end $$;

create function private.external_packaging_stop(p_import_id uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare i private.external_packaging_imports;
begin
 select * into i from private.external_packaging_imports where id=p_import_id;
 if not found then raise exception 'Conciliação não localizada.';end if;
 perform private.external_packaging_authorize(i.batch_id,true);
 perform pg_advisory_xact_lock(hashtextextended('external_packaging/'||i.batch_id::text,0));
 select * into i from private.external_packaging_imports where id=p_import_id for update;
 if i.state='applying' then
  update private.external_packaging_imports set state='stopped',summary=summary||jsonb_build_object('can_apply',false,'errors',jsonb_build_array('Restante interrompido pelo responsável. Efeitos já aplicados e arquivo original preservados.')) where id=i.id;
  insert into public.system_audit_logs(user_id,action,entity,entity_id,metadata,success) values(auth.uid(),'external_packaging.stopped','promob_import_batches',i.batch_id::text,jsonb_build_object('import_id',i.id,'processed',private.external_packaging_summary(i.id)->'processed'),true);
 end if;
 return private.external_packaging_summary(i.id);
end $$;
create function public.stop_external_packaging_v1(p_import_id uuid) returns jsonb language sql security invoker set search_path=pg_catalog as $$select private.external_packaging_stop(p_import_id)$$;

create function private.external_packaging_get(p_batch_id uuid,p_offset integer) returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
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
end $$;

create function public.get_external_packaging_v1(p_batch_id uuid,p_offset integer default 0) returns jsonb language sql stable security invoker set search_path=pg_catalog as $$select private.external_packaging_get(p_batch_id,p_offset)$$;
create function public.preview_external_packaging_v1(p_batch_id uuid,p_file_name text,p_file_base64 text,p_mapping jsonb) returns jsonb language sql security invoker set search_path=pg_catalog as $$select private.external_packaging_preview(p_batch_id,p_file_name,p_file_base64,p_mapping)$$;
create function public.confirm_external_packaging_v1(p_import_id uuid,p_confirmation text) returns jsonb language sql security invoker set search_path=pg_catalog as $$select private.external_packaging_confirm(p_import_id,p_confirmation)$$;
create function public.apply_external_packaging_chunk_v1(p_import_id uuid) returns jsonb language sql security invoker set search_path=pg_catalog as $$select private.external_packaging_apply(p_import_id)$$;
create function private.external_packaging_file(p_import_id uuid) returns jsonb language plpgsql stable security definer set search_path=pg_catalog as $$
declare i private.external_packaging_imports;begin
 select * into i from private.external_packaging_imports where id=p_import_id;if not found then raise exception 'Arquivo não localizado.';end if;
 perform private.external_packaging_authorize(i.batch_id,false);
 if i.state not in('completed','stopped') then perform private.external_packaging_authorize(i.batch_id,true);end if;
 return jsonb_build_object('file_name',i.file_name,'file_base64',encode(i.file_bytes,'base64'));
end $$;
create function public.get_external_packaging_file_v1(p_import_id uuid) returns jsonb language sql stable security invoker set search_path=pg_catalog as $$select private.external_packaging_file(p_import_id)$$;

do $$declare f record;begin
 for f in select oid::regprocedure identity from pg_proc where pronamespace='private'::regnamespace and proname like 'external_packaging_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',f.identity);
 end loop;
 -- Only guarded entry points, not the parser/plan/context helpers, are invocable.
 for f in select oid::regprocedure identity from pg_proc where (pronamespace='public'::regnamespace and proname in('get_external_packaging_v1','preview_external_packaging_v1','confirm_external_packaging_v1','apply_external_packaging_chunk_v1','get_external_packaging_file_v1','stop_external_packaging_v1'))
 or (pronamespace='private'::regnamespace and proname in('external_packaging_get','external_packaging_preview','external_packaging_confirm','external_packaging_apply','external_packaging_file','external_packaging_stop')) loop
  execute format('revoke all on function %s from public,anon,service_role',f.identity);
  execute format('grant execute on function %s to authenticated',f.identity);
 end loop;
end $$;
notify pgrst,'reload schema';
commit;
