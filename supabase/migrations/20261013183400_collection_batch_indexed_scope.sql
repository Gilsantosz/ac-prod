CREATE TABLE IF NOT EXISTS private.collection_batch_lookup_rollback_v1(signature text PRIMARY KEY,original_definition text NOT NULL,optimized_definition text NOT NULL,metadata jsonb NOT NULL);
ALTER TABLE private.collection_batch_lookup_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.collection_batch_lookup_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;
DO $upgrade$ DECLARE identity regprocedure:='private.collection_batch_stage_metrics(uuid)'::regprocedure;body text:=pg_get_functiondef(identity);saved record;metadata jsonb; BEGIN
 SELECT * INTO saved FROM private.collection_batch_lookup_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN RETURN;END IF;
 IF FOUND OR md5(body)<>'5e826afc27a40702dd707ce1b3a85f51' THEN RAISE EXCEPTION 'COLLECTION_BATCH_LOOKUP_BASELINE_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
 INSERT INTO private.collection_batch_lookup_rollback_v1 VALUES(identity::text,body,$revised$CREATE OR REPLACE FUNCTION private.collection_batch_stage_metrics(p_batch_id uuid)
 RETURNS TABLE(step_code text, expected_count bigint, approved_count bigint, pending_count bigint, rejected_count bigint, rework_count bigint, replacement_count bigint)
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
WITH progress AS MATERIALIZED (
  SELECT public.get_lot_route_stage_progress(p_batch_id) AS value
), stages AS MATERIALIZED (
  SELECT public.normalize_route_step_code(stage.value->>'stage_code') AS code,stage.value
  FROM progress CROSS JOIN LATERAL jsonb_array_elements(progress.value->'batch_stages') stage(value)
), scoped AS MATERIALIZED (
  SELECT piece.id,coalesce(piece.original_piece_id,piece.id) logical_piece_id,
    piece.status,piece.rework_status,piece.replacement_status,
    coalesce(piece.is_replacement,false) is_replacement,
    piece.route_steps,piece.requires_cut,piece.requires_edge,piece.requires_cnc,
    piece.requires_joinery,piece.requires_separation,piece.requires_packaging
  FROM sector_workspace.production_pieces piece JOIN sector_workspace.production_lots lot ON lot.id=piece.lot_id
  WHERE coalesce(piece.is_active,true) IS TRUE AND piece.status NOT IN ('cancelled','shipped')
    AND piece.pcp_import_batch_id=p_batch_id
  UNION ALL
  SELECT piece.id,coalesce(piece.original_piece_id,piece.id) logical_piece_id,
    piece.status,piece.rework_status,piece.replacement_status,
    coalesce(piece.is_replacement,false) is_replacement,
    piece.route_steps,piece.requires_cut,piece.requires_edge,piece.requires_cnc,
    piece.requires_joinery,piece.requires_separation,piece.requires_packaging
  FROM sector_workspace.production_pieces piece JOIN sector_workspace.production_lots lot ON lot.id=piece.lot_id
  WHERE coalesce(piece.is_active,true) IS TRUE AND piece.status NOT IN ('cancelled','shipped')
    AND piece.pcp_import_batch_id IS NULL AND lot.pcp_import_batch_id=p_batch_id
), exception_slots AS MATERIALIZED (
  -- A slot with no rejected/rework/replacement member contributes zero to
  -- these three counters. Keep ALL members of any exceptional slot so a
  -- completed replacement still cancels its original pending/rejected state.
  SELECT DISTINCT logical_piece_id FROM scoped WHERE status IN (
    'rejected','rework','rework_pending','rework_in_progress','replacement_requested','replacement_in_production')
    OR rework_status IN ('pending','in_progress')
    OR replacement_status IN ('requested','in_production')
), exception_members AS MATERIALIZED (
  SELECT * FROM scoped WHERE logical_piece_id IN (SELECT logical_piece_id FROM exception_slots)
), routes AS MATERIALIZED (
  SELECT DISTINCT route_steps,requires_cut,requires_edge,requires_cnc,requires_joinery,
    requires_separation,requires_packaging FROM exception_members
), required AS MATERIALIZED (
  SELECT stages.code,routes.* FROM stages CROSS JOIN routes
  WHERE stages.code IS NOT NULL AND public.piece_requires_routing_step(stages.code,
    routes.route_steps,routes.requires_cut,routes.requires_edge,routes.requires_cnc,
    routes.requires_joinery,routes.requires_separation,routes.requires_packaging)
), slots AS (
  SELECT required.code,member.logical_piece_id,
    bool_or(member.status='rejected') AND NOT bool_or(member.replacement_status='replaced'
      OR (member.is_replacement AND member.status IN ('completed','packed','inspected','ready_for_shipping','shipped'))) rejected_open,
    bool_or(member.rework_status IN ('pending','in_progress')
      OR member.status IN ('rework','rework_pending','rework_in_progress')) rework_open,
    bool_or(member.replacement_status IN ('requested','in_production')
      OR member.status IN ('replacement_requested','replacement_in_production'))
      AND NOT bool_or(member.replacement_status='replaced'
        OR (member.is_replacement AND member.status IN ('completed','packed','inspected','ready_for_shipping','shipped'))) replacement_open
  FROM exception_members member JOIN required ON
    ROW(member.route_steps,member.requires_cut,member.requires_edge,member.requires_cnc,
      member.requires_joinery,member.requires_separation,member.requires_packaging)
    IS NOT DISTINCT FROM
    ROW(required.route_steps,required.requires_cut,required.requires_edge,required.requires_cnc,
      required.requires_joinery,required.requires_separation,required.requires_packaging)
  GROUP BY required.code,member.logical_piece_id
), counts AS (
  SELECT code,count(*) FILTER(WHERE rejected_open)::bigint rejected,
    count(*) FILTER(WHERE rework_open)::bigint rework,
    count(*) FILTER(WHERE replacement_open)::bigint replacement FROM slots GROUP BY code
)
SELECT stages.code,coalesce((value->>'required_pieces')::bigint,0),
  coalesce((value->>'effective_completed_pieces')::bigint,0),
  coalesce((value->>'remaining_pieces')::bigint,
    greatest(coalesce((value->>'required_pieces')::bigint,0)-coalesce((value->>'effective_completed_pieces')::bigint,0),0)),
  coalesce(counts.rejected,0),coalesce(counts.rework,0),coalesce(counts.replacement,0)
FROM stages LEFT JOIN counts ON counts.code=stages.code WHERE stages.code IS NOT NULL;
$function$
$revised$,metadata);
 EXECUTE $revised$CREATE OR REPLACE FUNCTION private.collection_batch_stage_metrics(p_batch_id uuid)
 RETURNS TABLE(step_code text, expected_count bigint, approved_count bigint, pending_count bigint, rejected_count bigint, rework_count bigint, replacement_count bigint)
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
WITH progress AS MATERIALIZED (
  SELECT public.get_lot_route_stage_progress(p_batch_id) AS value
), stages AS MATERIALIZED (
  SELECT public.normalize_route_step_code(stage.value->>'stage_code') AS code,stage.value
  FROM progress CROSS JOIN LATERAL jsonb_array_elements(progress.value->'batch_stages') stage(value)
), scoped AS MATERIALIZED (
  SELECT piece.id,coalesce(piece.original_piece_id,piece.id) logical_piece_id,
    piece.status,piece.rework_status,piece.replacement_status,
    coalesce(piece.is_replacement,false) is_replacement,
    piece.route_steps,piece.requires_cut,piece.requires_edge,piece.requires_cnc,
    piece.requires_joinery,piece.requires_separation,piece.requires_packaging
  FROM sector_workspace.production_pieces piece JOIN sector_workspace.production_lots lot ON lot.id=piece.lot_id
  WHERE coalesce(piece.is_active,true) IS TRUE AND piece.status NOT IN ('cancelled','shipped')
    AND piece.pcp_import_batch_id=p_batch_id
  UNION ALL
  SELECT piece.id,coalesce(piece.original_piece_id,piece.id) logical_piece_id,
    piece.status,piece.rework_status,piece.replacement_status,
    coalesce(piece.is_replacement,false) is_replacement,
    piece.route_steps,piece.requires_cut,piece.requires_edge,piece.requires_cnc,
    piece.requires_joinery,piece.requires_separation,piece.requires_packaging
  FROM sector_workspace.production_pieces piece JOIN sector_workspace.production_lots lot ON lot.id=piece.lot_id
  WHERE coalesce(piece.is_active,true) IS TRUE AND piece.status NOT IN ('cancelled','shipped')
    AND piece.pcp_import_batch_id IS NULL AND lot.pcp_import_batch_id=p_batch_id
), exception_slots AS MATERIALIZED (
  -- A slot with no rejected/rework/replacement member contributes zero to
  -- these three counters. Keep ALL members of any exceptional slot so a
  -- completed replacement still cancels its original pending/rejected state.
  SELECT DISTINCT logical_piece_id FROM scoped WHERE status IN (
    'rejected','rework','rework_pending','rework_in_progress','replacement_requested','replacement_in_production')
    OR rework_status IN ('pending','in_progress')
    OR replacement_status IN ('requested','in_production')
), exception_members AS MATERIALIZED (
  SELECT * FROM scoped WHERE logical_piece_id IN (SELECT logical_piece_id FROM exception_slots)
), routes AS MATERIALIZED (
  SELECT DISTINCT route_steps,requires_cut,requires_edge,requires_cnc,requires_joinery,
    requires_separation,requires_packaging FROM exception_members
), required AS MATERIALIZED (
  SELECT stages.code,routes.* FROM stages CROSS JOIN routes
  WHERE stages.code IS NOT NULL AND public.piece_requires_routing_step(stages.code,
    routes.route_steps,routes.requires_cut,routes.requires_edge,routes.requires_cnc,
    routes.requires_joinery,routes.requires_separation,routes.requires_packaging)
), slots AS (
  SELECT required.code,member.logical_piece_id,
    bool_or(member.status='rejected') AND NOT bool_or(member.replacement_status='replaced'
      OR (member.is_replacement AND member.status IN ('completed','packed','inspected','ready_for_shipping','shipped'))) rejected_open,
    bool_or(member.rework_status IN ('pending','in_progress')
      OR member.status IN ('rework','rework_pending','rework_in_progress')) rework_open,
    bool_or(member.replacement_status IN ('requested','in_production')
      OR member.status IN ('replacement_requested','replacement_in_production'))
      AND NOT bool_or(member.replacement_status='replaced'
        OR (member.is_replacement AND member.status IN ('completed','packed','inspected','ready_for_shipping','shipped'))) replacement_open
  FROM exception_members member JOIN required ON
    ROW(member.route_steps,member.requires_cut,member.requires_edge,member.requires_cnc,
      member.requires_joinery,member.requires_separation,member.requires_packaging)
    IS NOT DISTINCT FROM
    ROW(required.route_steps,required.requires_cut,required.requires_edge,required.requires_cnc,
      required.requires_joinery,required.requires_separation,required.requires_packaging)
  GROUP BY required.code,member.logical_piece_id
), counts AS (
  SELECT code,count(*) FILTER(WHERE rejected_open)::bigint rejected,
    count(*) FILTER(WHERE rework_open)::bigint rework,
    count(*) FILTER(WHERE replacement_open)::bigint replacement FROM slots GROUP BY code
)
SELECT stages.code,coalesce((value->>'required_pieces')::bigint,0),
  coalesce((value->>'effective_completed_pieces')::bigint,0),
  coalesce((value->>'remaining_pieces')::bigint,
    greatest(coalesce((value->>'required_pieces')::bigint,0)-coalesce((value->>'effective_completed_pieces')::bigint,0),0)),
  coalesce(counts.rejected,0),coalesce(counts.rework,0),coalesce(counts.replacement,0)
FROM stages LEFT JOIN counts ON counts.code=stages.code WHERE stages.code IS NOT NULL;
$function$
$revised$;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity)<>metadata THEN RAISE EXCEPTION 'COLLECTION_BATCH_LOOKUP_METADATA_CHANGED';END IF;
END;$upgrade$;
