CREATE OR REPLACE FUNCTION public.get_collection_history_count_impl(p_cell_id uuid DEFAULT NULL::uuid, p_workstation_id uuid DEFAULT NULL::uuid, p_operator_id uuid DEFAULT NULL::uuid, p_shift text DEFAULT NULL::text, p_status text DEFAULT NULL::text, p_lot_id uuid DEFAULT NULL::uuid, p_date_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_date_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_cell_name text DEFAULT NULL::text)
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
$function$
