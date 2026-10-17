-- Refine the already-published quick catalogue without changing historical
-- search, production records, table privileges or sector/cell RLS policies.
BEGIN;
CREATE OR REPLACE FUNCTION public.list_order_consultation_lots_v1(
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
    -- Match the existing PCP_SOURCE_NOT_FINALIZED contract. A finalized import
    -- may still have open production; import completion is not lot completion.
    WHERE lower(btrim(batch.status)) IN ('imported', 'completed', 'processed')
      AND nullif(btrim(batch.general_lot_code), '') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.production_lots child
        WHERE child.pcp_import_batch_id = batch.id
          -- Explicit lifecycle status takes precedence over stale historical
          -- progress aliases so reopened/rework lots remain visible.
          AND lower(coalesce(nullif(btrim(child.status), ''), nullif(btrim(child.current_status), ''), ''))
            NOT IN ('completed', 'closed', 'shipped', 'cancelled', 'canceled')
      )
    -- No legacy/orphan production_lots fallback: quick cards represent only
    -- a visible, finalized PCP import. Manual history search remains unchanged.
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
  'Bounded header-only catalogue of finalized PCP imports with a lot code and visible open production children. Consultation permission and active workspace required; existing sector/cell RLS applies. Batch UUID is the identity; standalone legacy order lots are excluded.';
COMMIT;
