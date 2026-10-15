-- Bound history joins and authorization membership by resource ID.
-- The exact current view predicates are retained, including trusted maintenance.
-- Public wrapper scope validation, filters, result status and pagination are unchanged.
CREATE TABLE IF NOT EXISTS private.collection_history_point_rollback_v1(
 signature text PRIMARY KEY,original_definition text NOT NULL,optimized_definition text NOT NULL,
 original_metadata jsonb NOT NULL,source_guards jsonb NOT NULL
);
ALTER TABLE private.collection_history_point_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.collection_history_point_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;

DO $patch_count$
DECLARE identity regprocedure:='public.get_collection_history_count_impl(uuid,uuid,uuid,text,text,uuid,timestamp with time zone,timestamp with time zone,text)'::regprocedure;
 body text:=pg_get_functiondef(identity);saved record;metadata jsonb;guard record;
 source_guards jsonb:='{"production_collection_events":"99e68cab7d6c09efc774d6b0acd097f3","production_stage_readings":"ee7c82e6b779be80a7f73f483b2cdd53","production_pieces":"fb8ce77657bef3e48a6830de13dd8361"}'::jsonb;
BEGIN
 FOR guard IN SELECT key,value FROM jsonb_each_text(source_guards) LOOP
 IF md5(pg_get_viewdef(to_regclass('sector_workspace.'||guard.key),true)) IS DISTINCT FROM guard.value
 OR NOT (SELECT reloptions @> ARRAY['security_barrier=true','security_invoker=true'] FROM pg_class WHERE oid=to_regclass('sector_workspace.'||guard.key))
 THEN RAISE EXCEPTION 'COLLECTION_HISTORY_POINT_AUTHORIZATION_SOURCE_CHANGED: %',guard.key;END IF;
 END LOOP;
 SELECT * INTO saved FROM private.collection_history_point_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN RETURN;END IF;
 IF FOUND OR md5(body)<>'a6b9710e3b79cbb4a63b589fb65d4acc' THEN RAISE EXCEPTION 'COLLECTION_HISTORY_POINT_BASELINE_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
 INSERT INTO private.collection_history_point_rollback_v1 VALUES(identity::text,body,'',metadata,source_guards);
 EXECUTE $candidate_count$CREATE OR REPLACE FUNCTION public.get_collection_history_count_impl(p_cell_id uuid DEFAULT NULL::uuid, p_workstation_id uuid DEFAULT NULL::uuid, p_operator_id uuid DEFAULT NULL::uuid, p_shift text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_lot_id uuid DEFAULT NULL::uuid, p_date_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_date_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cell_name text DEFAULT NULL::text)
 RETURNS bigint
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE result bigint;
BEGIN
EXECUTE $query$  WITH history AS (
  SELECT CASE
        -- Uma reposição é um evento próprio, nunca a reclassificação retroativa
        -- das leituras da peça original que foi substituída.
        WHEN COALESCE(NULLIF(e.result_status, ''),
          NULLIF(e.result_payload->>'status', ''),
          NULLIF(e.result_payload #>> '{result,status}', ''),
          NULLIF(sr.status, ''), e.status) = 'approved'
          AND COALESCE(NULLIF(e.result_payload->>'entry_type', ''),
          NULLIF(e.result_payload->>'source', ''),
          NULLIF(e.result_payload #>> '{result,entry_type}', '')) IN ('baixa_reposicao', 'replacement_approval')
          THEN 'approved_via_replacement'
        WHEN COALESCE(NULLIF(e.result_status, ''),
          NULLIF(e.result_payload->>'status', ''),
          NULLIF(e.result_payload #>> '{result,status}', ''),
          NULLIF(sr.status, ''), e.status) IN ('wrong_step', 'wrong_cell', 'warning') THEN 'blocked'
        ELSE COALESCE(NULLIF(e.result_status, ''),
          NULLIF(e.result_payload->>'status', ''),
          NULLIF(e.result_payload #>> '{result,status}', ''),
          NULLIF(sr.status, ''), e.status)
      END AS event_status
  FROM (
SELECT seed.* FROM public.production_collection_events seed
WHERE ($9 IS NULL OR seed.cell_name IS NULL OR lower(btrim(seed.cell_name))=lower(btrim($9)))
AND ($7 IS NULL OR COALESCE(seed.created_at_client,seed.created_at)>=$7)
AND ($8 IS NULL OR COALESCE(seed.created_at_client,seed.created_at)<=$8)
AND (CASE
            WHEN (( SELECT private.ws_requested_sector() AS ws_requested_sector)) IS NULL AND ((( SELECT auth.role() AS role)) = 'service_role'::text OR (( SELECT auth.role() AS role)) IS NULL AND (( SELECT auth.uid() AS uid)) IS NULL) THEN true
            ELSE (EXISTS ( SELECT 1
               FROM private.ws_authorized_ownership_v2 a
              WHERE a.relation_name = 'production_collection_events'::text AND a.resource_id = seed.id::text OFFSET 0)) OR (EXISTS ( SELECT 1
               FROM private.ws_authorized_unowned_v2 u
              WHERE u.relation_name = 'production_collection_events'::text AND u.resource_id = seed.id OFFSET 0))
        END)
OFFSET 0
) e
  LEFT JOIN LATERAL (SELECT scoped.* FROM public.production_stage_readings scoped WHERE scoped.id=e.reading_id AND (CASE
            WHEN (( SELECT private.ws_requested_sector() AS ws_requested_sector)) IS NULL AND ((( SELECT auth.role() AS role)) = 'service_role'::text OR (( SELECT auth.role() AS role)) IS NULL AND (( SELECT auth.uid() AS uid)) IS NULL) THEN true
            ELSE (EXISTS ( SELECT 1
               FROM private.ws_authorized_ownership_v2 a
              WHERE a.relation_name = 'production_stage_readings'::text AND a.resource_id = scoped.id::text OFFSET 0)) OR (EXISTS ( SELECT 1
               FROM private.ws_authorized_unowned_v2 u
              WHERE u.relation_name = 'production_stage_readings'::text AND u.resource_id = scoped.id OFFSET 0))
        END) OFFSET 0) sr ON true
  LEFT JOIN LATERAL (SELECT scoped.* FROM public.production_pieces scoped WHERE scoped.id=COALESCE(e.piece_id,sr.piece_id) AND (CASE
            WHEN (( SELECT private.ws_requested_sector() AS ws_requested_sector)) IS NULL AND ((( SELECT auth.role() AS role)) = 'service_role'::text OR (( SELECT auth.role() AS role)) IS NULL AND (( SELECT auth.uid() AS uid)) IS NULL) THEN true
            ELSE (EXISTS ( SELECT 1
               FROM private.ws_authorized_ownership_v2 a
              WHERE a.relation_name = 'production_pieces'::text AND a.resource_id = scoped.id::text OFFSET 0)) OR (EXISTS ( SELECT 1
               FROM private.ws_authorized_unowned_v2 u
              WHERE u.relation_name = 'production_pieces'::text AND u.resource_id = scoped.id OFFSET 0))
        END) OFFSET 0) p ON true
  WHERE ($9 IS NULL OR e.cell_name IS NULL OR lower(btrim(e.cell_name)) = lower(btrim($9)))
      AND ($9 IS NULL OR lower(trim(COALESCE(e.cell_name, sr.cell_name, ''))) = lower(trim($9)))
    AND ($1 IS NULL OR EXISTS (
      SELECT 1 FROM sector_workspace.cells c
      WHERE c.id = $1
        AND lower(trim(c.name)) = lower(trim(COALESCE(e.cell_name, sr.cell_name, '')))
    ))
    AND ($2 IS NULL OR COALESCE(e.machine_id, sr.machine_id) = $2)
    AND ($3 IS NULL OR e.operator_id = $3)
    AND ($4 IS NULL OR COALESCE(e.shift, sr.shift) = $4)
    AND ($6 IS NULL OR COALESCE(e.lot_id, sr.lot_id, p.lot_id) = $6)
    AND ($7 IS NULL OR COALESCE(e.created_at_client, e.created_at) >= $7)
    AND ($8 IS NULL OR COALESCE(e.created_at_client, e.created_at) <= $8)
  )
  SELECT count(*) FROM history h
  WHERE CASE
    WHEN $5 = 'approved' THEN h.event_status IN ('approved', 'approved_via_replacement')
    WHEN $5 IS NULL THEN true
    ELSE h.event_status = $5
  END;
$query$ INTO result USING p_cell_id,p_workstation_id,p_operator_id,p_shift,p_status,p_lot_id,p_date_from,p_date_to,p_cell_name;
RETURN result;
END;
$function$$candidate_count$;
 UPDATE private.collection_history_point_rollback_v1 SET optimized_definition=pg_get_functiondef(identity) WHERE signature=identity::text;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity)<>metadata THEN RAISE EXCEPTION 'COLLECTION_HISTORY_POINT_METADATA_CHANGED';END IF;
END;$patch_count$;

DO $patch_list$
DECLARE identity regprocedure:='public.get_collection_history_impl(uuid,uuid,uuid,text,text,uuid,integer,integer,timestamp with time zone,timestamp with time zone,text)'::regprocedure;
 body text:=pg_get_functiondef(identity);saved record;metadata jsonb;guard record;
 source_guards jsonb:='{"production_collection_events":"99e68cab7d6c09efc774d6b0acd097f3","production_stage_readings":"ee7c82e6b779be80a7f73f483b2cdd53","production_pieces":"fb8ce77657bef3e48a6830de13dd8361"}'::jsonb;
BEGIN
 FOR guard IN SELECT key,value FROM jsonb_each_text(source_guards) LOOP
 IF md5(pg_get_viewdef(to_regclass('sector_workspace.'||guard.key),true)) IS DISTINCT FROM guard.value
 OR NOT (SELECT reloptions @> ARRAY['security_barrier=true','security_invoker=true'] FROM pg_class WHERE oid=to_regclass('sector_workspace.'||guard.key))
 THEN RAISE EXCEPTION 'COLLECTION_HISTORY_POINT_AUTHORIZATION_SOURCE_CHANGED: %',guard.key;END IF;
 END LOOP;
 SELECT * INTO saved FROM private.collection_history_point_rollback_v1 WHERE signature=identity::text;
 IF FOUND AND body=saved.optimized_definition THEN RETURN;END IF;
 IF FOUND OR md5(body)<>'5d5142cd7b35299ea3f9076e194c9844' THEN RAISE EXCEPTION 'COLLECTION_HISTORY_POINT_BASELINE_CHANGED';END IF;
 SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) INTO metadata FROM pg_proc WHERE oid=identity;
 INSERT INTO private.collection_history_point_rollback_v1 VALUES(identity::text,body,'',metadata,source_guards);
 EXECUTE $candidate_list$CREATE OR REPLACE FUNCTION public.get_collection_history_impl(p_cell_id uuid DEFAULT NULL::uuid, p_workstation_id uuid DEFAULT NULL::uuid, p_operator_id uuid DEFAULT NULL::uuid, p_shift text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_lot_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_date_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_date_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cell_name text DEFAULT NULL::text)
 RETURNS TABLE(id uuid, event_id uuid, client_event_id text, created_at timestamp with time zone, server_created_at timestamp with time zone, processed_at timestamp with time zone, date date, hour text, traceability_code text, raw_value text, piece_id uuid, piece_name text, pcp_import_batch_id uuid, pcp_batch_name text, lot_id uuid, lot_code text, order_number text, client_name text, current_stage_name text, operation_name text, operator_id uuid, operator_name text, registration text, cell_name text, machine_id uuid, machine_name text, station_name text, shift text, reader_type text, event_status text, result_status text, sync_status text, message text, route_steps text[], completed_steps text[], result_payload jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
RETURN QUERY EXECUTE $query$  WITH history AS (
    SELECT
      e.id,
      e.id AS event_id,
      e.client_event_id,
      COALESCE(e.created_at_client, e.created_at) AS created_at,
      e.created_at AS server_created_at,
      e.processed_at,
      e.date,
      e.hour,
      COALESCE(NULLIF(e.piece_code, ''), p.traceability_code, p.piece_uid,
               NULLIF(e.normalized_value, ''), e.raw_value) AS traceability_code,
      e.raw_value,
      COALESCE(e.piece_id, sr.piece_id) AS piece_id,
      p.piece_name,
      COALESCE(e.pcp_import_batch_id, p.pcp_import_batch_id) AS pcp_import_batch_id,
      COALESCE(batch.general_lot_code, batch.file_name) AS pcp_batch_name,
      COALESCE(e.lot_id, sr.lot_id, p.lot_id) AS lot_id,
      COALESCE(NULLIF(e.lot_code, ''), NULLIF(sr.lot_code, ''),
               NULLIF(p.lot_code, ''), l.lot_code) AS lot_code,
      COALESCE(NULLIF(e.order_number, ''), NULLIF(sr.order_number, ''),
               NULLIF(p.order_number, ''), po.order_number, po.order_code) AS order_number,
      COALESCE(NULLIF(e.customer_name, ''), NULLIF(sr.customer_name, ''),
               NULLIF(p.customer_name, ''), po.customer_name) AS client_name,
      COALESCE(NULLIF(e.operation_name, ''),
               NULLIF(e.result_payload #>> '{route,step_name}', ''),
               NULLIF(e.result_payload #>> '{result,route,step_name}', ''),
               NULLIF(sr.step_name, ''), NULLIF(sr.operation_name, ''),
               NULLIF(e.cell_name, ''), NULLIF(sr.cell_name, '')) AS current_stage_name,
      COALESCE(NULLIF(sr.operation_name, ''), NULLIF(e.operation_name, ''), sr.step_name) AS operation_name,
      e.operator_id,
      COALESCE(e.operator_name, op.name, sr.operator) AS operator_name,
      COALESCE(e.registration, op.registration) AS registration,
      COALESCE(e.cell_name, sr.cell_name) AS cell_name,
      COALESCE(e.machine_id, sr.machine_id) AS machine_id,
      COALESCE(e.machine_name, sr.machine_name) AS machine_name,
      COALESCE(e.station_name, sr.station_name) AS station_name,
      COALESCE(e.shift, sr.shift) AS shift,
      e.reader_type,
      CASE
        -- Uma reposição é um evento próprio, nunca a reclassificação retroativa
        -- das leituras da peça original que foi substituída.
        WHEN COALESCE(NULLIF(e.result_status, ''),
          NULLIF(e.result_payload->>'status', ''),
          NULLIF(e.result_payload #>> '{result,status}', ''),
          NULLIF(sr.status, ''), e.status) = 'approved'
          AND COALESCE(NULLIF(e.result_payload->>'entry_type', ''),
          NULLIF(e.result_payload->>'source', ''),
          NULLIF(e.result_payload #>> '{result,entry_type}', '')) IN ('baixa_reposicao', 'replacement_approval')
          THEN 'approved_via_replacement'
        WHEN COALESCE(NULLIF(e.result_status, ''),
          NULLIF(e.result_payload->>'status', ''),
          NULLIF(e.result_payload #>> '{result,status}', ''),
          NULLIF(sr.status, ''), e.status) IN ('wrong_step', 'wrong_cell', 'warning') THEN 'blocked'
        ELSE COALESCE(NULLIF(e.result_status, ''),
          NULLIF(e.result_payload->>'status', ''),
          NULLIF(e.result_payload #>> '{result,status}', ''),
          NULLIF(sr.status, ''), e.status)
      END AS event_status,
      e.result_status,
      e.status AS sync_status,
      COALESCE(e.result_payload->>'message', e.error_message) AS message,
      COALESCE(p.route_steps, '{}'::text[]) AS route_steps,
      COALESCE(p.completed_steps, '{}'::text[]) AS completed_steps,
      e.result_payload
    FROM (
SELECT seed.* FROM public.production_collection_events seed
WHERE ($11 IS NULL OR seed.cell_name IS NULL OR lower(btrim(seed.cell_name))=lower(btrim($11)))
AND ($9 IS NULL OR COALESCE(seed.created_at_client,seed.created_at)>=$9)
AND ($10 IS NULL OR COALESCE(seed.created_at_client,seed.created_at)<=$10)
AND (CASE
            WHEN (( SELECT private.ws_requested_sector() AS ws_requested_sector)) IS NULL AND ((( SELECT auth.role() AS role)) = 'service_role'::text OR (( SELECT auth.role() AS role)) IS NULL AND (( SELECT auth.uid() AS uid)) IS NULL) THEN true
            ELSE (EXISTS ( SELECT 1
               FROM private.ws_authorized_ownership_v2 a
              WHERE a.relation_name = 'production_collection_events'::text AND a.resource_id = seed.id::text OFFSET 0)) OR (EXISTS ( SELECT 1
               FROM private.ws_authorized_unowned_v2 u
              WHERE u.relation_name = 'production_collection_events'::text AND u.resource_id = seed.id OFFSET 0))
        END)
OFFSET 0
) e
    LEFT JOIN LATERAL (SELECT scoped.* FROM public.production_stage_readings scoped WHERE scoped.id=e.reading_id AND (CASE
            WHEN (( SELECT private.ws_requested_sector() AS ws_requested_sector)) IS NULL AND ((( SELECT auth.role() AS role)) = 'service_role'::text OR (( SELECT auth.role() AS role)) IS NULL AND (( SELECT auth.uid() AS uid)) IS NULL) THEN true
            ELSE (EXISTS ( SELECT 1
               FROM private.ws_authorized_ownership_v2 a
              WHERE a.relation_name = 'production_stage_readings'::text AND a.resource_id = scoped.id::text OFFSET 0)) OR (EXISTS ( SELECT 1
               FROM private.ws_authorized_unowned_v2 u
              WHERE u.relation_name = 'production_stage_readings'::text AND u.resource_id = scoped.id OFFSET 0))
        END) OFFSET 0) sr ON true
    LEFT JOIN LATERAL (SELECT scoped.* FROM public.production_pieces scoped WHERE scoped.id=COALESCE(e.piece_id,sr.piece_id) AND (CASE
            WHEN (( SELECT private.ws_requested_sector() AS ws_requested_sector)) IS NULL AND ((( SELECT auth.role() AS role)) = 'service_role'::text OR (( SELECT auth.role() AS role)) IS NULL AND (( SELECT auth.uid() AS uid)) IS NULL) THEN true
            ELSE (EXISTS ( SELECT 1
               FROM private.ws_authorized_ownership_v2 a
              WHERE a.relation_name = 'production_pieces'::text AND a.resource_id = scoped.id::text OFFSET 0)) OR (EXISTS ( SELECT 1
               FROM private.ws_authorized_unowned_v2 u
              WHERE u.relation_name = 'production_pieces'::text AND u.resource_id = scoped.id OFFSET 0))
        END) OFFSET 0) p ON true
    CROSS JOIN LATERAL (SELECT COALESCE(e.pcp_import_batch_id,p.pcp_import_batch_id) AS id OFFSET 0) batch_key
    LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.promob_import_batches scoped WHERE scoped.id=batch_key.id OFFSET 0) batch ON true
    CROSS JOIN LATERAL (SELECT COALESCE(e.lot_id,sr.lot_id,p.lot_id) AS id OFFSET 0) lot_key
    LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.production_lots scoped WHERE scoped.id=lot_key.id OFFSET 0) l ON true
    CROSS JOIN LATERAL (SELECT COALESCE(e.production_order_id,p.production_order_id,l.production_order_id,l.order_id) AS id OFFSET 0) order_key
    LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.production_orders scoped WHERE scoped.id=order_key.id OFFSET 0) po ON true
    LEFT JOIN LATERAL (SELECT scoped.* FROM sector_workspace.operators scoped WHERE scoped.id=e.operator_id OFFSET 0) op ON true
    WHERE ($11 IS NULL OR e.cell_name IS NULL OR lower(btrim(e.cell_name)) = lower(btrim($11)))
      AND ($11 IS NULL OR lower(trim(COALESCE(e.cell_name, sr.cell_name, ''))) = lower(trim($11)))
      AND ($1 IS NULL OR EXISTS (
        SELECT 1 FROM sector_workspace.cells c
        WHERE c.id = $1
          AND lower(trim(c.name)) = lower(trim(COALESCE(e.cell_name, sr.cell_name, '')))
      ))
      AND ($2 IS NULL OR COALESCE(e.machine_id, sr.machine_id) = $2)
      AND ($3 IS NULL OR e.operator_id = $3)
      AND ($4 IS NULL OR COALESCE(e.shift, sr.shift) = $4)
      AND ($6 IS NULL OR COALESCE(e.lot_id, sr.lot_id, p.lot_id) = $6)
      AND ($9 IS NULL OR COALESCE(e.created_at_client, e.created_at) >= $9)
      AND ($10 IS NULL OR COALESCE(e.created_at_client, e.created_at) <= $10)
  )
  SELECT * FROM history h
  WHERE
    -- Filtro: 'approved' inclui tanto 'approved' quanto 'approved_via_replacement'
    CASE
      WHEN $5 = 'approved' THEN h.event_status IN ('approved', 'approved_via_replacement')
      WHEN $5 IS NULL THEN true
      ELSE h.event_status = $5
    END
  ORDER BY h.created_at DESC, h.server_created_at DESC
  LIMIT LEAST(GREATEST(COALESCE($7, 50), 1), 500)
  OFFSET GREATEST(COALESCE($8, 0), 0);
$query$ USING p_cell_id,p_workstation_id,p_operator_id,p_shift,p_status,p_lot_id,p_limit,p_offset,p_date_from,p_date_to,p_cell_name;
END;
$function$$candidate_list$;
 UPDATE private.collection_history_point_rollback_v1 SET optimized_definition=pg_get_functiondef(identity) WHERE signature=identity::text;
 IF (SELECT jsonb_build_object('owner',proowner,'acl',proacl,'config',proconfig,'definer',prosecdef,'volatility',provolatile) FROM pg_proc WHERE oid=identity)<>metadata THEN RAISE EXCEPTION 'COLLECTION_HISTORY_POINT_METADATA_CHANGED';END IF;
END;$patch_list$;
