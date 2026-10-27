BEGIN;
DO $upgrade$
DECLARE target regprocedure:='private.admin_batch_completion_plan(uuid)'::regprocedure; prior jsonb;
BEGIN
 IF (SELECT md5(prosrc) FROM pg_proc WHERE oid=target) NOT IN('e29ba62e75e93df259df5467be316e9c','f63a3b5933cce9897f1f4707ce9707e1') THEN
  RAISE EXCEPTION 'ADMIN_COMPLETION_ROUTE_STATES_SOURCE_DRIFT'; END IF;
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
   WHERE lower(coalesce(original.status,'')) NOT IN('cancelled','canceled'))
 SELECT coalesce(jsonb_agg(jsonb_build_object('piece_id',p.id,'root_piece_id',coalesce(a.root_piece_id,p.id),
   'before_state',to_jsonb(p),
   'route_prefix',private.admin_batch_effective_route(p),
   'match_context',jsonb_build_object('source_kind','admin_confirmation','unit_identity_proven',true,
    'admin_metric_eligible',a.leaf_piece_id IS NOT NULL AND lower(coalesce(p.status,'')) NOT IN('cancelled','canceled'),
    'admin_fallback_route',cardinality(coalesce(p.route_steps,'{}'::text[]))=0,
    'admin_state',state.snapshot,
    'replacement_completion',jsonb_build_object('piece_ids',jsonb_build_array(p.id),'orders',state.snapshot->'replacement_orders')))
   ORDER BY p.id),'[]'::jsonb) INTO rows
 FROM public.production_pieces p LEFT JOIN accounting a ON a.leaf_piece_id=p.id
 -- A bounded lateral snapshot is evaluated once per physical row. Avoid
 -- materializing and re-serializing the entire wide population before removing
 -- virtual columns; the final declaration and its stable ordering are identical.
 CROSS JOIN LATERAL(SELECT private.admin_batch_piece_state(p.id) snapshot OFFSET 0) state
 WHERE p.pcp_import_batch_id=p_batch;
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
 ), route_states AS MATERIALIZED (
  -- Normalize each distinct route/completion state once. Keep raw arrays and
  -- multiplicity, including aliases and duplicate stages, exactly as declared.
  SELECT private.admin_batch_effective_route(p) required_steps,p.completed_steps,sum(m.copies) copies
  FROM public.production_pieces p JOIN multiplicity m ON m.piece_id=p.id
  WHERE p.pcp_import_batch_id=p_batch GROUP BY 1,2
 )
 SELECT jsonb_build_object('total_pieces',jsonb_array_length(rows),
  'total_roots',jsonb_array_length(jsonb_path_query_array(rows,
    '$[*] ? (@.match_context.admin_metric_eligible == true).piece_id')),
  'pending_steps',(SELECT coalesce(sum(state.copies*(SELECT count(*) FROM unnest(state.required_steps) step
    WHERE NOT EXISTS(SELECT 1 FROM unnest(state.completed_steps) done
      WHERE public.normalize_route_step_code(done)=public.normalize_route_step_code(step)))),0) FROM route_states state),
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
END $function$;$definition$;
 IF (SELECT to_jsonb(p)-ARRAY['oid','prosrc'] FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM prior THEN
  RAISE EXCEPTION 'ADMIN_COMPLETION_ROUTE_STATES_METADATA_DRIFT'; END IF;
END $upgrade$;
NOTIFY pgrst,'reload schema';
COMMIT;
