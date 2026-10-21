-- Private audited declaration pipeline. Installation/rollback and grants are
-- supplied by the guarded migration; this file is the reviewed function source.
CREATE FUNCTION private.admin_batch_completion_authorize(p_batch_id uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE actor public.profiles; selected uuid:=private.ws_requested_sector(); b public.promob_import_batches;
BEGIN
 SELECT * INTO actor FROM public.profiles WHERE id=auth.uid() AND active IS TRUE;
 IF coalesce(auth.role(),'')<>'authenticated' OR actor.id IS NULL OR actor.role IS DISTINCT FROM 'admin'
   OR selected IS NULL OR NOT coalesce(private.sector_can_read(selected),false) THEN
  RAISE EXCEPTION 'Somente um administrador ativo pode encerrar a produção neste setor.' USING errcode='42501';
 END IF;
 SELECT * INTO b FROM public.promob_import_batches WHERE id=p_batch_id;
 IF NOT FOUND OR private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b)) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'Lote não disponível no setor selecionado.' USING errcode='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch_id
    AND private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l)) IS DISTINCT FROM true)
 OR EXISTS(SELECT 1 FROM public.production_orders o WHERE o.id IN(
    SELECT coalesce(l.production_order_id,l.order_id) FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch_id)
    AND private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o)) IS DISTINCT FROM true) THEN
  RAISE EXCEPTION 'O encerramento exige acesso a todos os pedidos deste lote.' USING errcode='42501';
 END IF;
 RETURN selected;
END $fn$;

CREATE FUNCTION private.admin_batch_effective_route(p public.production_pieces) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
 SELECT CASE WHEN cardinality(coalesce(p.route_steps,'{}'::text[]))>0 THEN p.route_steps
 ELSE array_remove(ARRAY[
  CASE WHEN p.requires_cut THEN 'cut' END,CASE WHEN p.requires_edge THEN 'edge' END,
  CASE WHEN p.requires_cnc THEN 'cnc' END,CASE WHEN p.requires_joinery OR p.manual_joinery THEN 'joinery' END,
  CASE WHEN p.requires_separation THEN 'separation' END,CASE WHEN p.requires_packaging THEN 'packaging' END
 ]::text[],NULL) END
$fn$;

CREATE FUNCTION private.admin_batch_quality_in_scope(q public.quality_nonconformities,p_batch uuid,p_sector uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT private.ws_matches_in_sector(p_sector,'quality_nonconformities',to_jsonb(q)) IS TRUE
  AND (q.piece_id IS NOT NULL OR q.lot_id IS NOT NULL)
  AND (q.piece_id IS NULL OR EXISTS(SELECT 1 FROM public.production_pieces p LEFT JOIN public.production_lots l ON l.id=p.lot_id
   WHERE p.id=q.piece_id AND p.pcp_import_batch_id=p_batch
    AND (q.lot_id IS NULL OR q.lot_id=p.lot_id)
    AND (q.production_order_id IS NULL OR q.production_order_id=coalesce(p.production_order_id,l.production_order_id,l.order_id))))
  AND (q.lot_id IS NULL OR EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=q.lot_id AND l.pcp_import_batch_id=p_batch
    AND (q.production_order_id IS NULL OR q.production_order_id=coalesce(l.production_order_id,l.order_id))))
$fn$;

CREATE FUNCTION private.admin_batch_piece_state(p_piece_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('piece',to_jsonb(p),
  'replacement_orders',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id),'[]') FROM public.replacement_orders r
   WHERE r.original_piece_id=p.id OR r.replacement_piece_id=p.id),
  'rework_orders',(SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id),'[]') FROM public.rework_orders r
   WHERE r.original_piece_id=p.id OR r.replacement_piece_id=p.id),
  'quality_nonconformities',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]') FROM public.quality_nonconformities q WHERE q.piece_id=p.id),
  'quality_actions',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') FROM public.quality_actions a JOIN public.quality_nonconformities q ON q.id=a.nonconformity_id WHERE q.piece_id=p.id))
 FROM public.production_pieces p WHERE p.id=p_piece_id
$fn$;

CREATE FUNCTION private.admin_batch_normalize_rows(p_job uuid,p_relation text,p_rows jsonb) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT coalesce(jsonb_agg(CASE WHEN journal.after_state=item.value THEN journal.before_state ELSE item.value END
  ORDER BY item.value->>'id'),'[]'::jsonb)
 FROM jsonb_array_elements(p_rows) item(value)
 LEFT JOIN private.admin_batch_completion_changes journal ON journal.job_id=p_job
  AND journal.relation_name=p_relation AND journal.resource_id=(item.value->>'id')::uuid
$fn$;

CREATE FUNCTION private.admin_batch_parent_state(p_batch uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object(
 'lots',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',l.id,'batch_id',l.pcp_import_batch_id,'order_id',l.order_id,'production_order_id',l.production_order_id) ORDER BY l.id),'[]') FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch),
 'quality_nonconformities',(SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.id),'[]') FROM public.quality_nonconformities q WHERE q.piece_id IS NULL AND q.lot_id IN(SELECT l.id FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch)),
 'quality_actions',(SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id),'[]') FROM public.quality_actions a JOIN public.quality_nonconformities q ON q.id=a.nonconformity_id WHERE q.piece_id IS NULL AND q.lot_id IN(SELECT l.id FROM public.production_lots l WHERE l.pcp_import_batch_id=p_batch)))
$fn$;

CREATE FUNCTION private.admin_batch_completion_plan(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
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
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(rows) r GROUP BY r->>'piece_id' HAVING count(*)>1) THEN
  errors:=errors||jsonb_build_array('Há mais de uma raiz lógica vinculada à mesma peça; revise as reposições.');
 END IF;
 SELECT jsonb_build_object('total_pieces',jsonb_array_length(rows),
  'total_roots',(SELECT count(*) FROM jsonb_array_elements(rows) r WHERE (r->'match_context'->>'admin_metric_eligible')::boolean),
  'pending_steps',coalesce(sum((SELECT count(*) FROM jsonb_array_elements_text(r->'route_prefix') step
    WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(r->'before_state'->'completed_steps')='array'
      THEN r->'before_state'->'completed_steps' ELSE '[]' END) done
      WHERE public.normalize_route_step_code(done)=public.normalize_route_step_code(step)))),0),
  'blocked_pieces',count(*) FILTER(WHERE r->'before_state'->>'is_blocked'='true' OR r->'before_state'->>'status' IN('blocked','rejected')),
  'rework_pieces',count(*) FILTER(WHERE r->'before_state'->>'rework_status' IN('pending','in_progress')
    OR r->'before_state'->>'status' IN('rework','rework_pending','rework_in_progress')),
  'pending_replacements',(SELECT count(DISTINCT q->>'id') FROM jsonb_array_elements(rows) z,
    jsonb_array_elements(z->'match_context'->'admin_state'->'replacement_orders') q
    WHERE coalesce(q->>'status','') NOT IN('completed','cancelled','Finalizada','Cancelada')),
  'open_nonconformities',(SELECT count(DISTINCT q->>'id') FROM jsonb_array_elements(rows) z,
    jsonb_array_elements(z->'match_context'->'admin_state'->'quality_nonconformities') q
    WHERE coalesce(q->>'status','') NOT IN('closed','cancelled','resolved','completed')),
  'parent_state',parent_state,'can_apply',jsonb_array_length(errors)=0,'errors',errors)
 INTO details FROM jsonb_array_elements(rows) r;
 RETURN jsonb_build_object('rows',rows,'summary',details,'fingerprint',md5(jsonb_build_object('rows',rows,'parents',parent_state)::text));
END $fn$;

CREATE FUNCTION private.admin_batch_record_change(p_job uuid,p_relation text,p_before jsonb,p_after jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM private.admin_batch_completion_context WHERE txid=txid_current() AND actor_id=auth.uid() AND job_id=p_job AND action='apply') THEN RAISE EXCEPTION 'Contexto administrativo ausente.' USING errcode='42501'; END IF;
 IF p_before IS NOT DISTINCT FROM p_after THEN RETURN; END IF;
 INSERT INTO private.admin_batch_completion_changes(job_id,relation_name,resource_id,before_state,after_state,changed_by)
 VALUES(p_job,p_relation,(p_before->>'id')::uuid,p_before,p_after,auth.uid())
 ON CONFLICT(job_id,relation_name,resource_id) DO UPDATE SET after_state=excluded.after_state,changed_by=auth.uid(),changed_at=now();
END $fn$;

CREATE FUNCTION private.has_admin_batch_completion_root_v1(p_root uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT EXISTS(SELECT 1 FROM private.external_packaging_imports i
  JOIN private.external_packaging_decisions d ON d.import_id=i.id
  JOIN public.production_pieces root ON root.id=d.root_piece_id AND root.pcp_import_batch_id=i.batch_id
  WHERE i.source_kind='admin_confirmation' AND i.state='completed' AND i.confirmed_at IS NOT NULL
   AND i.admin_reason IS NOT NULL AND d.processed AND d.action='complete' AND d.root_piece_id=p_root
   AND d.match_context->>'admin_metric_eligible'='true' AND d.after_state->>'status' IN('completed','packed','inspected','ready_for_shipping','shipped')
   AND ((auth.role()='service_role' AND private.ws_requested_sector() IS NULL)
    OR (private.ws_requested_sector()=i.sector_id AND private.ws_matches_in_sector(i.sector_id,'production_pieces',to_jsonb(root)))))
$fn$;

CREATE FUNCTION private.admin_batch_close_quality(p_job uuid,p_nc uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE job private.external_packaging_imports; selected uuid; q public.quality_nonconformities; a record; before_row jsonb; after_row jsonb;
BEGIN
 SELECT * INTO job FROM private.external_packaging_imports WHERE id=p_job AND source_kind='admin_confirmation' AND state='applying';
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM private.admin_batch_completion_context WHERE txid=txid_current() AND actor_id=auth.uid() AND job_id=p_job AND action='apply') THEN RAISE EXCEPTION 'Contexto administrativo ausente.' USING errcode='42501'; END IF;
 selected:=private.admin_batch_completion_authorize(job.batch_id);
 SELECT * INTO q FROM public.quality_nonconformities WHERE id=p_nc FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Não conformidade indisponível.' USING errcode='40001'; END IF;
 IF private.admin_batch_quality_in_scope(q,job.batch_id,selected) IS DISTINCT FROM true THEN RAISE EXCEPTION 'Não conformidade fora do lote, setor ou com vínculos divergentes.' USING errcode='42501'; END IF;
 IF q.status='closed' THEN
  IF EXISTS(SELECT 1 FROM public.quality_actions a WHERE a.nonconformity_id=q.id AND coalesce(a.status,'')<>'cancelled' AND (a.status IS DISTINCT FROM 'verified' OR a.efficacy_verified IS DISTINCT FROM true)) THEN RAISE EXCEPTION 'NC já encerrada contém ação pendente; regularize o fluxo de qualidade.' USING errcode='55000'; END IF;
  RETURN;
 END IF;
 FOR a IN SELECT * FROM public.quality_actions WHERE nonconformity_id=q.id ORDER BY id FOR UPDATE LOOP
  IF coalesce(a.status,'')='cancelled' OR (a.status='verified' AND a.efficacy_verified IS TRUE) THEN CONTINUE; END IF;
  before_row:=to_jsonb(a);
  UPDATE public.quality_actions SET status='cancelled',result_notes=concat_ws(E'\n',nullif(result_notes,''),'Cancelada por declaração administrativa '||job.id::text||' | '||job.admin_reason),updated_at=now() WHERE id=a.id;
  SELECT to_jsonb(x) INTO after_row FROM public.quality_actions x WHERE x.id=a.id;
  PERFORM private.admin_batch_record_change(job.id,'quality_actions',before_row,after_row);
 END LOOP;
 IF coalesce(q.status,'') IN('cancelled','resolved','completed') THEN RETURN; END IF;
 before_row:=to_jsonb(q);
 UPDATE public.quality_nonconformities SET status='closed',closed_at=now(),closed_by=auth.uid(),updated_at=now(),notes=concat_ws(E'\n',nullif(notes,''),'Encerramento administrativo '||job.id::text||' | '||job.admin_reason) WHERE id=q.id;
 SELECT to_jsonb(x) INTO after_row FROM public.quality_nonconformities x WHERE x.id=q.id;
 PERFORM private.admin_batch_record_change(job.id,'quality_nonconformities',before_row,after_row);
END $fn$;

CREATE FUNCTION private.admin_batch_completion_apply(p_job uuid) RETURNS jsonb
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

CREATE FUNCTION private.admin_batch_completion_import_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF NEW.source_kind IS DISTINCT FROM OLD.source_kind THEN
  RAISE EXCEPTION 'A origem de uma declaração é imutável.' USING errcode='42501'; END IF;
 IF OLD.source_kind='admin_confirmation' AND OLD.confirmed_at IS NOT NULL
  AND (NEW.file_bytes,NEW.file_hash,NEW.admin_reason,NEW.admin_declaration,NEW.batch_id,NEW.sector_id)
   IS DISTINCT FROM (OLD.file_bytes,OLD.file_hash,OLD.admin_reason,OLD.admin_declaration,OLD.batch_id,OLD.sector_id) THEN
  RAISE EXCEPTION 'A declaração confirmada é imutável.' USING errcode='42501'; END IF;
 RETURN NEW;
END $fn$;

CREATE FUNCTION private.admin_batch_completion_fields_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE ctx private.admin_batch_completion_context; job private.external_packaging_imports;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.production_closed_at IS NULL AND NEW.production_closed_by IS NULL AND NEW.production_closed_reason IS NULL
    AND NOT NEW.production_closure_pending THEN RETURN NEW; END IF;
 ELSE
  IF (NEW.production_closed_at,NEW.production_closed_by,NEW.production_closed_reason,NEW.production_closure_pending)
   IS NOT DISTINCT FROM (OLD.production_closed_at,OLD.production_closed_by,OLD.production_closed_reason,OLD.production_closure_pending) THEN RETURN NEW; END IF;
 END IF;
 SELECT * INTO ctx FROM private.admin_batch_completion_context WHERE txid=txid_current() AND actor_id=auth.uid() AND batch_id=NEW.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Use o encerramento administrativo auditado.' USING errcode='42501'; END IF;
 PERFORM private.admin_batch_completion_authorize(NEW.id);
 SELECT * INTO job FROM private.external_packaging_imports WHERE id=ctx.job_id AND batch_id=NEW.id AND source_kind='admin_confirmation';
 IF ctx.action='confirm' AND job.state='applying' AND NEW.production_closure_pending
   AND (NEW.production_closed_at,NEW.production_closed_by,NEW.production_closed_reason)
    IS NOT DISTINCT FROM (OLD.production_closed_at,OLD.production_closed_by,OLD.production_closed_reason) THEN RETURN NEW; END IF;
 IF ctx.action='final' AND job.state='completed' AND NEW.production_closed_at IS NOT NULL AND OLD.production_closed_at IS NULL
   AND NEW.production_closed_by=auth.uid() AND NEW.production_closed_reason=job.admin_reason AND NOT NEW.production_closure_pending
   AND coalesce(NEW.pending_parts,0)=0
   AND NOT EXISTS(SELECT 1 FROM private.external_packaging_decisions WHERE import_id=job.id AND NOT processed) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Transição de encerramento administrativo inválida.' USING errcode='42501';
END $fn$;

CREATE FUNCTION private.admin_batch_closed_lifecycle_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE row_body jsonb; batch_id uuid; batches uuid[]; closed_at timestamptz;
BEGIN
 IF TG_OP='UPDATE' AND (to_jsonb(NEW)-ARRAY['updated_at','notes']) IS NOT DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['updated_at','notes']) THEN RETURN NEW; END IF;
 -- Both sides matter: moving a piece or relationship away cannot reopen a closed batch.
 FOR row_body IN SELECT value FROM jsonb_array_elements(CASE WHEN TG_OP='UPDATE' THEN jsonb_build_array(to_jsonb(OLD),to_jsonb(NEW)) ELSE jsonb_build_array(to_jsonb(NEW)) END) LOOP
  IF TG_TABLE_NAME IN('production_pieces','production_lots') THEN
   batches:=ARRAY[(row_body->>'pcp_import_batch_id')::uuid];
  ELSE
   SELECT array_agg(DISTINCT candidate) INTO batches FROM (
    SELECT p.pcp_import_batch_id candidate FROM public.production_pieces p
     WHERE p.id IN((row_body->>'piece_id')::uuid,(row_body->>'original_piece_id')::uuid,(row_body->>'replacement_piece_id')::uuid)
    UNION SELECT l.pcp_import_batch_id FROM public.production_lots l WHERE l.id=(row_body->>'lot_id')::uuid
    UNION SELECT p.pcp_import_batch_id FROM public.quality_nonconformities q JOIN public.production_pieces p ON p.id=q.piece_id WHERE q.id=(row_body->>'nonconformity_id')::uuid
    UNION SELECT l.pcp_import_batch_id FROM public.quality_nonconformities q JOIN public.production_lots l ON l.id=q.lot_id WHERE q.id=(row_body->>'nonconformity_id')::uuid
   ) ids;
  END IF;
  FOREACH batch_id IN ARRAY coalesce(batches,'{}'::uuid[]) LOOP
   SELECT b.production_closed_at INTO closed_at FROM public.promob_import_batches b WHERE b.id=batch_id FOR KEY SHARE;
   IF closed_at IS NOT NULL THEN RAISE EXCEPTION 'A produção deste lote foi encerrada administrativamente; consulte seu histórico PCP.' USING errcode='55000'; END IF;
  END LOOP;
 END LOOP;
 RETURN NEW;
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

CREATE FUNCTION private.admin_batch_completion_summary(p_job uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT i.summary||jsonb_build_object('id',i.id,'job_id',i.id,'batch_id',i.batch_id,'sector_id',i.sector_id,
  'source_kind',i.source_kind,'created_by',i.created_by,'created_at',i.created_at,'confirmed_at',i.confirmed_at,
  'completed_at',i.completed_at,'state',i.state,'fingerprint',i.fingerprint,'reason',i.admin_reason,
  'confirmation_text','ENCERRAR LOTE '||coalesce(nullif(btrim(b.general_lot_code),''),b.id::text),
  'processed',(SELECT count(*) FROM private.external_packaging_decisions d WHERE d.import_id=i.id AND d.processed),
  'total',(SELECT count(*) FROM private.external_packaging_decisions d WHERE d.import_id=i.id),
  'summary',i.summary||jsonb_build_object('can_resume',i.state='applying','can_apply',i.state='preview' AND coalesce((i.summary->>'can_apply')::boolean,false)),
  'batch',jsonb_build_object('id',b.id,'general_lot_code',b.general_lot_code,'production_closed_at',b.production_closed_at,
   'production_closed_by',b.production_closed_by,'production_closed_reason',b.production_closed_reason,'production_archived',b.production_archived))
 FROM private.external_packaging_imports i JOIN public.promob_import_batches b ON b.id=i.batch_id
 WHERE i.id=p_job AND i.source_kind='admin_confirmation'
$fn$;

CREATE FUNCTION public.get_admin_batch_completion_v1(p_batch_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid:=private.admin_batch_completion_authorize(p_batch_id); target uuid;
BEGIN
 SELECT id INTO target FROM private.external_packaging_imports WHERE batch_id=p_batch_id AND source_kind='admin_confirmation' AND sector_id=selected
 ORDER BY (state='applying') DESC,created_at DESC,id DESC LIMIT 1;
 RETURN jsonb_build_object('latest_job',private.admin_batch_completion_summary(target));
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
END $fn$;
