BEGIN;

-- Kanban readers see loads for the same lot rows their selected sector and
-- cell access already expose. Consultation keeps its independent policy.
CREATE POLICY pcp_loads_traceability_read ON public.pcp_order_load_assignments
FOR SELECT TO authenticated
USING (
  (SELECT auth.uid()) IS NOT NULL
  AND (SELECT public.has_permission('view_traceability'))
  AND EXISTS (
    SELECT 1 FROM sector_workspace.production_lots AS lot
    WHERE lot.pcp_import_batch_id = pcp_order_load_assignments.batch_id
      AND lot.order_number = pcp_order_load_assignments.order_number
  )
);

-- Called only after an existing replacement RPC authorizes the order or
-- validates the workstation session and builds its cell-specific queue.
CREATE FUNCTION private.replacement_piece_pcp_load_v1(p_piece uuid, p_sector uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT assignment.load_code
  FROM public.production_pieces AS piece
  LEFT JOIN public.production_lots AS lot ON lot.id = piece.lot_id
  JOIN public.promob_import_batches AS batch ON batch.id = coalesce(lot.pcp_import_batch_id, piece.pcp_import_batch_id)
  JOIN public.pcp_order_load_assignments AS assignment ON assignment.batch_id = batch.id
    AND assignment.order_number = coalesce(nullif(lot.order_number, ''), nullif(piece.order_number, ''))
  WHERE piece.id = p_piece
    AND p_sector IS NOT NULL
    AND private.ws_matches_in_sector(p_sector, 'production_pieces', to_jsonb(piece))
    AND private.ws_matches_in_sector(p_sector, 'promob_import_batches', to_jsonb(batch))
$$;

CREATE FUNCTION private.replacement_station_queue_loads_v1(p_queue jsonb, p_sector uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT p_queue || coalesce(jsonb_object_agg(group_name, items), '{}'::jsonb)
  FROM (
    SELECT group_name, coalesce((
      SELECT jsonb_agg(entry || jsonb_strip_nulls(jsonb_build_object(
        'pcp_order_load_code', private.replacement_piece_pcp_load_v1((entry #>> '{original_piece,id}')::uuid, p_sector)
      )) ORDER BY position)
      FROM jsonb_array_elements(p_queue->group_name) WITH ORDINALITY AS entries(entry, position)
    ), '[]'::jsonb) AS items
    FROM unnest(ARRAY['available', 'on_way', 'completed', 'awaiting_release']) AS groups(group_name)
  ) AS enriched
$$;

REVOKE ALL ON FUNCTION private.replacement_piece_pcp_load_v1(uuid,uuid),
  private.replacement_station_queue_loads_v1(jsonb,uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $patch$
DECLARE
  queue_signature regprocedure := 'public.get_replacement_station_queue_v4(text,text,integer,integer,text,text)'::regprocedure;
  context_signature regprocedure := 'public.get_replacement_order_context(uuid)'::regprocedure;
  source text;
  changed text;
  queue_return text := 'RETURN v_result || jsonb_build_object(';
  queue_end text := E'\n    )\n  );\nEND';
  context_return text := 'return public.get_replacement_order_context_impl(p_order_id);';
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.oid IN (queue_signature, context_signature)
      AND (NOT p.prosecdef OR p.proacl::text IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}')
  ) THEN
    RAISE EXCEPTION 'PCP_LOAD_REPLACEMENT_AUTHORIZATION_DRIFT';
  END IF;

  source := pg_get_functiondef(queue_signature);
  changed := replace(replace(source, queue_return,
    'RETURN private.replacement_station_queue_loads_v1(v_result || jsonb_build_object('),
    queue_end, E'\n    )\n  ), private.ws_requested_sector());\nEND');
  IF position(queue_return IN source) = 0 OR position(queue_end IN source) = 0
    OR position('private.validate_replacement_operator_session_v2' IN source) = 0
    OR position('public.get_replacement_station_queue_v2' IN source) = 0 THEN
    RAISE EXCEPTION 'PCP_LOAD_STATION_CONTRACT_DRIFT';
  END IF;
  EXECUTE changed;

  source := pg_get_functiondef(context_signature);
  IF position(context_return IN source) = 0
    OR position('v_origin_cell text;' IN source) = 0
    OR position('REPLACEMENT_VIEW_PERMISSION_REQUIRED' IN source) = 0
    OR position('REPLACEMENT_OUTSIDE_CELL_SCOPE' IN source) = 0 THEN
    RAISE EXCEPTION 'PCP_LOAD_REPLACEMENT_CONTEXT_DRIFT';
  END IF;
  source := replace(source, 'v_origin_cell text;', 'v_origin_cell text; v_context jsonb;');
  EXECUTE replace(source, context_return, E'v_context := public.get_replacement_order_context_impl(p_order_id);\n  return v_context || jsonb_strip_nulls(jsonb_build_object(''pcp_order_load_code'', private.replacement_piece_pcp_load_v1((v_context #>> ''{original_piece,id}'')::uuid, private.ws_requested_sector())));');
END
$patch$;

COMMIT;
