-- Dispatch group from the optional PCP workbook, independent of the production lot and shipment workflow.
CREATE TABLE public.pcp_order_load_assignments (
  batch_id uuid NOT NULL REFERENCES public.promob_import_batches(id) ON DELETE CASCADE,
  order_number text NOT NULL,
  load_code text NOT NULL CHECK (length(load_code) BETWEEN 1 AND 60),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (batch_id, order_number)
);
ALTER TABLE public.pcp_order_load_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pcp_order_load_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT (batch_id, order_number, load_code) ON public.pcp_order_load_assignments TO authenticated;

CREATE POLICY pcp_loads_consultation_read ON public.pcp_order_load_assignments FOR SELECT TO authenticated
USING (
  (SELECT public.can_view_order_consultation())
  AND EXISTS (
    SELECT 1 FROM sector_workspace.production_lots AS lot
    WHERE lot.pcp_import_batch_id = pcp_order_load_assignments.batch_id
      AND lot.order_number = pcp_order_load_assignments.order_number
  )
);

CREATE FUNCTION private.get_pcp_load_order_numbers_v1(p_batch_id uuid)
RETURNS TABLE (order_number text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_permission('manage_pcp') OR public.get_my_role() IN ('admin','manager'), false)
    OR private.ws_requested_sector() IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM sector_workspace.promob_import_batches AS b
      WHERE b.id = p_batch_id AND b.status IN ('processed','completed','imported')
    ) THEN
    RAISE EXCEPTION 'Lote de PCP indisponível no setor atual.' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY SELECT DISTINCT lot.order_number::text
  FROM sector_workspace.production_lots AS lot
  WHERE lot.pcp_import_batch_id = p_batch_id AND nullif(btrim(lot.order_number), '') IS NOT NULL;
END
$$;

CREATE FUNCTION private.apply_pcp_load_workbook_v1(p_batch_id uuid, p_lot text, p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_batch public.promob_import_batches;
  v_count integer;
BEGIN
  IF auth.uid() IS NULL OR NOT coalesce(public.has_permission('manage_pcp') OR public.get_my_role() IN ('admin','manager'), false)
    OR private.ws_requested_sector() IS NULL THEN
    RAISE EXCEPTION 'Sem permissão para vincular cargas no PCP.' USING ERRCODE = '42501';
  END IF;

  SELECT b.* INTO v_batch
  FROM public.promob_import_batches AS b
  JOIN sector_workspace.promob_import_batches AS scoped ON scoped.id = b.id
  WHERE b.id = p_batch_id FOR UPDATE OF b;

  IF NOT FOUND OR v_batch.status NOT IN ('processed','completed','imported') THEN
    RAISE EXCEPTION 'Lote de PCP indisponível no setor atual.' USING ERRCODE = '42501';
  END IF;
  IF p_lot IS NULL OR p_lot IS DISTINCT FROM v_batch.general_lot_code OR jsonb_typeof(p_rows) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Planilha de carga incompatível com o lote.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_rows) NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'Quantidade de pedidos inválida.' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_rows) AS item("order" text, load text)
    LEFT JOIN private.get_pcp_load_order_numbers_v1(p_batch_id) AS lot ON lot.order_number = item."order"
    WHERE lot.order_number IS NULL OR item.load IS NULL OR item.load !~ '^[[:alnum:]][[:alnum:] ._/-]{0,59}$'
  ) OR EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_rows) AS item("order" text)
    GROUP BY item."order" HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Há pedidos ou cargas inválidos para o lote selecionado.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.pcp_order_load_assignments AS existing (batch_id, order_number, load_code, updated_by)
  SELECT p_batch_id, item."order", item.load, auth.uid()
  FROM jsonb_to_recordset(p_rows) AS item("order" text, load text)
  ON CONFLICT (batch_id, order_number) DO UPDATE
    SET load_code = excluded.load_code, updated_by = excluded.updated_by, updated_at = now()
    WHERE existing.load_code IS DISTINCT FROM excluded.load_code;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count > 0 THEN
    INSERT INTO public.pcp_import_logs(import_file_id, user_id, action, message, severity, metadata_json)
    VALUES(p_batch_id, auth.uid(), 'PCP_ORDER_LOADS', 'Cargas de pedidos atualizadas.', 'info', jsonb_build_object('orders_updated', v_count));
  END IF;
  RETURN v_count;
END
$$;

REVOKE ALL ON FUNCTION private.get_pcp_load_order_numbers_v1(uuid), private.apply_pcp_load_workbook_v1(uuid,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.get_pcp_load_order_numbers_v1(uuid), private.apply_pcp_load_workbook_v1(uuid,text,jsonb) TO authenticated;

CREATE FUNCTION public.get_pcp_load_order_numbers_v1(p_batch_id uuid)
RETURNS TABLE (order_number text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$ SELECT * FROM private.get_pcp_load_order_numbers_v1(p_batch_id) $$;

CREATE FUNCTION public.apply_pcp_load_workbook_v1(p_batch_id uuid, p_lot text, p_rows jsonb)
RETURNS integer
LANGUAGE sql SECURITY INVOKER SET search_path = ''
AS $$ SELECT private.apply_pcp_load_workbook_v1(p_batch_id, p_lot, p_rows) $$;

REVOKE ALL ON FUNCTION public.get_pcp_load_order_numbers_v1(uuid), public.apply_pcp_load_workbook_v1(uuid,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_pcp_load_order_numbers_v1(uuid), public.apply_pcp_load_workbook_v1(uuid,text,jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
