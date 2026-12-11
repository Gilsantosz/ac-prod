CREATE OR REPLACE FUNCTION private.external_packaging_apply(p_import_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET lock_timeout TO '3s'
 SET statement_timeout TO '25s'
AS $function$
declare file_job_source_preparation jsonb; chunk_started timestamptz:=clock_timestamp(); i private.external_packaging_imports; d private.external_packaging_decisions; p public.production_pieces; request_result jsonb; existing_id uuid; step text; remaining integer; processed_count integer; replacement_snapshot jsonb; replacement_row public.replacement_orders;
begin
 perform private.file_job_require_owner_v1(p_import_id,'external');
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE id=p_import_id AND source_kind='admin_confirmation') THEN
  RAISE EXCEPTION 'Use o fluxo administrativo de encerramento.' USING errcode='42501'; END IF;

 select * into i from private.external_packaging_imports where id=p_import_id;
 if not found then raise exception 'Conciliação não localizada.';end if;
 perform private.external_packaging_authorize(i.batch_id,true);
 perform pg_advisory_xact_lock(hashtextextended('external_packaging/'||i.batch_id::text,0));
 select * into i from private.external_packaging_imports where id=p_import_id for update;
 if i.state='completed' then return private.external_packaging_summary(i.id);end if;
 if i.state<>'applying' then raise exception 'Confirme a prévia antes de aplicar.';end if;

 perform private.external_packaging_validate_request_age_v1(i.id);
 if to_regprocedure('private.prepare_consultation_source_features_v2(uuid,integer)') is not null then
  execute 'select private.prepare_consultation_source_features_v2($1,$2)' into file_job_source_preparation using i.id,250;
  if coalesce((file_job_source_preparation->>'ready')::boolean,false) is not true then
   if jsonb_typeof(file_job_source_preparation->'prepared') is distinct from 'number'
    or jsonb_typeof(file_job_source_preparation->'remaining') is distinct from 'number'
    or (file_job_source_preparation->>'prepared')::numeric not between 0 and 20000
    or (file_job_source_preparation->>'remaining')::numeric not between 1 and 20000
    or (file_job_source_preparation->>'prepared')::numeric<>trunc((file_job_source_preparation->>'prepared')::numeric)
    or (file_job_source_preparation->>'remaining')::numeric<>trunc((file_job_source_preparation->>'remaining')::numeric)
    or (file_job_source_preparation->>'prepared')::integer<=coalesce((i.summary->>'projection_prepared')::integer,-1)
    or (file_job_source_preparation->>'remaining')::integer>=coalesce((i.summary->>'projection_remaining')::integer,20001) then
    raise exception 'A preparação das consultas não confirmou avanço verificável.' using errcode='40001'; end if;
   update private.external_packaging_imports set summary=summary||jsonb_build_object(
    'projection_prepared',(file_job_source_preparation->>'prepared')::integer,
    'projection_remaining',(file_job_source_preparation->>'remaining')::integer) where id=i.id;
   return private.external_packaging_summary(i.id)||jsonb_build_object('preparing_projection',true,
    'projection_prepared',(file_job_source_preparation->>'prepared')::integer,
    'projection_remaining',(file_job_source_preparation->>'remaining')::integer);
  end if;
  update private.external_packaging_imports set summary=summary-array['preparing_projection','projection_prepared','projection_remaining']::text[] where id=i.id;
 end if;
 update private.external_packaging_decisions set processed=true,result='external_missing',processed_at=now() where import_id=i.id and action='external' and not processed;
 insert into private.external_packaging_context values(txid_current(),private.file_job_actor_v1(),i.batch_id);
 perform private.admin_reopen_batch_for_import_v1(i.id);
 for d in select * from private.external_packaging_decisions where import_id=i.id and not processed order by piece_id,id limit 100 for update loop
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
  replacement_snapshot:=d.match_context->'replacement_completion';
  if d.action='complete' and replacement_snapshot is not null then
   -- Match the existing collector's order-before-piece locking discipline.
   perform 1 from public.replacement_orders r
    where r.id in(select (value->>'id')::uuid from jsonb_array_elements(replacement_snapshot->'orders'))
    order by r.id for update;
   if private.external_packaging_replacement_snapshot(d.root_piece_id,d.piece_id) is distinct from replacement_snapshot then
    raise exception 'A reposição mudou após a prévia; recalcule o arquivo antes de aplicar.' using errcode='40001';
   end if;
   perform 1 from public.production_pieces piece
    where piece.id in(select value::uuid from jsonb_array_elements_text(replacement_snapshot->'piece_ids'))
    order by piece.id for update;
  end if;
  select * into p from public.production_pieces where id=d.piece_id for update;
  if not found or p.pcp_import_batch_id is distinct from i.batch_id then raise exception 'A composição do lote mudou. Aplicação interrompida para revisão.' using errcode='40001';end if;
  -- A real scan may add valid progress while the chunk waits; all other state
  -- changes are revalidated. An old preview cannot clear a new block or replacement.
  if (to_jsonb(p)-array['completed_steps','updated_at','current_stage','status']) is distinct from (d.before_state-array['completed_steps','updated_at','current_stage','status'])
   or p.status not in('planned','created','in_progress','in_production','completed','packed','inspected','ready_for_shipping','shipped','replacement_requested','replacement_in_production')
   or (not (d.action='complete' and coalesce(jsonb_array_length(replacement_snapshot->'orders'),0)=0 and (p.status in('packed','inspected','ready_for_shipping','shipped') or exists(select 1 from unnest(p.completed_steps) s where public.normalize_route_step_code(s)='packaging'))) and exists(select 1 from public.production_lots l where l.id=p.lot_id and l.status in('cancelled','closed','shipped','blocked','blocked_for_shipping')))
   or (not (d.action='complete' and coalesce(jsonb_array_length(replacement_snapshot->'orders'),0)=0 and (p.status in('packed','inspected','ready_for_shipping','shipped') or exists(select 1 from unnest(p.completed_steps) s where public.normalize_route_step_code(s)='packaging'))) and exists(select 1 from public.production_orders o where o.id=coalesce(p.production_order_id,(select coalesce(l.production_order_id,l.order_id) from public.production_lots l where l.id=p.lot_id)) and o.status in('cancelled','closed','shipped','blocked')))
   or p.is_blocked is true or p.rework_status in('pending','in_progress')
   or exists(select 1 from public.quality_nonconformities q where q.piece_id=p.id and coalesce(q.status,'') not in('closed','cancelled','resolved','completed')) then
   raise exception 'A peça % mudou ou recebeu bloqueio após a prévia. Bloco não aplicado; revise antes de retomar.',p.traceability_code using errcode='40001';end if;
  if d.action='missing' and d.match_context ? 'admin_reopen' then
   perform private.admin_reopen_piece_v1(i.id,p.id);
   select * into p from public.production_pieces where id=d.piece_id;
  end if;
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
   if p.status in('replacement_requested','replacement_in_production') and replacement_snapshot is null then
    raise exception 'Reposição em aberto: recalcule a prévia para concluir pelo novo relatório oficial.';end if;
   if exists(select 1 from unnest(p.completed_steps) s where public.normalize_route_step_code(s)='packaging') or p.status in('packed','inspected','ready_for_shipping','shipped') then
    if coalesce(jsonb_array_length(replacement_snapshot->'orders'),0)=0 then
    update private.external_packaging_decisions set processed=true,result='already_completed',after_state=to_jsonb(p),processed_at=now() where id=d.id;
    continue;
    end if;
   end if;
   foreach step in array d.route_prefix loop
    insert into private.external_packaging_evidence(import_id,piece_id,step_code,proven)
    values(i.id,p.id,public.normalize_route_step_code(step),public.normalize_route_step_code(step)='packaging' and coalesce(d.match_context->>'unit_identity_proven','true')<>'false') on conflict do nothing;
   end loop;
   if replacement_snapshot is not null then
    for replacement_row in select r.* from public.replacement_orders r
     where r.id in(select (value->>'id')::uuid from jsonb_array_elements(replacement_snapshot->'orders'))
     order by r.id loop
     if not private.ws_matches_in_sector(i.sector_id,'replacement_orders',to_jsonb(replacement_row)) then
      raise exception 'Reposição fora do setor da conciliação.' using errcode='42501';end if;
     update public.replacement_orders set status='completed',completed_at=now(),updated_at=now(),
      notes=concat_ws(E'\n',nullif(notes,''),'Concluída pelo relatório oficial '||i.file_name||' | conciliação '||i.id::text)
      where id=replacement_row.id;
     insert into public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
     values(private.file_job_actor_v1(),'replacement.external_completed','replacement_orders',replacement_row.id::text,
      jsonb_build_object('import_id',i.id,'file_name',i.file_name,'file_hash',i.file_hash,
       'root_piece_id',d.root_piece_id,'piece_id',d.piece_id,'status_before',replacement_row.status,
       'status_after','completed','origin','official_missing_packaging_list','collector_reading_created',false),true);
    end loop;
   end if;
   -- Force the audited route trigger to recompute its two legitimate sources.
   update public.production_pieces set completed_steps=route_steps,current_stage='completed',
    packaging_status='packed',
    status=case when replacement_snapshot is not null then 'completed' else status end,
    replacement_status=case when replacement_snapshot is null then replacement_status when coalesce(is_replacement,false) then 'replaced' else 'none' end,
    updated_at=now() where id=p.id;
   update private.external_packaging_decisions set processed=true,result='externally_completed',after_state=(select to_jsonb(x) from public.production_pieces x where id=p.id),processed_at=now() where id=d.id;
  else raise exception 'A prévia contém conflitos e não pode ser aplicada.';end if;
  -- Yield only between fully audited pieces; never split a piece or weaken
  -- any authorization, fingerprint, checkpoint or final-completion guard.
  EXIT WHEN clock_timestamp()-chunk_started >= interval '3 seconds';
 end loop;
 delete from private.external_packaging_context where txid=txid_current();
 delete from private.admin_batch_completion_context where txid=txid_current() and action='reopen';
 select count(*) filter(where not processed),count(*) filter(where processed and action<>'external')
 into remaining,processed_count from private.external_packaging_decisions where import_id=i.id;
 -- Keep 25-row transactions. Avoid an entire-lot recalculation for each one:
 -- publish bounded checkpoints and always publish the final canonical totals.
 if remaining=0 or processed_count-coalesce((i.summary->>'progress_checkpoint')::integer,0)>=250 then
  perform public.refresh_pcp_batch_progress(i.batch_id);
  update private.external_packaging_imports set summary=summary||jsonb_build_object('progress_checkpoint',processed_count) where id=i.id;
 end if;
 if remaining=0 then
  if exists(select 1 from public.production_piece_accounting_for_scope(i.batch_id,null) a join public.production_pieces root on root.id=a.root_piece_id join public.production_pieces leaf on leaf.id=a.leaf_piece_id where root.status<>'cancelled' and leaf.status<>'cancelled' and leaf.pcp_import_batch_id=i.batch_id and not exists(select 1 from private.external_packaging_decisions decision_row where decision_row.import_id=i.id and decision_row.root_piece_id=a.root_piece_id)) then
   raise exception 'Novas peças entraram no lote durante a conciliação. O último bloco não foi aplicado; revise a composição.' using errcode='40001';end if;
  update private.external_packaging_imports set is_active=false where batch_id=i.batch_id and is_active;
  update private.external_packaging_imports set state='completed',is_active=true,completed_at=now() where id=i.id;
  insert into public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
  values(private.file_job_actor_v1(),'external_packaging.completed','promob_import_batches',i.batch_id::text,
   jsonb_build_object('import_id',i.id,'file_hash',i.file_hash,'origin','complete_missing_packaging_list','summary',i.summary),true);
 end if;
 return private.external_packaging_summary(i.id);
end $function$
