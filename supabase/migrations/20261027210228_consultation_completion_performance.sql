BEGIN;
-- Fail closed on source drift and preserve every function execution setting,
-- owner and grant. Reapplying the same change is safe.
DO $upgrade$
DECLARE target regprocedure:= 'private.external_packaging_apply(uuid)'::regprocedure; prior jsonb;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target) NOT IN('d9d0135f13f36a282795d0624df21439','6339e906893f170af3ab93188aed0cbf') THEN
  RAISE EXCEPTION 'CONSULTATION_COMPLETION_PERFORMANCE_SOURCE_DRIFT: private.external_packaging_apply(uuid)'; END IF;
 SELECT to_jsonb(p)-ARRAY['oid','prosrc'] INTO prior FROM pg_proc p WHERE p.oid=target;
 EXECUTE $definition$CREATE OR REPLACE FUNCTION private.external_packaging_apply(p_import_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET lock_timeout TO '3s'
 SET statement_timeout TO '25s'
AS $function$
declare chunk_started timestamptz:=clock_timestamp(); i private.external_packaging_imports; d private.external_packaging_decisions; p public.production_pieces; request_result jsonb; existing_id uuid; step text; remaining integer; processed_count integer; replacement_snapshot jsonb; replacement_row public.replacement_orders;
begin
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
     values(auth.uid(),'replacement.external_completed','replacement_orders',replacement_row.id::text,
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
  EXIT WHEN clock_timestamp()-chunk_started >= interval '1 second';
 end loop;
 delete from private.external_packaging_context where txid=txid_current();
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
  values(auth.uid(),'external_packaging.completed','promob_import_batches',i.batch_id::text,
   jsonb_build_object('import_id',i.id,'file_hash',i.file_hash,'origin','complete_missing_packaging_list','summary',i.summary),true);
 end if;
 return private.external_packaging_summary(i.id);
end $function$
$definition$;
 IF (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM prior THEN
  RAISE EXCEPTION 'CONSULTATION_COMPLETION_PERFORMANCE_METADATA_DRIFT: private.external_packaging_apply(uuid)'; END IF;
END $upgrade$;
DO $upgrade$
DECLARE target regprocedure:= 'private.admin_batch_completion_plan(uuid)'::regprocedure; prior jsonb;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target) NOT IN('c9e8f1c2d8eed15779fc7b32958f6cd6','8d48e69c477059047d749617ecec19bd') THEN
  RAISE EXCEPTION 'CONSULTATION_COMPLETION_PERFORMANCE_SOURCE_DRIFT: private.admin_batch_completion_plan(uuid)'; END IF;
 SELECT to_jsonb(p)-ARRAY['oid','prosrc'] INTO prior FROM pg_proc p WHERE p.oid=target;
 EXECUTE $definition$CREATE OR REPLACE FUNCTION private.admin_batch_completion_plan(p_batch uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE selected uuid:=private.admin_batch_completion_authorize(p_batch); rows jsonb; details jsonb; errors jsonb:='[]'; b public.promob_import_batches; parent_state jsonb:=private.admin_batch_parent_state(p_batch);
BEGIN
 SELECT * INTO b FROM public.promob_import_batches WHERE id=p_batch;
 IF lower(coalesce(b.status,'')) NOT IN('processed','completed','imported') THEN
  errors:=errors||jsonb_build_array('A importação PCP ainda não foi concluída.');
 END IF;
 IF EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.pcp_import_batch_id=p_batch
   AND private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(p)) IS DISTINCT FROM true) THEN
  RAISE EXCEPTION 'A composição física contém peças fora do setor.' USING errcode='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM public.replacement_orders r JOIN public.production_pieces p
   ON p.id=r.original_piece_id OR p.id=r.replacement_piece_id WHERE p.pcp_import_batch_id=p_batch
   AND (private.ws_matches_in_sector(selected,'replacement_orders',to_jsonb(r)) IS DISTINCT FROM true
    OR EXISTS(SELECT 1 FROM public.production_pieces other WHERE other.id IN(r.original_piece_id,r.replacement_piece_id)
      AND other.pcp_import_batch_id IS DISTINCT FROM p_batch))) THEN
  errors:=errors||jsonb_build_array('Há reposição vinculada a outro lote ou setor; revise seus vínculos antes de encerrar.');
 END IF;
 IF EXISTS(SELECT 1 FROM public.rework_orders r JOIN public.production_pieces p
   ON p.id=r.original_piece_id OR p.id=r.replacement_piece_id WHERE p.pcp_import_batch_id=p_batch
   AND (private.ws_matches_in_sector(selected,'rework_orders',to_jsonb(r)) IS DISTINCT FROM true
    OR EXISTS(SELECT 1 FROM public.production_pieces other WHERE other.id IN(r.original_piece_id,r.replacement_piece_id)
      AND other.pcp_import_batch_id IS DISTINCT FROM p_batch))) THEN
  errors:=errors||jsonb_build_array('Há retrabalho vinculado a outro lote ou setor; revise seus vínculos antes de encerrar.');
 END IF;
 IF EXISTS(SELECT 1 FROM public.quality_nonconformities q WHERE (q.piece_id IN(SELECT p.id FROM public.production_pieces p WHERE p.pcp_import_batch_id=p_batch) OR q.lot_id IN(SELECT l.id FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch)) AND private.admin_batch_quality_in_scope(q,p_batch,selected) IS DISTINCT FROM true) THEN
  errors:=errors||jsonb_build_array('Há não conformidade atribuída a outro setor; revise os vínculos antes de encerrar.');
 END IF;
 IF EXISTS(SELECT 1 FROM public.quality_nonconformities q JOIN public.quality_actions a ON a.nonconformity_id=q.id WHERE q.status='closed' AND (q.piece_id IN(SELECT p.id FROM public.production_pieces p WHERE p.pcp_import_batch_id=p_batch) OR q.lot_id IN(SELECT l.id FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch)) AND coalesce(a.status,'')<>'cancelled' AND (a.status IS DISTINCT FROM 'verified' OR a.efficacy_verified IS DISTINCT FROM true)) THEN errors:=errors||jsonb_build_array('Há NC já encerrada com ação de qualidade pendente. Regularize essa inconsistência no fluxo de qualidade.'); END IF;
 WITH accounting AS MATERIALIZED(SELECT a.* FROM public.production_piece_accounting_for_scope(p_batch,NULL) a
   JOIN public.production_pieces original ON original.id=a.root_piece_id
   WHERE lower(coalesce(original.status,'')) NOT IN('cancelled','canceled')),
 population AS MATERIALIZED(
  SELECT p.*,a.root_piece_id logical_root,a.leaf_piece_id logical_leaf,
    private.admin_batch_effective_route(p) effective_route,private.admin_batch_piece_state(p.id) snapshot
  FROM public.production_pieces p LEFT JOIN accounting a ON a.leaf_piece_id=p.id WHERE p.pcp_import_batch_id=p_batch
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('piece_id',p.id,'root_piece_id',coalesce(p.logical_root,p.id),
   'before_state',to_jsonb(p)-ARRAY['logical_root','logical_leaf','effective_route','snapshot'],
   'route_prefix',p.effective_route,
   'match_context',jsonb_build_object('source_kind','admin_confirmation','unit_identity_proven',true,
    'admin_metric_eligible',p.logical_leaf IS NOT NULL AND lower(coalesce(p.status,'')) NOT IN('cancelled','canceled'),
    'admin_fallback_route',cardinality(coalesce(p.route_steps,'{}'::text[]))=0,
    'admin_state',p.snapshot,
    'replacement_completion',jsonb_build_object('piece_ids',jsonb_build_array(p.id),'orders',p.snapshot->'replacement_orders')))
   ORDER BY p.id),'[]'::jsonb) INTO rows FROM population p;
 IF jsonb_array_length(rows)=0 THEN errors:=errors||jsonb_build_array('Lote sem composição física.'); END IF;
 IF jsonb_array_length(rows)>20000 THEN errors:=errors||jsonb_build_array('O encerramento suporta até 20.000 peças por lote.'); END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(rows) r(piece_id uuid) GROUP BY r.piece_id HAVING count(*)>1) THEN
  errors:=errors||jsonb_build_array('Há mais de uma raiz lógica vinculada à mesma peça; revise as reposições.');
 END IF;
 -- Summarize narrow relational rows, not repeated tuplestores containing the
 -- complete before/after audit payload. The declaration and fingerprint above
 -- stay byte-for-byte compatible with previews that are already saved.
 WITH multiplicity AS MATERIALIZED (
  -- An invalid replacement graph can repeat a physical piece in the plan.
  -- Keep its diagnostic totals identical while still blocking application.
  SELECT piece_id,count(*) copies FROM jsonb_to_recordset(rows) item(piece_id uuid) GROUP BY piece_id
 )
 SELECT jsonb_build_object('total_pieces',jsonb_array_length(rows),
  'total_roots',jsonb_array_length(jsonb_path_query_array(rows,
    '$[*] ? (@.match_context.admin_metric_eligible == true).piece_id')),
  'pending_steps',coalesce(sum(m.copies*(SELECT count(*) FROM unnest(private.admin_batch_effective_route(p)) step
    WHERE NOT EXISTS(SELECT 1 FROM unnest(p.completed_steps) done
      WHERE public.normalize_route_step_code(done)=public.normalize_route_step_code(step)))),0),
  'blocked_pieces',coalesce(sum(m.copies) FILTER(WHERE p.is_blocked IS TRUE OR p.status IN('blocked','rejected')),0),
  'rework_pieces',coalesce(sum(m.copies) FILTER(WHERE p.rework_status IN('pending','in_progress')
    OR p.status IN('rework','rework_pending','rework_in_progress')),0),
  'pending_replacements',(SELECT count(*) FROM public.replacement_orders replacement
    WHERE coalesce(replacement.status,'') NOT IN('completed','cancelled','Finalizada','Cancelada')
      AND EXISTS(SELECT 1 FROM public.production_pieces physical WHERE physical.pcp_import_batch_id=p_batch
        AND physical.id IN(replacement.original_piece_id,replacement.replacement_piece_id))),
  'open_nonconformities',(SELECT count(*) FROM public.quality_nonconformities quality
    WHERE coalesce(quality.status,'') NOT IN('closed','cancelled','resolved','completed')
      AND EXISTS(SELECT 1 FROM public.production_pieces physical
        WHERE physical.pcp_import_batch_id=p_batch AND physical.id=quality.piece_id)),
  'parent_state',parent_state,'can_apply',jsonb_array_length(errors)=0,'errors',errors)
 INTO details FROM public.production_pieces p JOIN multiplicity m ON m.piece_id=p.id WHERE p.pcp_import_batch_id=p_batch;
 RETURN jsonb_build_object('rows',rows,'summary',details,'fingerprint',md5(jsonb_build_object('rows',rows,'parents',parent_state)::text));
END $function$
$definition$;
 IF (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM prior THEN
  RAISE EXCEPTION 'CONSULTATION_COMPLETION_PERFORMANCE_METADATA_DRIFT: private.admin_batch_completion_plan(uuid)'; END IF;
END $upgrade$;
DO $upgrade$
DECLARE target regprocedure:= 'private.admin_batch_completion_apply(uuid)'::regprocedure; prior jsonb;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target) NOT IN('712e5ad880bee86421d8da81dd596053','bbdbc14e6e36717020cd55b1c8b279a5') THEN
  RAISE EXCEPTION 'CONSULTATION_COMPLETION_PERFORMANCE_SOURCE_DRIFT: private.admin_batch_completion_apply(uuid)'; END IF;
 SELECT to_jsonb(p)-ARRAY['oid','prosrc'] INTO prior FROM pg_proc p WHERE p.oid=target;
 EXECUTE $definition$CREATE OR REPLACE FUNCTION private.admin_batch_completion_apply(p_job uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET lock_timeout TO '3s'
 SET statement_timeout TO '25s'
AS $function$
DECLARE chunk_started timestamptz:=clock_timestamp(); job private.external_packaging_imports; d private.external_packaging_decisions; selected uuid;
 p public.production_pieces; before_piece jsonb; after_piece jsonb; baseline jsonb; current_state jsonb; snapshot jsonb;
 r record; before_row jsonb; after_row jsonb; step text; remaining integer; processed_count integer; actor_id uuid:=auth.uid();
BEGIN
 SELECT * INTO job FROM private.external_packaging_imports WHERE id=p_job AND source_kind='admin_confirmation';
 IF NOT FOUND THEN RAISE EXCEPTION 'Encerramento administrativo não localizado.' USING errcode='P0002'; END IF;
 selected:=private.admin_batch_completion_authorize(job.batch_id);
 IF selected<>job.sector_id THEN RAISE EXCEPTION 'Selecione o setor original do encerramento.' USING errcode='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('external_packaging/'||job.batch_id::text,0));
 SELECT * INTO job FROM private.external_packaging_imports WHERE id=p_job FOR UPDATE;
 IF job.state='completed' THEN RETURN private.admin_batch_completion_summary(job.id); END IF;
 IF job.state<>'applying' THEN RAISE EXCEPTION 'Confirme uma prévia atual antes de aplicar.' USING errcode='55000'; END IF;
 PERFORM 1 FROM public.promob_import_batches WHERE id=job.batch_id FOR UPDATE;
 current_state:=private.admin_batch_parent_state(job.batch_id);
 IF current_state->'lots' IS DISTINCT FROM job.summary->'parent_state'->'lots' THEN RAISE EXCEPTION 'Os lotes ou pedidos mudaram após a confirmação.' USING errcode='40001'; END IF;
 FOREACH step IN ARRAY ARRAY['quality_nonconformities','quality_actions'] LOOP
  IF private.admin_batch_normalize_rows(job.id,step,current_state->step) IS DISTINCT FROM job.summary->'parent_state'->step THEN RAISE EXCEPTION 'A qualidade do lote mudou após a confirmação.' USING errcode='40001'; END IF;
 END LOOP;
 INSERT INTO private.admin_batch_completion_context VALUES(txid_current(),actor_id,job.batch_id,job.id,'apply');
 INSERT INTO private.external_packaging_context VALUES(txid_current(),actor_id,job.batch_id);
 FOR d IN SELECT * FROM private.external_packaging_decisions WHERE import_id=job.id AND NOT processed ORDER BY piece_id,id LIMIT 25 FOR UPDATE LOOP
  -- Global order-before-piece locks agree with the collection/replacement path.
  snapshot:=d.match_context->'admin_state';
  PERFORM 1 FROM public.production_lots l WHERE l.id=(d.before_state->>'lot_id')::uuid FOR SHARE;
  PERFORM 1 FROM public.production_orders o WHERE o.id=coalesce((d.before_state->>'production_order_id')::uuid,
   (SELECT coalesce(l.production_order_id,l.order_id) FROM public.production_lots l WHERE l.id=(d.before_state->>'lot_id')::uuid)) FOR SHARE;
  PERFORM 1 FROM public.replacement_orders replacement WHERE replacement.original_piece_id=d.piece_id OR replacement.replacement_piece_id=d.piece_id
   ORDER BY replacement.id FOR UPDATE;
  PERFORM 1 FROM public.rework_orders rework WHERE rework.original_piece_id=d.piece_id OR rework.replacement_piece_id=d.piece_id ORDER BY rework.id FOR UPDATE;
  PERFORM 1 FROM public.quality_nonconformities quality WHERE quality.piece_id=d.piece_id ORDER BY quality.id FOR UPDATE;
  SELECT * INTO p FROM public.production_pieces WHERE id=d.piece_id FOR UPDATE;
  IF NOT FOUND OR p.pcp_import_batch_id IS DISTINCT FROM job.batch_id
    OR private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(p)) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'A composição ou autorização mudou após a confirmação.' USING errcode='40001'; END IF;
  SELECT after_state INTO baseline FROM private.admin_batch_completion_changes
   WHERE job_id=job.id AND relation_name='production_pieces' AND resource_id=p.id;
  baseline:=coalesce(baseline,d.before_state);
  IF (to_jsonb(p)-ARRAY['completed_steps','updated_at','current_stage','status']) IS DISTINCT FROM
     (baseline-ARRAY['completed_steps','updated_at','current_stage','status'])
   OR (p.status IS DISTINCT FROM baseline->>'status' AND coalesce(p.status,'') NOT IN('planned','created','in_progress','in_production','completed','packed','inspected','ready_for_shipping','shipped')) THEN
   RAISE EXCEPTION 'A peça mudou ou recebeu novo bloqueio; gere outra prévia.' USING errcode='40001'; END IF;
  current_state:=private.admin_batch_piece_state(p.id);
  FOREACH step IN ARRAY ARRAY['replacement_orders','rework_orders','quality_nonconformities','quality_actions'] LOOP
   IF private.admin_batch_normalize_rows(job.id,step,current_state->step) IS DISTINCT FROM snapshot->step THEN
    RAISE EXCEPTION 'Reposição, retrabalho ou não conformidade mudou; gere outra prévia.' USING errcode='40001'; END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM (SELECT original_piece_id, replacement_piece_id FROM public.replacement_orders WHERE original_piece_id=p.id OR replacement_piece_id=p.id UNION ALL SELECT original_piece_id,replacement_piece_id FROM public.rework_orders WHERE original_piece_id=p.id OR replacement_piece_id=p.id) relation JOIN public.production_pieces endpoint ON endpoint.id IN(relation.original_piece_id,relation.replacement_piece_id) WHERE endpoint.pcp_import_batch_id IS DISTINCT FROM job.batch_id OR private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(endpoint)) IS DISTINCT FROM true) THEN RAISE EXCEPTION 'Vínculo passou a outro lote ou setor.' USING errcode='40001'; END IF;
  before_piece:=to_jsonb(p);
  UPDATE private.external_packaging_decisions SET apply_before_state=before_piece WHERE id=d.id;
  -- Evidence is an explicit declaration, never a scan or inferred machine time.
  FOREACH step IN ARRAY d.route_prefix LOOP
   IF nullif(btrim(step),'') IS NOT NULL THEN
    INSERT INTO private.external_packaging_evidence(import_id,piece_id,step_code,proven)
    VALUES(job.id,p.id,coalesce(public.normalize_route_step_code(step),lower(btrim(step))),false) ON CONFLICT DO NOTHING;
   END IF;
  END LOOP;
  -- Capture every related piece before triggers on a replacement can affect it.
  FOR r IN SELECT piece.* FROM public.production_pieces piece WHERE piece.id=p.id OR piece.id IN(
    SELECT replacement.original_piece_id FROM public.replacement_orders replacement WHERE replacement.original_piece_id=p.id OR replacement.replacement_piece_id=p.id
    UNION SELECT replacement.replacement_piece_id FROM public.replacement_orders replacement WHERE replacement.original_piece_id=p.id OR replacement.replacement_piece_id=p.id) LOOP
   INSERT INTO private.admin_batch_completion_changes(job_id,relation_name,resource_id,before_state,after_state,changed_by)
   VALUES(job.id,'production_pieces',r.id,to_jsonb(r),to_jsonb(r),actor_id) ON CONFLICT DO NOTHING;
   current_state:=private.admin_batch_piece_state(r.id);
   FOREACH step IN ARRAY ARRAY['replacement_orders','rework_orders','quality_nonconformities','quality_actions'] LOOP
    FOR before_row IN SELECT value FROM jsonb_array_elements(current_state->step) LOOP
     INSERT INTO private.admin_batch_completion_changes(job_id,relation_name,resource_id,before_state,after_state,changed_by) VALUES(job.id,step,(before_row->>'id')::uuid,before_row,before_row,actor_id) ON CONFLICT DO NOTHING;
    END LOOP;
   END LOOP;
  END LOOP;
  FOR r IN SELECT id FROM public.quality_nonconformities WHERE piece_id=p.id ORDER BY id LOOP
   PERFORM private.admin_batch_close_quality(job.id,r.id);
  END LOOP;
  FOR r IN SELECT * FROM public.replacement_orders WHERE (original_piece_id=p.id OR replacement_piece_id=p.id)
    AND coalesce(status,'') NOT IN('completed','cancelled','Finalizada','Cancelada') ORDER BY id LOOP
   IF private.ws_matches_in_sector(selected,'replacement_orders',to_jsonb(r)) IS DISTINCT FROM true OR EXISTS(SELECT 1 FROM public.production_pieces other WHERE other.id IN(r.original_piece_id,r.replacement_piece_id) AND (other.pcp_import_batch_id IS DISTINCT FROM job.batch_id OR private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(other)) IS DISTINCT FROM true)) THEN RAISE EXCEPTION 'Reposição fora do setor.' USING errcode='42501'; END IF;
   before_row:=to_jsonb(r);
   UPDATE public.replacement_orders SET status='completed',completed_at=now(),updated_at=now(),
    notes=concat_ws(E'\n',nullif(notes,''),'Encerramento administrativo '||job.id::text||' | '||job.admin_reason) WHERE id=r.id;
   SELECT to_jsonb(x) INTO after_row FROM public.replacement_orders x WHERE x.id=r.id;
   PERFORM private.admin_batch_record_change(job.id,'replacement_orders',before_row,after_row);
  END LOOP;
  FOR r IN SELECT * FROM public.rework_orders WHERE (original_piece_id=p.id OR replacement_piece_id=p.id)
    AND coalesce(status,'') NOT IN('completed','cancelled','closed','resolved') ORDER BY id LOOP
   IF private.ws_matches_in_sector(selected,'rework_orders',to_jsonb(r)) IS DISTINCT FROM true
    OR EXISTS(SELECT 1 FROM public.production_pieces other WHERE other.id IN(r.original_piece_id,r.replacement_piece_id)
      AND (other.pcp_import_batch_id IS DISTINCT FROM job.batch_id OR private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(other)) IS DISTINCT FROM true)) THEN
    RAISE EXCEPTION 'Retrabalho fora do setor ou lote.' USING errcode='42501'; END IF;
   before_row:=to_jsonb(r);
   UPDATE public.rework_orders SET status='completed',notes=concat_ws(E'\n',nullif(notes,''),
    'Encerramento administrativo '||job.id::text||' | '||job.admin_reason) WHERE id=r.id;
   SELECT to_jsonb(x) INTO after_row FROM public.rework_orders x WHERE x.id=r.id;
   PERFORM private.admin_batch_record_change(job.id,'rework_orders',before_row,after_row);
  END LOOP;
  UPDATE public.production_pieces SET completed_steps=d.route_prefix,current_stage='completed',
   packaging_status=CASE WHEN EXISTS(SELECT 1 FROM unnest(d.route_prefix) stage
     WHERE public.normalize_route_step_code(stage)='packaging') THEN 'packed' ELSE packaging_status END,
   status=CASE WHEN lower(coalesce(status,'')) IN('cancelled','canceled','replaced') THEN status ELSE 'completed' END,
   is_blocked=false,rework_status='none',replacement_status=CASE WHEN status='replaced' THEN replacement_status ELSE 'none' END,updated_at=now()
   WHERE id=p.id;
  SELECT to_jsonb(x) INTO after_piece FROM public.production_pieces x WHERE x.id=p.id;
  FOR r IN SELECT piece.* FROM public.production_pieces piece JOIN private.admin_batch_completion_changes change
    ON change.resource_id=piece.id AND change.job_id=job.id AND change.relation_name='production_pieces'
   WHERE piece.id=p.id OR piece.id IN(SELECT replacement.original_piece_id FROM public.replacement_orders replacement
    WHERE replacement.original_piece_id=p.id OR replacement.replacement_piece_id=p.id
    UNION SELECT replacement.replacement_piece_id FROM public.replacement_orders replacement WHERE replacement.original_piece_id=p.id OR replacement.replacement_piece_id=p.id) LOOP
   UPDATE private.admin_batch_completion_changes SET after_state=to_jsonb(r),changed_by=actor_id,changed_at=now()
    WHERE job_id=job.id AND relation_name='production_pieces' AND resource_id=r.id;
   current_state:=private.admin_batch_piece_state(r.id);
   FOREACH step IN ARRAY ARRAY['replacement_orders','rework_orders','quality_nonconformities','quality_actions'] LOOP
    FOR after_row IN SELECT value FROM jsonb_array_elements(current_state->step) LOOP
     UPDATE private.admin_batch_completion_changes SET after_state=after_row,changed_by=actor_id,changed_at=now() WHERE job_id=job.id AND relation_name=step AND resource_id=(after_row->>'id')::uuid;
    END LOOP;
   END LOOP;
  END LOOP;
  UPDATE private.external_packaging_decisions SET processed=true,after_state=after_piece,processed_at=now(),
   result=CASE WHEN d.match_context->>'admin_metric_eligible'='true' THEN 'externally_completed' ELSE 'admin_closed' END WHERE id=d.id;
  INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
  VALUES(actor_id,'admin_batch_completion.piece','production_pieces',p.id::text,
   jsonb_build_object('job_id',job.id,'source_kind','admin_confirmation','reason',job.admin_reason,'before',before_piece,'after',after_piece,
    'collector_reading_created',false,'oee_time_inferred',false),true);
  -- Yield only between fully audited pieces; never split a piece or weaken
  -- any authorization, fingerprint, checkpoint or final-completion guard.
  EXIT WHEN clock_timestamp()-chunk_started >= interval '1 second';
 END LOOP;
 DELETE FROM private.external_packaging_context WHERE txid=txid_current();
 SELECT count(*) FILTER(WHERE NOT processed),count(*) FILTER(WHERE processed) INTO remaining,processed_count
 FROM private.external_packaging_decisions WHERE import_id=job.id;
 UPDATE private.external_packaging_imports SET summary=summary||jsonb_build_object('last_applied_by',actor_id,
  'last_applied_at',now(),'processed',processed_count) WHERE id=job.id;
 IF remaining=0 THEN
  FOR r IN SELECT q.id FROM public.quality_nonconformities q WHERE q.piece_id IS NULL AND q.lot_id IN(SELECT l.id FROM public.production_lots l WHERE l.pcp_import_batch_id=job.batch_id) ORDER BY q.id LOOP PERFORM private.admin_batch_close_quality(job.id,r.id); END LOOP;
  -- No final flag until every current piece is represented and has no remaining work.
  IF EXISTS(SELECT 1 FROM private.external_packaging_decisions decision_check WHERE decision_check.import_id=job.id AND NOT EXISTS(SELECT 1 FROM public.production_pieces expected_piece WHERE expected_piece.id=decision_check.piece_id AND expected_piece.pcp_import_batch_id=job.batch_id)) OR EXISTS(SELECT 1 FROM public.production_pieces piece WHERE piece.pcp_import_batch_id=job.batch_id AND (
    NOT EXISTS(SELECT 1 FROM private.external_packaging_decisions decision WHERE decision.import_id=job.id AND decision.piece_id=piece.id AND decision.processed)
    OR private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(piece)) IS DISTINCT FROM true OR piece.is_blocked IS TRUE
    OR piece.rework_status IN('pending','in_progress') OR (lower(coalesce(piece.status,'')) NOT IN('cancelled','canceled','replaced')
      AND NOT coalesce(private.admin_batch_effective_route(piece)<@coalesce(piece.completed_steps,'{}'),false))))
   OR EXISTS(SELECT 1 FROM public.replacement_orders relation_check WHERE coalesce(relation_check.status,'') NOT IN('completed','cancelled','Finalizada','Cancelada')
    AND EXISTS(SELECT 1 FROM public.production_pieces piece WHERE piece.pcp_import_batch_id=job.batch_id AND piece.id IN(relation_check.original_piece_id,relation_check.replacement_piece_id)))
   OR EXISTS(SELECT 1 FROM public.rework_orders relation_check WHERE coalesce(relation_check.status,'') NOT IN('completed','cancelled','closed','resolved')
    AND EXISTS(SELECT 1 FROM public.production_pieces piece WHERE piece.pcp_import_batch_id=job.batch_id AND piece.id IN(relation_check.original_piece_id,relation_check.replacement_piece_id)))
   OR EXISTS(SELECT 1 FROM public.quality_actions action JOIN public.quality_nonconformities q ON q.id=action.nonconformity_id WHERE coalesce(action.status,'')<>'cancelled' AND (action.status IS DISTINCT FROM 'verified' OR action.efficacy_verified IS DISTINCT FROM true) AND (q.piece_id IN(SELECT target_piece.id FROM public.production_pieces target_piece WHERE target_piece.pcp_import_batch_id=job.batch_id) OR q.lot_id IN(SELECT l.id FROM public.production_lots l WHERE l.pcp_import_batch_id=job.batch_id)))
   OR EXISTS(SELECT 1 FROM public.quality_nonconformities q WHERE coalesce(q.status,'') NOT IN('closed','cancelled','resolved','completed')
    AND (EXISTS(SELECT 1 FROM public.production_pieces piece WHERE piece.pcp_import_batch_id=job.batch_id AND piece.id=q.piece_id) OR (q.piece_id IS NULL AND q.lot_id IN(SELECT l.id FROM public.production_lots l WHERE l.pcp_import_batch_id=job.batch_id)))) THEN
   RAISE EXCEPTION 'O lote mudou ou ainda possui pendências; o encerramento final não foi aplicado.' USING errcode='40001'; END IF;
  UPDATE private.external_packaging_imports SET is_active=false WHERE batch_id=job.batch_id AND is_active;
  UPDATE private.external_packaging_imports SET state='completed',completed_at=now(),is_active=true WHERE id=job.id;
  PERFORM public.refresh_pcp_batch_progress(job.batch_id);
  IF EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=job.batch_id AND coalesce(pending_parts,0)<>0) THEN
   RAISE EXCEPTION 'Os totais canônicos ainda indicam peças pendentes. Encerramento final revertido.' USING errcode='40001'; END IF;
  FOR r IN SELECT * FROM public.production_lots WHERE pcp_import_batch_id=job.batch_id FOR UPDATE LOOP
   INSERT INTO private.admin_batch_completion_changes(job_id,relation_name,resource_id,before_state,after_state,changed_by) VALUES(job.id,'production_lots',r.id,to_jsonb(r),to_jsonb(r),actor_id) ON CONFLICT DO NOTHING;
  END LOOP;
  UPDATE public.production_lots SET status=CASE WHEN status IN('shipped','cancelled','canceled') THEN status ELSE 'closed' END,
   current_stage='completed',actual_end=coalesce(actual_end,now()),
   pending_quantity=0,progress_percent=100,updated_at=now() WHERE pcp_import_batch_id=job.batch_id;
  FOR r IN SELECT * FROM public.production_lots WHERE pcp_import_batch_id=job.batch_id LOOP
   UPDATE private.admin_batch_completion_changes SET after_state=to_jsonb(r) WHERE job_id=job.id AND relation_name='production_lots' AND resource_id=r.id;
  END LOOP;
  FOR r IN SELECT o.* FROM public.production_orders o WHERE o.id IN(SELECT coalesce(l.production_order_id,l.order_id) FROM public.production_lots l WHERE l.pcp_import_batch_id=job.batch_id) AND NOT EXISTS(SELECT 1 FROM public.production_lots child WHERE coalesce(child.production_order_id,child.order_id)=o.id AND lower(coalesce(child.status,'')) NOT IN('closed','completed','shipped','cancelled','canceled')) FOR UPDATE LOOP
   INSERT INTO private.admin_batch_completion_changes(job_id,relation_name,resource_id,before_state,after_state,changed_by) VALUES(job.id,'production_orders',r.id,to_jsonb(r),to_jsonb(r),actor_id) ON CONFLICT DO NOTHING;
  END LOOP;
  UPDATE public.production_orders o SET status=CASE WHEN o.status IN('shipped','cancelled','canceled') THEN o.status ELSE 'closed' END,updated_at=now() WHERE o.id IN(
   SELECT coalesce(l.production_order_id,l.order_id) FROM public.production_lots l WHERE l.pcp_import_batch_id=job.batch_id)
   AND NOT EXISTS(SELECT 1 FROM public.production_lots child WHERE coalesce(child.production_order_id,child.order_id)=o.id
    AND lower(coalesce(child.status,'')) NOT IN('closed','completed','shipped','cancelled','canceled'));
  FOR r IN SELECT o.* FROM public.production_orders o JOIN private.admin_batch_completion_changes j ON j.resource_id=o.id AND j.relation_name='production_orders' AND j.job_id=job.id LOOP
   UPDATE private.admin_batch_completion_changes SET after_state=to_jsonb(r) WHERE job_id=job.id AND relation_name='production_orders' AND resource_id=r.id;
  END LOOP;
  UPDATE private.admin_batch_completion_context SET action='final' WHERE txid=txid_current();
  UPDATE public.promob_import_batches SET production_closed_at=now(),production_closed_by=actor_id,
   production_closed_reason=job.admin_reason,production_closure_pending=false WHERE id=job.batch_id;
  INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
  VALUES(actor_id,'admin_batch_completion.completed','promob_import_batches',job.batch_id::text,
   jsonb_build_object('job_id',job.id,'declaration',job.admin_declaration,'processed',processed_count,'collector_reading_created',false),true);
 ELSIF processed_count-coalesce((job.summary->>'progress_checkpoint')::integer,0)>=250 THEN
  PERFORM public.refresh_pcp_batch_progress(job.batch_id);
  UPDATE private.external_packaging_imports SET summary=summary||jsonb_build_object('progress_checkpoint',processed_count) WHERE id=job.id;
 END IF;
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 VALUES(actor_id,'admin_batch_completion.chunk','promob_import_batches',job.batch_id::text,
  jsonb_build_object('job_id',job.id,'created_by',job.created_by,'resumed_by',actor_id,'processed',processed_count,'remaining',remaining),true);
 DELETE FROM private.admin_batch_completion_context WHERE txid=txid_current();
 RETURN private.admin_batch_completion_summary(job.id);
END $function$
$definition$;
 IF (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM prior THEN
  RAISE EXCEPTION 'CONSULTATION_COMPLETION_PERFORMANCE_METADATA_DRIFT: private.admin_batch_completion_apply(uuid)'; END IF;
END $upgrade$;
DO $upgrade$
DECLARE target regprocedure:= 'get_general_lot_consultation_v1(uuid)'::regprocedure; prior jsonb;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target) NOT IN('c54841bc924dde3654a98d0c1cfa7606','9f3ace85ed981c08957949f9eaf2a77c') THEN
  RAISE EXCEPTION 'CONSULTATION_COMPLETION_PERFORMANCE_SOURCE_DRIFT: get_general_lot_consultation_v1(uuid)'; END IF;
 SELECT to_jsonb(p)-ARRAY['oid','prosrc'] INTO prior FROM pg_proc p WHERE p.oid=target;
 EXECUTE $definition$CREATE OR REPLACE FUNCTION public.get_general_lot_consultation_v1(p_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE result jsonb;
BEGIN
 IF NOT public.can_view_order_consultation() OR private.ws_requested_sector() IS NULL THEN RAISE EXCEPTION 'ORDER_CONSULTATION_ACCESS_DENIED' USING errcode='42501'; END IF;
 IF p_batch_id IS NULL THEN RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 -- Share authorized headers in one statement; all tables still apply their RLS.
WITH batch AS MATERIALIZED (
 SELECT b.id,b.general_lot_code,b.file_name,b.created_at,b.production_archived,b.production_closed_at FROM public.promob_import_batches b WHERE b.id=p_batch_id
), initial_lots AS MATERIALIZED (
 SELECT l.id FROM public.production_lots l
 WHERE l.pcp_import_batch_id=p_batch_id AND EXISTS(SELECT 1 FROM batch)
), scoped_pieces AS NOT MATERIALIZED (
 -- Disjoint branches use the existing batch/lot indexes. Legacy null-batch
 -- pieces retain their authorized parent-lot fallback; no row bypasses RLS.
 SELECT p.* FROM public.production_pieces p
 WHERE p.is_active IS TRUE AND p.pcp_import_batch_id=p_batch_id AND EXISTS(SELECT 1 FROM batch)
 UNION ALL
 SELECT p.* FROM public.production_pieces p
 WHERE p.is_active IS TRUE AND p.pcp_import_batch_id IS NULL
   AND p.lot_id IN(SELECT id FROM initial_lots) AND EXISTS(SELECT 1 FROM batch)
), pieces AS MATERIALIZED (
 SELECT p.id,p.traceability_code,p.piece_code,p.machining_code,p.machining_side_a,p.machining_side_b,p.machining_source,p.piece_name,p.description,p.material,p.color,p.length,p.width,p.thickness,p.height,p.quantity,p.lot_id,p.production_order_id,p.pcp_import_batch_id,p.is_active,p.is_rework,p.is_replacement,p.is_blocked,p.block_reason,p.status,p.current_stage,p.updated_at,p.route_steps,p.completed_steps,p.manual_joinery,p.manual_joinery_reason,p.requires_joinery,p.environment,p.environment_name,p.order_number,p.lot_code,p.general_lot_code,p.customer_name,p.module_name,p.grain_direction,p.edge_front,p.edge_back,p.edge_left,p.edge_right,p.sequence_number,p.total_in_lot,CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END pcp_item
 FROM scoped_pieces p LEFT JOIN public.production_lot_items item ON item.id=p.legacy_production_lot_item_id

 ORDER BY p.id LIMIT 50001
), lots AS MATERIALIZED (
 SELECT l.id,l.lot_code,l.order_number,l.production_order_id,l.order_id,l.pcp_import_batch_id,l.general_lot_code,l.customer_name,l.created_at,l.detail_archived_at,l.status,l.current_status
 FROM public.production_lots l
 WHERE l.id IN(SELECT id FROM initial_lots UNION SELECT lot_id FROM pieces)
), orders AS MATERIALIZED (
 SELECT o.id,o.order_code,o.order_number,o.customer_order_number,o.system_order_number,o.customer_name,o.created_at FROM public.production_orders o WHERE o.id IN(
 SELECT coalesce(p.production_order_id,l.production_order_id,l.order_id) FROM pieces p LEFT JOIN lots l ON l.id=p.lot_id)
)
SELECT jsonb_build_object('version',1,'complete',true,'found',EXISTS(SELECT 1 FROM batch),'sector_id',private.ws_requested_sector(),'batch_id',p_batch_id,
 'as_of',statement_timestamp(),'record',(SELECT to_jsonb(b) FROM batch b),'lots',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.id) FROM lots l),'[]'::jsonb),
 'pieces',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM pieces p),'[]'::jsonb),'piece_count',(SELECT count(*) FROM pieces),
 'orders',coalesce((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM orders o),'[]'::jsonb),'batches',coalesce((SELECT jsonb_agg(to_jsonb(b)) FROM batch b),'[]'::jsonb)) INTO result;
 IF (result->>'piece_count')::integer>50000 OR jsonb_array_length(result->'lots')>50000 THEN RAISE EXCEPTION 'Consulta muito grande. Selecione um pedido menor. Nenhum total parcial foi exibido.' USING errcode='54000'; END IF;
 RETURN result;
END $function$
$definition$;
 IF (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM prior THEN
  RAISE EXCEPTION 'CONSULTATION_COMPLETION_PERFORMANCE_METADATA_DRIFT: get_general_lot_consultation_v1(uuid)'; END IF;
END $upgrade$;
NOTIFY pgrst,'reload schema';
COMMIT;
