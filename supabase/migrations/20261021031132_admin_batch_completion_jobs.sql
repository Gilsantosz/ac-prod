-- Audited administrator production completion: jobs. No production batch is closed by this migration.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='25s';
DO $admin_install$
DECLARE item jsonb; current_meta jsonb; target regprocedure; definition text; old_body text;
 journal jsonb; snapshot jsonb; after_objects jsonb:='[]'; target_name text;
BEGIN
 IF to_regclass('private.admin_batch_completion_rollout_v1') IS NOT NULL THEN
  IF (SELECT pg_get_userbyid(relowner)<>'postgres' OR NOT relrowsecurity OR relforcerowsecurity OR coalesce(array_to_string(relacl,','),'')<>'postgres=arwdDxtm/postgres' FROM pg_class WHERE oid='private.admin_batch_completion_rollout_v1'::regclass) OR EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='private.admin_batch_completion_rollout_v1'::regclass) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_JOURNAL_PRIVACY_DRIFT'; END IF;
  EXECUTE 'SELECT payload FROM private.admin_batch_completion_rollout_v1 WHERE phase=$1' INTO journal USING 'jobs';
  IF journal IS NOT NULL THEN
   IF (SELECT jsonb_agg(jsonb_build_object('name',n.nspname||'.'||c.relname,'owner',pg_get_userbyid(c.relowner),'kind',c.relkind,'acl',c.relacl,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'options',c.reloptions,'view',CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid,true) END,'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'acl',a.attacl,'type',format_type(a.atttypid,a.atttypmod),'null',a.attnotnull,'generated',a.attgenerated,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),'constraints',(SELECT jsonb_agg(jsonb_build_object('name',con.conname,'type',con.contype,'validated',con.convalidated,'def',pg_get_constraintdef(con.oid,true)) ORDER BY con.conname) FROM pg_constraint con WHERE con.conrelid=c.oid),'policies',(SELECT jsonb_agg(to_jsonb(p)-'oid' ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid),'triggers',(SELECT jsonb_agg(jsonb_build_object('name',t.tgname,'enabled',t.tgenabled,'def',pg_get_triggerdef(t.oid,true)) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal)) ORDER BY n.nspname,c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname||'.'||c.relname=ANY('{private.admin_batch_completion_rollout_v1,private.admin_batch_completion_changes,private.admin_batch_completion_context,private.external_packaging_official_imports,public.active_traceability_lots,public.active_traceability_pieces,sector_workspace.promob_import_batches,private.external_packaging_imports,public.promob_import_batches}'::text[])) IS DISTINCT FROM journal->'relation_contract' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_RELATION_DRIFT'; END IF;
   FOR item IN SELECT value FROM jsonb_array_elements(journal->'after_functions') LOOP
    IF (SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(item->>'identity')) IS DISTINCT FROM item->'metadata' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_INSTALLATION_DRIFT'; END IF;
   END LOOP;
   RETURN;
  END IF;
  IF 'jobs'='foundation' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_UNKNOWN_JOURNAL'; END IF;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM private.admin_batch_completion_rollout_v1 WHERE phase='foundation') THEN RAISE EXCEPTION 'ADMIN_COMPLETION_FOUNDATION_REQUIRED'; END IF; SELECT payload INTO journal FROM private.admin_batch_completion_rollout_v1 WHERE phase='foundation'; IF (SELECT jsonb_agg(jsonb_build_object('name',n.nspname||'.'||c.relname,'owner',pg_get_userbyid(c.relowner),'kind',c.relkind,'acl',c.relacl,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'options',c.reloptions,'view',CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid,true) END,'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'acl',a.attacl,'type',format_type(a.atttypid,a.atttypmod),'null',a.attnotnull,'generated',a.attgenerated,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),'constraints',(SELECT jsonb_agg(jsonb_build_object('name',con.conname,'type',con.contype,'validated',con.convalidated,'def',pg_get_constraintdef(con.oid,true)) ORDER BY con.conname) FROM pg_constraint con WHERE con.conrelid=c.oid),'policies',(SELECT jsonb_agg(to_jsonb(p)-'oid' ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid),'triggers',(SELECT jsonb_agg(jsonb_build_object('name',t.tgname,'enabled',t.tgenabled,'def',pg_get_triggerdef(t.oid,true)) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal)) ORDER BY n.nspname,c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname||'.'||c.relname=ANY('{private.admin_batch_completion_rollout_v1,private.admin_batch_completion_changes,private.admin_batch_completion_context,private.external_packaging_official_imports,public.active_traceability_lots,public.active_traceability_pieces,sector_workspace.promob_import_batches,private.external_packaging_imports,public.promob_import_batches}'::text[])) IS DISTINCT FROM journal->'relation_contract' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_FOUNDATION_RELATION_DRIFT'; END IF; FOR item IN SELECT value FROM jsonb_array_elements(journal->'after_functions') LOOP IF (SELECT to_jsonb(p)-'oid' FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure(item->>'identity')) IS DISTINCT FROM item->'metadata' THEN RAISE EXCEPTION 'ADMIN_COMPLETION_FOUNDATION_FUNCTION_DRIFT'; END IF; END LOOP; snapshot:='[]'::jsonb;
 IF EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname||'.'||p.proname IN(SELECT jsonb_array_elements_text('["private.admin_batch_completion_apply", "public.apply_admin_batch_completion_chunk_v1", "public.stop_admin_batch_completion_v1", "public.preview_admin_batch_completion_v1", "public.confirm_admin_batch_completion_v1"]'::jsonb))) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_FUNCTION_EXISTS'; END IF;
 EXECUTE $admin_ddl$CREATE FUNCTION private.admin_batch_completion_apply(p_job uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='3s' SET statement_timeout='25s' AS $fn$
DECLARE job private.external_packaging_imports; d private.external_packaging_decisions; selected uuid;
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
END $fn$;

CREATE FUNCTION public.apply_admin_batch_completion_chunk_v1(p_job_id uuid) RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT private.admin_batch_completion_apply(p_job_id)
$fn$;

CREATE FUNCTION public.stop_admin_batch_completion_v1(p_job_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='3s' AS $fn$
DECLARE job private.external_packaging_imports; selected uuid;
BEGIN
 SELECT * INTO job FROM private.external_packaging_imports WHERE id=p_job_id AND source_kind='admin_confirmation';
 IF NOT FOUND THEN RAISE EXCEPTION 'Encerramento administrativo não localizado.' USING errcode='P0002'; END IF;
 selected:=private.admin_batch_completion_authorize(job.batch_id);
 IF selected<>job.sector_id THEN RAISE EXCEPTION 'Selecione o setor original do encerramento.' USING errcode='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('external_packaging/'||job.batch_id::text,0));
 SELECT * INTO job FROM private.external_packaging_imports WHERE id=job.id FOR UPDATE;
 IF job.state='applying' THEN
  UPDATE private.external_packaging_imports SET state='stopped',summary=summary||jsonb_build_object('can_apply',false,
   'can_resume',false,'stopped_by',auth.uid(),'stopped_at',now(),'errors',jsonb_build_array('Processo interrompido. Alterações já aplicadas foram preservadas e auditadas.')) WHERE id=job.id;
  INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
  VALUES(auth.uid(),'admin_batch_completion.stopped','promob_import_batches',job.batch_id::text,jsonb_build_object('job_id',job.id),true);
 END IF;
 RETURN private.admin_batch_completion_summary(job.id);
END $fn$;

CREATE FUNCTION public.preview_admin_batch_completion_v1(p_batch_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='3s' SET statement_timeout='25s' AS $fn$
DECLARE selected uuid:=private.admin_batch_completion_authorize(p_batch_id); plan jsonb; target uuid; declaration jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('external_packaging/'||p_batch_id::text,0));
 SELECT id INTO target FROM private.external_packaging_imports WHERE batch_id=p_batch_id AND state='applying';
 IF target IS NOT NULL AND (SELECT sector_id FROM private.external_packaging_imports WHERE id=target) IS DISTINCT FROM selected THEN RAISE EXCEPTION 'Processo pertence a outro setor.' USING errcode='42501'; END IF;
 IF target IS NOT NULL THEN
  IF (SELECT source_kind FROM private.external_packaging_imports WHERE id=target)<>'admin_confirmation' THEN
   RAISE EXCEPTION 'Existe uma conciliação CSV em andamento. Encerre ou interrompa esse processo antes.' USING errcode='55000';
  END IF;
  RETURN private.admin_batch_completion_summary(target)||jsonb_build_object('latest_job',private.admin_batch_completion_summary(target));
 END IF;
 IF EXISTS(SELECT 1 FROM public.promob_import_batches WHERE id=p_batch_id AND production_archived AND production_closed_at IS NULL) THEN
  RETURN (SELECT jsonb_build_object('state','already_completed','closed',true,'job_id',NULL,'id',NULL,
   'batch_id',b.id,'sector_id',selected,'source_kind','natural_completion','created_by',NULL,'processed',0,'total',0,
   'summary',jsonb_build_object('can_apply',false,'can_resume',false,'errors','[]'::jsonb),
   'batch',jsonb_build_object('id',b.id,'general_lot_code',b.general_lot_code,'production_archived',true,
     'production_closed_at',NULL,'production_closed_by',NULL,'production_closed_reason',NULL))
   FROM public.promob_import_batches b WHERE b.id=p_batch_id);
 END IF;
 IF (SELECT production_closed_at FROM public.promob_import_batches WHERE id=p_batch_id) IS NOT NULL THEN
  SELECT id INTO target FROM private.external_packaging_imports WHERE batch_id=p_batch_id AND source_kind='admin_confirmation'
   AND sector_id=selected AND state='completed' ORDER BY completed_at DESC,id DESC LIMIT 1;
  IF target IS NULL THEN RAISE EXCEPTION 'Selecione o setor original do encerramento.' USING errcode='42501'; END IF;
  RETURN private.admin_batch_completion_summary(target)||jsonb_build_object('latest_job',private.admin_batch_completion_summary(target));
 END IF;
 plan:=private.admin_batch_completion_plan(p_batch_id);
 SELECT id INTO target FROM private.external_packaging_imports WHERE batch_id=p_batch_id AND source_kind='admin_confirmation'
  AND sector_id=selected AND state='preview' AND fingerprint=plan->>'fingerprint' ORDER BY created_at DESC,id DESC LIMIT 1;
 IF target IS NULL THEN
  declaration:=jsonb_build_object('version',1,'kind','admin_confirmation_preview','batch_id',p_batch_id,
   'created_by',auth.uid(),'created_at',now(),'scope','entire_batch_production');
  INSERT INTO private.external_packaging_imports(batch_id,sector_id,file_name,file_hash,file_bytes,mapping,created_by,summary,fingerprint,source_kind,admin_declaration)
  VALUES(p_batch_id,selected,'encerramento-administrativo.json',encode(sha256(convert_to(declaration::text,'UTF8')),'hex'),
   convert_to(declaration::text,'UTF8'),jsonb_build_object('kind','admin_confirmation'),auth.uid(),plan->'summary',plan->>'fingerprint','admin_confirmation',declaration)
  RETURNING id INTO target;
  INSERT INTO private.external_packaging_decisions(import_id,root_piece_id,piece_id,identifier,match_method,action,reason,before_state,route_prefix,match_context)
  SELECT target,x.root_piece_id,x.piece_id,x.before_state->>'traceability_code','admin_declaration','complete',
   'Prévia de encerramento integral por administrador.',x.before_state,x.route_prefix,x.match_context
  FROM jsonb_to_recordset(plan->'rows') x(root_piece_id uuid,piece_id uuid,before_state jsonb,route_prefix text[],match_context jsonb);
 END IF;
 RETURN private.admin_batch_completion_summary(target)||jsonb_build_object('latest_job',NULL);
END $fn$;

CREATE FUNCTION public.confirm_admin_batch_completion_v1(p_job_id uuid,p_fingerprint text,p_reason text,p_confirmation text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='3s' SET statement_timeout='25s' AS $fn$
DECLARE job private.external_packaging_imports; selected uuid; plan jsonb; phrase text; declaration jsonb;
BEGIN
 SELECT * INTO job FROM private.external_packaging_imports WHERE id=p_job_id AND source_kind='admin_confirmation';
 IF NOT FOUND THEN RAISE EXCEPTION 'Prévia administrativa não localizada.' USING errcode='P0002'; END IF;
 selected:=private.admin_batch_completion_authorize(job.batch_id);
 IF selected<>job.sector_id THEN RAISE EXCEPTION 'Selecione o setor original da prévia.' USING errcode='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('external_packaging/'||job.batch_id::text,0));
 SELECT * INTO job FROM private.external_packaging_imports WHERE id=p_job_id FOR UPDATE;
 IF job.state IN('applying','completed') THEN RETURN private.admin_batch_completion_summary(job.id); END IF;
 IF job.state<>'preview' THEN RAISE EXCEPTION 'Gere uma nova prévia após interromper o processo.' USING errcode='55000'; END IF;
 IF length(btrim(coalesce(p_reason,''))) NOT BETWEEN 10 AND 2000 THEN
  RAISE EXCEPTION 'Informe um motivo de 10 a 2.000 caracteres.' USING errcode='22023'; END IF;
 SELECT 'ENCERRAR LOTE '||coalesce(nullif(btrim(general_lot_code),''),id::text) INTO phrase FROM public.promob_import_batches WHERE id=job.batch_id;
 IF p_confirmation IS DISTINCT FROM phrase THEN RAISE EXCEPTION 'Digite exatamente a confirmação apresentada.' USING errcode='22023'; END IF;
 plan:=private.admin_batch_completion_plan(job.batch_id);
 IF p_fingerprint IS DISTINCT FROM job.fingerprint OR plan->>'fingerprint' IS DISTINCT FROM job.fingerprint
   OR (plan->'summary'->>'can_apply')::boolean IS NOT TRUE THEN
  RAISE EXCEPTION 'A composição ou o estado mudou. Gere uma nova prévia.' USING errcode='40001'; END IF;
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE batch_id=job.batch_id AND state='applying' AND id<>job.id) THEN
  RAISE EXCEPTION 'Existe outro processo em andamento para o lote.' USING errcode='55000'; END IF;
 declaration:=jsonb_build_object('version',1,'kind','admin_confirmation','job_id',job.id,'batch_id',job.batch_id,
  'sector_id',selected,'declared_by',auth.uid(),'declared_at',now(),'reason',btrim(p_reason),
  'confirmation',phrase,'fingerprint',job.fingerprint,'scope','all_remaining_routes_replacements_quality_blocks',
  'collector_reading_created',false,'oee_time_inferred',false);
 UPDATE private.external_packaging_imports SET state='applying',confirmed_at=now(),admin_reason=btrim(p_reason),
  admin_declaration=declaration,file_bytes=convert_to(declaration::text,'UTF8'),
  file_hash=encode(sha256(convert_to(declaration::text,'UTF8')),'hex') WHERE id=job.id;
 INSERT INTO private.admin_batch_completion_context VALUES(txid_current(),auth.uid(),job.batch_id,job.id,'confirm');
 UPDATE public.promob_import_batches SET production_closure_pending=true WHERE id=job.batch_id;
 DELETE FROM private.admin_batch_completion_context WHERE txid=txid_current();
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 VALUES(auth.uid(),'admin_batch_completion.confirmed','promob_import_batches',job.batch_id::text,declaration,true);
 RETURN private.admin_batch_completion_summary(job.id);
END $fn$;$admin_ddl$;
 FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_completion_apply' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',target); END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname='admin_batch_completion_apply' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (grant_row.grantee='authenticated'::regrole AND grant_row.privilege_type='EXECUTE' AND NOT grant_row.is_grantable)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='apply_admin_batch_completion_chunk_v1' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',target); END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='apply_admin_batch_completion_chunk_v1' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (grant_row.grantee='authenticated'::regrole AND grant_row.privilege_type='EXECUTE' AND NOT grant_row.is_grantable)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='stop_admin_batch_completion_v1' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',target); END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='stop_admin_batch_completion_v1' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (grant_row.grantee='authenticated'::regrole AND grant_row.privilege_type='EXECUTE' AND NOT grant_row.is_grantable)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='preview_admin_batch_completion_v1' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',target); END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='preview_admin_batch_completion_v1' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (grant_row.grantee='authenticated'::regrole AND grant_row.privilege_type='EXECUTE' AND NOT grant_row.is_grantable)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='confirm_admin_batch_completion_v1' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',target); EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',target); END LOOP;
FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='confirm_admin_batch_completion_v1' LOOP IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) grant_row WHERE p.oid=target AND grant_row.grantee<>p.proowner AND NOT (grant_row.grantee='authenticated'::regrole AND grant_row.privilege_type='EXECUTE' AND NOT grant_row.is_grantable)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_FUNCTION_ACL_UNEXPECTED'; END IF; END LOOP;

 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) grant_row WHERE n.nspname='private' AND c.relname IN('admin_batch_completion_changes','admin_batch_completion_context','admin_batch_completion_rollout_v1','external_packaging_official_imports') AND grant_row.grantee<>c.relowner) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_RELATION_ACL_UNEXPECTED'; END IF;
 IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) grant_row WHERE n.nspname='public' AND c.relname IN('active_traceability_lots','active_traceability_pieces') AND grant_row.grantee<>c.relowner AND NOT(grant_row.grantee IN('authenticated'::regrole,'service_role'::regrole) AND grant_row.privilege_type='SELECT' AND NOT grant_row.is_grantable)) THEN RAISE EXCEPTION 'ADMIN_COMPLETION_NEW_VIEW_ACL_UNEXPECTED'; END IF;
 FOR target_name IN SELECT value FROM jsonb_array_elements_text('["private.admin_batch_completion_apply", "public.apply_admin_batch_completion_chunk_v1", "public.stop_admin_batch_completion_v1", "public.preview_admin_batch_completion_v1", "public.confirm_admin_batch_completion_v1"]'::jsonb) LOOP
  FOR target IN SELECT oid::regprocedure FROM pg_proc WHERE pronamespace=split_part(target_name,'.',1)::regnamespace AND proname=split_part(target_name,'.',2) LOOP
   after_objects:=after_objects||jsonb_build_array(jsonb_build_object('identity',target::text,'new',true,'metadata',
    (SELECT to_jsonb(p)-'oid' FROM pg_proc p WHERE p.oid=target)));
  END LOOP;
 END LOOP;
 INSERT INTO private.admin_batch_completion_rollout_v1(phase,payload) VALUES('jobs',jsonb_build_object('before_functions',snapshot,
  'after_functions',after_objects,'relation_contract',(SELECT jsonb_agg(jsonb_build_object('name',n.nspname||'.'||c.relname,'owner',pg_get_userbyid(c.relowner),'kind',c.relkind,'acl',c.relacl,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,'options',c.reloptions,'view',CASE WHEN c.relkind='v' THEN pg_get_viewdef(c.oid,true) END,'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'acl',a.attacl,'type',format_type(a.atttypid,a.atttypmod),'null',a.attnotnull,'generated',a.attgenerated,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),'constraints',(SELECT jsonb_agg(jsonb_build_object('name',con.conname,'type',con.contype,'validated',con.convalidated,'def',pg_get_constraintdef(con.oid,true)) ORDER BY con.conname) FROM pg_constraint con WHERE con.conrelid=c.oid),'policies',(SELECT jsonb_agg(to_jsonb(p)-'oid' ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid),'triggers',(SELECT jsonb_agg(jsonb_build_object('name',t.tgname,'enabled',t.tgenabled,'def',pg_get_triggerdef(t.oid,true)) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal)) ORDER BY n.nspname,c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname||'.'||c.relname=ANY('{private.admin_batch_completion_rollout_v1,private.admin_batch_completion_changes,private.admin_batch_completion_context,private.external_packaging_official_imports,public.active_traceability_lots,public.active_traceability_pieces,sector_workspace.promob_import_batches,private.external_packaging_imports,public.promob_import_batches}'::text[])),'before_batch_view',' SELECT id,
    integration_id,
    source_type,
    file_name,
    file_hash,
    promob_project_code,
    promob_project_name,
    customer_name,
    order_code,
    raw_xml_storage_path,
    raw_json_storage_path,
    status,
    error_message,
    imported_by,
    imported_at,
    created_at,
    file_size,
    total_parts,
    total_errors,
    total_warnings,
    validated_at,
    generated_op_id,
    retention_until,
    backup_status,
    notes,
    source_format,
    mapping_profile,
    mapping_version,
    total_lines,
    valid_lines,
    empty_lines,
    duplicate_lines,
    error_details,
    general_lot_code,
    completed_parts,
    pending_parts,
    progress_percent,
    total_operations,
    completed_operations,
    client_lots_count,
    customers_count,
    original_storage_path,
    normalized_storage_prefix,
    manifest_storage_path,
    parser_version,
    backup_verified_at,
    collection_snapshot_updated_at
   FROM promob_import_batches r
  WHERE private.ws_matches_in_sector(( SELECT private.ws_requested_sector() AS ws_requested_sector), ''promob_import_batches''::text, to_jsonb(r.*));','created_names','["private.admin_batch_completion_apply", "public.apply_admin_batch_completion_chunk_v1", "public.stop_admin_batch_completion_v1", "public.preview_admin_batch_completion_v1", "public.confirm_admin_batch_completion_v1"]'::jsonb));
END;
$admin_install$;
NOTIFY pgrst,'reload schema';
COMMIT;
