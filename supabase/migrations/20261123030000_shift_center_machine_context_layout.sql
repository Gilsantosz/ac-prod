BEGIN;
SET LOCAL lock_timeout = '5s';

-- A organização da Central não sobrescreve a organização do Painel.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS shift_center_layout jsonb;
COMMENT ON COLUMN public.profiles.shift_center_layout IS 'Organização pessoal dos cards da Central do Turno; independente de dashboard_layout.';

-- A ordenação deve encontrar a primeira leitura aceita sem avaliar todo o dia.
CREATE INDEX IF NOT EXISTS idx_collection_events_machine_day_latest
  ON public.production_collection_events(machine_id,date,coalesce(occurred_at,created_at_client,created_at) DESC,id DESC)
  WHERE machine_id IS NOT NULL
    AND (result_status IN ('approved','duplicated') OR (result_status IS NULL AND status='synced'));
DO $guard$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_policy p ON p.polrelid=c.oid
    WHERE c.oid='public.production_collection_events'::regclass AND c.relrowsecurity
      AND p.polname='workspace_selected_read' AND NOT p.polpermissive AND p.polcmd='r') THEN
    RAISE EXCEPTION 'SHIFT_MACHINE_REQUIRED_RLS_MISSING';
  END IF;
END $guard$;

-- Uma leitura por máquina: o volume de outra máquina não pode apagar seu último
-- evento por causa de um limite global. Os vínculos canônicos são lidos sob as
-- mesmas permissões e o mesmo setor do evento, inclusive quando os textos não
-- foram desnormalizados pelo fluxo de coleta.
CREATE OR REPLACE FUNCTION public.get_shift_machine_status_v1(p_date date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_date date := coalesce(p_date, v_today);
  v_result jsonb;
BEGIN
  IF current_user <> 'authenticated' OR auth.uid() IS NULL OR auth.role() <> 'authenticated' THEN
    RAISE EXCEPTION 'SHIFT_MACHINE_ACCESS_DENIED' USING ERRCODE='42501';
  END IF;
  PERFORM private.assert_sector_global_read();
  IF v_date < v_today - 366 OR v_date > v_today + 1 THEN
    RAISE EXCEPTION 'SHIFT_MACHINE_INVALID_DATE' USING ERRCODE='22023';
  END IF;
  WITH machines AS MATERIALIZED (
    SELECT id, name, cell_name, station_name, active
    FROM sector_workspace.production_machines WHERE active IS TRUE
  ), latest AS MATERIALIZED (
    SELECT e.* FROM machines m CROSS JOIN LATERAL (
      SELECT e.machine_id,e.cell_name,e.occurred_at,e.created_at_client,e.created_at,
        e.lot_id,e.pcp_import_batch_id,e.production_order_id,e.piece_id,
        e.lot_code,e.general_lot_code,e.order_number,e.piece_code
      FROM public.production_collection_events e
      WHERE e.machine_id=m.id AND e.date=v_date
        AND (e.result_status IN ('approved','duplicated') OR (e.result_status IS NULL AND e.status='synced'))
      ORDER BY coalesce(e.occurred_at,e.created_at_client,e.created_at) DESC,e.id DESC LIMIT 1
    ) e
  ), context AS (
    SELECT e.machine_id,e.cell_name,coalesce(e.occurred_at,e.created_at_client,e.created_at) AS occurred_at,e.created_at_client,
      coalesce(nullif(btrim(e.general_lot_code),''),nullif(btrim(b.general_lot_code),''),nullif(btrim(l.general_lot_code),''),nullif(btrim(p.general_lot_code),'')) AS general_lot_code,
      coalesce(nullif(btrim(e.lot_code),''),nullif(btrim(l.lot_code),''),nullif(btrim(p.lot_code),'')) AS lot_code,
      coalesce(nullif(btrim(e.order_number),''),nullif(btrim(l.order_number),''),nullif(btrim(o.order_number),''),nullif(btrim(o.system_order_number),''),nullif(btrim(o.order_code),''),nullif(btrim(p.order_number),'')) AS order_number,
      coalesce(nullif(btrim(e.piece_code),''),nullif(btrim(p.traceability_code),''),nullif(btrim(p.piece_code),'')) AS piece_code
    FROM latest e
    LEFT JOIN LATERAL (SELECT * FROM sector_workspace.production_pieces p WHERE p.id=e.piece_id LIMIT 1) p ON true
    LEFT JOIN LATERAL (SELECT * FROM sector_workspace.production_lots l WHERE l.id=coalesce(e.lot_id,p.lot_id) LIMIT 1) l ON true
    LEFT JOIN LATERAL (SELECT * FROM sector_workspace.promob_import_batches b WHERE b.id=coalesce(e.pcp_import_batch_id,l.pcp_import_batch_id,p.pcp_import_batch_id) LIMIT 1) b ON true
    LEFT JOIN LATERAL (SELECT * FROM sector_workspace.production_orders o WHERE o.id=coalesce(e.production_order_id,l.production_order_id,p.production_order_id) LIMIT 1) o ON true
  )
  SELECT jsonb_build_object('version',1,'date',v_date,
    'machines',coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM machines m),'[]'::jsonb),
    'events',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.machine_id) FROM context c),'[]'::jsonb),
    'downtimes',coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM (
      SELECT o.id,o.machine_id,o.cell,o.reason,o.started_at,o.created_at,o.status,o.occurrence_type
      FROM sector_workspace.occurrences o JOIN machines m ON m.id=o.machine_id
      WHERE o.occurrence_type='downtime' AND o.status='open') d),'[]'::jsonb)) INTO v_result;
  RETURN v_result;
END
$function$;
REVOKE ALL ON FUNCTION public.get_shift_machine_status_v1(date) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.get_shift_machine_status_v1(date) TO authenticated;
COMMIT;
