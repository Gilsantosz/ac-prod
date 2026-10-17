-- Read-only quick access for Consultas. This endpoint reads headers only;
-- selecting a card continues through the existing detailed consultation.
-- No table privileges, RLS policies, lifecycle writes or tracking gates change.
BEGIN;
CREATE FUNCTION public.list_order_consultation_lots_v1(
  p_limit integer DEFAULT 13,
  p_after_created_at timestamptz DEFAULT NULL,
  p_after_id uuid DEFAULT NULL,
  p_after_kind text DEFAULT NULL
)
RETURNS TABLE(kind text, id uuid, code text, context text, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog
AS $function$
BEGIN
  IF NOT public.can_view_order_consultation()
     OR private.ws_requested_sector() IS NULL THEN
    RAISE EXCEPTION 'ORDER_CONSULTATION_ACCESS_DENIED' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 31
     OR (num_nonnulls(p_after_created_at, p_after_id, p_after_kind) NOT IN (0, 3))
     OR (p_after_kind IS NOT NULL AND p_after_kind NOT IN ('general_lot', 'lot'))
     OR (p_after_created_at IS NOT NULL AND NOT isfinite(p_after_created_at)) THEN
    RAISE EXCEPTION 'ORDER_CONSULTATION_INVALID_PAGE' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT 'general_lot'::text AS kind, batch.id, batch.general_lot_code::text AS code,
      batch.file_name::text AS context,
      coalesce(batch.created_at, '1970-01-01 00:00:00+00'::timestamptz) AS created_at
    FROM public.promob_import_batches batch
    WHERE EXISTS (
      SELECT 1 FROM public.production_lots child
      WHERE child.pcp_import_batch_id = batch.id
        -- Batch.status describes import processing, not production completion.
        -- status is the lifecycle authority: existing reopen/rework operations
        -- can leave current_status='completed'/'shipped' as a historical alias.
        -- Use current_status only when status is absent, never to hide a reopen.
        AND lower(coalesce(nullif(btrim(child.status), ''), nullif(btrim(child.current_status), ''), ''))
          NOT IN ('completed', 'closed', 'shipped', 'cancelled', 'canceled')
    )
    UNION ALL
    SELECT 'lot'::text AS kind, lot.id, lot.lot_code::text AS code,
      nullif(concat_ws(' · ', nullif(lot.order_number, ''), nullif(lot.customer_name, '')), '') AS context,
      coalesce(lot.created_at, '1970-01-01 00:00:00+00'::timestamptz) AS created_at
    FROM public.production_lots lot
    WHERE lower(coalesce(nullif(btrim(lot.status), ''), nullif(btrim(lot.current_status), ''), ''))
      NOT IN ('completed', 'closed', 'shipped', 'cancelled', 'canceled')
      -- A visible legacy/orphan lot remains navigable by its own UUID, without
      -- disclosing a parent that the caller cannot read.
      AND NOT EXISTS (SELECT 1 FROM public.promob_import_batches batch WHERE batch.id = lot.pcp_import_batch_id)
  )
  SELECT candidate.kind, candidate.id, candidate.code, candidate.context, candidate.created_at
  FROM candidates candidate
  WHERE p_after_created_at IS NULL OR (candidate.created_at, candidate.id, candidate.kind)
    < (p_after_created_at, p_after_id, p_after_kind)
  ORDER BY candidate.created_at DESC, candidate.id DESC, candidate.kind DESC
  LIMIT p_limit;
END;
$function$;
REVOKE ALL ON FUNCTION public.list_order_consultation_lots_v1(integer,timestamptz,uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_order_consultation_lots_v1(integer,timestamptz,uuid,text) TO authenticated;
COMMENT ON FUNCTION public.list_order_consultation_lots_v1(integer,timestamptz,uuid,text) IS
  'Bounded header-only ongoing lot catalogue. Consultation permission and active workspace required; existing sector/cell RLS applies to parent and child reads. Batch UUID is the general-lot identity.';
COMMIT;
