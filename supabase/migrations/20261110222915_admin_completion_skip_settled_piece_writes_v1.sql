SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='20s';
DO $preflight$
DECLARE d text;
BEGIN
 SELECT pg_get_functiondef(oid) INTO d FROM pg_proc WHERE oid='private.admin_batch_completion_apply(uuid)'::regprocedure;
 IF md5(d)<>'1f8d497423e286b9f1cf213d5fb86059' THEN RAISE EXCEPTION 'ADMIN_SETTLED_WRITE_BASELINE_DRIFT'; END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot)
 VALUES('admin_completion_skip_settled_writes_v1',jsonb_build_object('definition',d,'definition_md5',md5(d)));
END $preflight$;
CREATE OR REPLACE FUNCTION private.admin_batch_completion_apply(p_job uuid)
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
   WHERE id=p.id AND NOT coalesce((
    -- The declaration, evidence, related-work checks and per-piece audit above
    -- still run. A physically settled piece needs no repeated wide-row rewrite.
    status='completed' AND current_stage='Concluída' AND is_blocked IS FALSE
    AND rework_status='none' AND replacement_status='none'
    AND cardinality(d.route_prefix)>0 AND route_steps=d.route_prefix AND completed_steps=d.route_prefix
    AND packaging_status IS NOT DISTINCT FROM CASE WHEN EXISTS(SELECT 1 FROM unnest(d.route_prefix) stage
      WHERE public.normalize_route_step_code(stage)='packaging') THEN 'packed' ELSE packaging_status END
   ),false);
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
;
UPDATE private.file_job_contract_journal_v1 SET after_snapshot=(
 SELECT jsonb_build_object('definition',pg_get_functiondef(oid),'definition_md5',md5(pg_get_functiondef(oid)))
 FROM pg_proc WHERE oid='private.admin_batch_completion_apply(uuid)'::regprocedure)
WHERE name='admin_completion_skip_settled_writes_v1';
