-- Textos exatos de produção (pg_get_functiondef em 11/12/2026) das funções
-- auxiliares usadas por replacement_single_piece_accounting.test.mjs.

-- public.enforce_piece_route_state() md5 9dce01638590c228f847d84fabf18782
CREATE OR REPLACE FUNCTION public.enforce_piece_route_state()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_completed text[] := '{}'::text[]; v_next_step text;
  v_route_size integer := cardinality(COALESCE(NEW.route_steps,'{}'::text[])); v_special_status boolean;
BEGIN
  IF v_route_size=0 THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND NEW.completed_steps IS NOT DISTINCT FROM OLD.completed_steps
     AND COALESCE(NEW.current_stage,'') NOT IN ('Concluída','completed')
     AND COALESCE(NEW.status,'') <> 'completed' THEN RETURN NEW; END IF;
  SELECT COALESCE(array_agg(route_step ORDER BY ord),'{}'::text[]) INTO v_completed
  FROM unnest(NEW.route_steps) WITH ORDINALITY route(route_step,ord)
  WHERE EXISTS (SELECT 1 FROM sector_workspace.production_stage_readings reading
    WHERE reading.piece_id=NEW.id AND reading.status='approved'
      AND public.normalize_route_step_code(reading.step_name)=route_step) OR EXISTS (SELECT 1 FROM private.external_packaging_evidence e WHERE e.piece_id=NEW.id AND e.step_code=public.normalize_route_step_code(route_step));
  IF COALESCE(NEW.is_replacement,false)=false AND NEW.status='replaced' AND NEW.replacement_status='replaced' THEN v_completed:=NEW.route_steps; END IF;
  NEW.completed_steps:=v_completed;
  SELECT route_step INTO v_next_step FROM unnest(NEW.route_steps) WITH ORDINALITY route(route_step,ord)
  WHERE NOT (route_step=ANY(v_completed)) ORDER BY ord LIMIT 1;
  v_special_status:=COALESCE(NEW.status,'') IN ('rejected','blocked','replaced','replacement_requested','replacement_in_production','rework_pending','rework_in_progress','cancelled');
  IF v_next_step IS NULL THEN NEW.current_stage:='Concluída'; IF NOT v_special_status THEN NEW.status:='completed'; END IF;
  ELSE NEW.current_stage:=v_next_step; IF NOT v_special_status AND NEW.status<>'planned' THEN NEW.status:='in_progress'; END IF; END IF;
  RETURN NEW;
END; $function$;

-- private.admin_batch_closed_lifecycle_guard() md5 74b0e7b22322324da1a385c685ae56b8
CREATE OR REPLACE FUNCTION private.admin_batch_closed_lifecycle_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE row_body jsonb; batch_id uuid; batches uuid[]; closed_at timestamptz;
BEGIN
 -- Database-owner maintenance may adjust only retention metadata, never production state.
 IF TG_OP='UPDATE' AND TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='production_lots'
 AND session_user IN('postgres','supabase_admin')
 AND coalesce(current_setting('role',true),'none') IN('none','postgres','supabase_admin')
 AND (to_jsonb(NEW)-ARRAY['updated_at','retention_until']) IS NOT DISTINCT FROM
     (to_jsonb(OLD)-ARRAY['updated_at','retention_until']) THEN RETURN NEW; END IF;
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
END $function$;

-- public.sync_pcp_batch_progress_from_piece() md5 91fa357f7ae66fa509b2da4e4525cb4f
CREATE OR REPLACE FUNCTION public.sync_pcp_batch_progress_from_piece()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF EXISTS(SELECT 1 FROM private.external_packaging_context c WHERE c.txid=txid_current() AND c.actor_id=private.file_job_actor_v1() AND c.batch_id=NEW.pcp_import_batch_id) THEN RETURN NEW; END IF;
  IF current_setting('acprod.collection_v3_decision', true) = 'on'
     AND (coalesce(auth.role(), '') = 'service_role' OR private.collection_immediate_context_active_v3()) THEN
    -- The decision writes its durable projection outbox in the same transaction.
    -- No shared import-batch row is updated while the piece locks are held.
    RETURN NEW;
  END IF;
  -- Preserve production's existing import guard: the import RPC performs
  -- one authoritative batch refresh after attaching its new pieces.
  IF OLD.pcp_import_batch_id IS NULL AND NEW.pcp_import_batch_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  -- Only the authorized deletion transaction can defer its own batch refresh.
  -- This context grants no collection, routing or external-evidence authority.
  -- Existing CSV, collector and import early returns stay on their hot paths.
  IF EXISTS(SELECT 1 FROM private.pcp_batch_deletion_progress_context_v1 c
    WHERE c.txid=txid_current() AND c.actor_id=private.file_job_actor_v1()
      AND c.batch_id=NEW.pcp_import_batch_id AND c.sector_id=private.ws_requested_sector()) THEN RETURN NEW; END IF;
  IF OLD.pcp_import_batch_id IS DISTINCT FROM NEW.pcp_import_batch_id
     AND OLD.pcp_import_batch_id IS NOT NULL THEN
    PERFORM public.refresh_pcp_batch_progress(OLD.pcp_import_batch_id);
  END IF;
  IF NEW.pcp_import_batch_id IS NOT NULL THEN
    PERFORM public.refresh_pcp_batch_progress(NEW.pcp_import_batch_id);
  END IF;
  RETURN NEW;
END;
$function$;

-- public.normalize_route_step_code(text) md5 6b3cb563fbcf3e20a5cf9767d514c546
CREATE OR REPLACE FUNCTION public.normalize_route_step_code(p_value text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE v_value text := lower(btrim(COALESCE(p_value, ''))); v_code text;
BEGIN
  IF v_value = '' THEN RETURN NULL; END IF;
  SELECT step.code INTO v_code FROM public.routing_steps step
  WHERE step.active IS DISTINCT FROM false AND (lower(btrim(step.code)) = v_value OR lower(btrim(step.name)) = v_value)
  ORDER BY step.sequence NULLS LAST, step.created_at LIMIT 1;
  RETURN COALESCE(v_code, CASE
      WHEN v_value IN ('borda', 'bordo') THEN 'edge'
      WHEN v_value IN ('usinagem', 'usinagem cnc') THEN 'cnc'
      WHEN v_value IN ('furacao', 'furação') THEN 'drill'
      WHEN v_value = 'corte' THEN 'cut'
      WHEN v_value = 'marcenaria' THEN 'joinery'
      WHEN v_value IN ('separacao', 'separação') THEN 'separation'
      WHEN v_value = 'embalagem' THEN 'packaging'
      ELSE v_value END);
END; $function$;

-- private.external_packaging_replacement_snapshot(uuid,uuid) md5 f1dd466899ae1d78e653890962331848
CREATE OR REPLACE FUNCTION private.external_packaging_replacement_snapshot(p_root uuid, p_leaf uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
declare ids uuid[]:=array[p_leaf]; cursor_id uuid:=p_leaf; parent_id uuid; orders jsonb;
begin
 -- Follow actual replacement links backwards; do not infer links from a barcode.
 while cursor_id is distinct from p_root loop
  if cardinality(ids)>16 then raise exception 'Cadeia de reposição excede o limite de conciliação.';end if;
  select r.original_piece_id into parent_id from public.replacement_orders r
   where r.replacement_piece_id=cursor_id and r.status not in('cancelled','Cancelada')
   order by coalesce(r.updated_at,r.created_at) desc,r.id desc limit 1;
  if parent_id is null or parent_id=any(ids) then raise exception 'O vínculo da reposição mudou; recalcule a prévia.' using errcode='40001';end if;
  ids:=array_append(ids,parent_id);cursor_id:=parent_id;
 end loop;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'status',r.status,
  'original_piece_id',r.original_piece_id,'replacement_piece_id',r.replacement_piece_id) order by r.id),'[]'::jsonb)
 into orders from public.replacement_orders r
 where r.original_piece_id=any(ids) and (r.replacement_piece_id is null or r.replacement_piece_id=any(ids))
  and r.status not in('completed','cancelled','Finalizada','Cancelada');
 return jsonb_build_object('piece_ids',ids,'orders',orders);
end $function$;

-- public.production_piece_accounting_for_scope(uuid,uuid) md5 aae03c53c8b72dc7139e90ac7b17530a
CREATE OR REPLACE FUNCTION public.production_piece_accounting_for_scope(p_batch_id uuid, p_lot_id uuid)
 RETURNS TABLE(root_piece_id uuid, leaf_piece_id uuid, effective_piece_id uuid, open_replacement_id uuid, open_replacement_status text, replacement_pending boolean, replacement_depth integer)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$DECLARE
  v_scope_sql text := $bound_scope$ WITH RECURSIVE roots AS MATERIALIZED (
  SELECT piece.id FROM sector_workspace.production_pieces piece
  WHERE COALESCE(piece.is_replacement,false) IS FALSE
    AND ($1 IS NULL OR piece.pcp_import_batch_id=$1)
    AND ($2 IS NULL OR piece.lot_id=$2)
), roots_with_orders AS MATERIALIZED (
  -- Only exceptional roots need chain traversal. The EXISTS observes the
  -- same invoker/RLS snapshot as every subsequent replacement lookup.
  SELECT root.id FROM roots root WHERE EXISTS (
    SELECT 1 FROM sector_workspace.replacement_orders replacement
    WHERE replacement.original_piece_id=root.id
  )
), replacement_chain AS (
         SELECT piece.id AS root_piece_id,
            piece.id AS leaf_piece_id,
            NULL::text AS incoming_order_status,
            ARRAY[piece.id] AS visited_piece_ids,
            0 AS replacement_depth
           FROM roots_with_orders piece
        UNION ALL
         SELECT chain.root_piece_id,
            next_order.replacement_piece_id,
            next_order.status,
            chain.visited_piece_ids || next_order.replacement_piece_id,
            chain.replacement_depth + 1
           FROM replacement_chain chain
             JOIN LATERAL ( SELECT replacement.replacement_piece_id,
                    replacement.status
                   FROM sector_workspace.replacement_orders replacement
                  WHERE replacement.original_piece_id = chain.leaf_piece_id AND replacement.status <> 'cancelled'::text AND replacement.replacement_piece_id IS NOT NULL
                  ORDER BY (COALESCE(replacement.updated_at, replacement.created_at)) DESC, replacement.id DESC
                 LIMIT 1) next_order ON true
          WHERE chain.replacement_depth < 16 AND NOT (next_order.replacement_piece_id = ANY (chain.visited_piece_ids))
        ), latest_leaf AS (
         SELECT DISTINCT ON (chain.root_piece_id) chain.root_piece_id,
            chain.leaf_piece_id,
            chain.incoming_order_status,
            chain.replacement_depth
           FROM replacement_chain chain
          ORDER BY chain.root_piece_id, chain.replacement_depth DESC
        ), resolved AS (
         SELECT leaf.root_piece_id,
            leaf.leaf_piece_id,
            leaf.incoming_order_status,
            leaf.replacement_depth,
            pending_order.id AS pending_order_id,
            pending_order.status AS pending_order_status
           FROM latest_leaf leaf
             LEFT JOIN LATERAL ( SELECT replacement.id,
                    replacement.status
                   FROM sector_workspace.replacement_orders replacement
                  WHERE replacement.original_piece_id = leaf.leaf_piece_id AND (replacement.status = ANY (ARRAY['requested'::text, 'under_review'::text, 'approved'::text, 'released'::text, 'in_production'::text])) AND replacement.replacement_piece_id IS NULL
                  ORDER BY replacement.created_at DESC, replacement.id DESC
                 LIMIT 1) pending_order ON true
        )
 SELECT root_piece_id,
    leaf_piece_id,
        CASE
            WHEN pending_order_id IS NULL THEN leaf_piece_id
            ELSE NULL::uuid
        END AS effective_piece_id,
    pending_order_id AS open_replacement_id,
    COALESCE(pending_order_status, incoming_order_status) AS open_replacement_status,
    pending_order_id IS NOT NULL OR COALESCE(incoming_order_status, 'completed'::text) <> 'completed'::text AS replacement_pending,
    replacement_depth
   FROM resolved
UNION ALL
SELECT root.id,root.id,root.id,NULL::uuid,NULL::text,false,0
FROM roots root WHERE NOT EXISTS (
  SELECT 1 FROM roots_with_orders exceptional WHERE exceptional.id=root.id
);$bound_scope$;
BEGIN
  -- Preserve the original global plan. Scoped imports/lots require a bounded
  -- EXISTS so unrelated replacement orders do not repeat workspace checks.
  -- The same invoker views, predicates and bound parameters remain in use.
  IF p_batch_id IS NOT NULL OR p_lot_id IS NOT NULL THEN
    v_scope_sql := pg_catalog.replace(v_scope_sql,
      $point_before$    SELECT 1 FROM sector_workspace.replacement_orders replacement
    WHERE replacement.original_piece_id=root.id
$point_before$,
      $point_after$    SELECT 1 FROM sector_workspace.replacement_orders replacement
    WHERE replacement.original_piece_id=root.id
    OFFSET 0
$point_after$);
  END IF;
  RETURN QUERY EXECUTE v_scope_sql USING p_batch_id, p_lot_id;
END;
$function$;

-- private.consultation_fold_v2(text) md5 59c32b1fad0648b565066f7324c9a274
CREATE OR REPLACE FUNCTION private.consultation_fold_v2(value text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT regexp_replace(normalize(lower(coalesce(value,'')),NFD),'[̀-ͯ]','','g')
$function$;

-- private.consultation_route_state_v1(text[],text[],boolean,text) md5 e4a8b9e815f79dd8881e64c737a04802
CREATE OR REPLACE FUNCTION private.consultation_route_state_v1(p_route text[], p_completed text[], p_blocked boolean, p_mode text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  canonical constant text[] := ARRAY[
    'cut','edge','drill','cnc','canal','maranello','portajoias','sorrento',
    'usi_especial','rasgo_freggio','joinery','separation','packaging','shipping'
  ];
  productive text[];
BEGIN
  IF p_blocked THEN RETURN 'blocked'; END IF;
  p_route := coalesce(p_route, '{}'::text[]);
  p_completed := coalesce(p_completed, '{}'::text[]);
  IF NOT (p_route <@ canonical) THEN
    p_route := ARRAY(SELECT private.consultation_step_v2(step) FROM unnest(p_route) AS source(step));
  END IF;
  productive := array_remove(array_remove(array_remove(array_remove(array_remove(
    p_route, 'separation'), 'packaging'), 'shipping'), ''), NULL);
  IF cardinality(productive) = 0 THEN RETURN 'unknown'; END IF;
  IF p_mode = 'extended' THEN productive := productive || ARRAY['separation','packaging']; END IF;
  IF productive <@ p_completed THEN RETURN 'completed'; END IF;
  IF NOT (p_completed <@ canonical) THEN
    p_completed := ARRAY(SELECT private.consultation_step_v2(step) FROM unnest(p_completed) AS source(step));
  END IF;
  RETURN CASE WHEN productive <@ p_completed THEN 'completed' ELSE 'pending' END;
END;
$function$;
