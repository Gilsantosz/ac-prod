-- Central do Turno: um único resumo de leitura para supervisores e administradores.
-- Invoker; mesmo recorte de setor do acompanhamento (sector_workspace.*).
-- Só agrega dados já existentes: lotes abertos, reposições abertas (idade, por lote
-- e célula), não conformidades abertas, coletas/bloqueios por célula no dia e
-- registros de parada do dia (saúde dos dados do OEE).
CREATE OR REPLACE FUNCTION public.get_shift_center_summary_v1(p_date date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $function$
DECLARE
 v_today date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
 v_date date := coalesce(p_date, v_today);
 v_start timestamptz;
 v_end timestamptz;
 v_delay timestamptz := now() - interval '24 hours';
 v_active text[] := ARRAY['requested','under_review','approved','released','in_production','Reposição solicitada','Reposição em produção'];
 v_nc_open text[] := ARRAY['open','contained','analysis','action_plan','verification'];
BEGIN
 PERFORM private.assert_sector_global_read();
 IF v_date < v_today - 366 OR v_date > v_today + 1 THEN
  RAISE EXCEPTION 'SHIFT_CENTER_INVALID_DATE' USING ERRCODE = '22023';
 END IF;
 v_start := v_date::timestamp AT TIME ZONE 'America/Sao_Paulo';
 v_end := (v_date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo';
 RETURN jsonb_build_object(
  'version', 1, 'date', v_date, 'as_of', statement_timestamp(),
  'lots', (
   SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.created_at DESC), '[]'::jsonb) FROM (
    SELECT b.id AS batch_id, b.general_lot_code AS code, b.total_parts, b.completed_parts, b.pending_parts,
     b.progress_percent, b.total_operations, b.completed_operations, b.customers_count, b.created_at
    FROM sector_workspace.promob_import_batches b
    WHERE lower(btrim(b.status)) IN ('imported', 'completed', 'processed')
      AND nullif(btrim(b.general_lot_code), '') IS NOT NULL
      AND b.production_archived IS NOT TRUE AND b.production_closed_at IS NULL
    ORDER BY b.created_at DESC LIMIT 15) l),
  'replacements', (
   WITH open_orders AS MATERIALIZED (
    SELECT r.general_lot_code, r.lot_code, r.order_number, r.customer_name, r.origin_cell_name, r.created_at
    FROM sector_workspace.replacement_orders r WHERE r.status = ANY (v_active))
   SELECT jsonb_build_object(
    'open', count(*), 'delayed', count(*) FILTER (WHERE o.created_at < v_delay), 'oldest_at', min(o.created_at),
    'by_lot', (SELECT coalesce(jsonb_agg(to_jsonb(g) ORDER BY g.oldest_at), '[]'::jsonb) FROM (
      SELECT x.general_lot_code, x.lot_code, x.order_number, max(x.customer_name) AS customer_name,
       count(*) AS open, min(x.created_at) AS oldest_at
      FROM open_orders x GROUP BY x.general_lot_code, x.lot_code, x.order_number
      ORDER BY min(x.created_at) LIMIT 8) g),
    'by_cell', (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.open DESC), '[]'::jsonb) FROM (
      SELECT coalesce(nullif(btrim(x.origin_cell_name), ''), 'Sem célula') AS cell, count(*) AS open
      FROM open_orders x GROUP BY 1 ORDER BY 2 DESC LIMIT 6) c))
   FROM open_orders o),
  'quality', (
   SELECT jsonb_build_object('open', count(*), 'critical', count(*) FILTER (WHERE q.severity IN ('high', 'critical')),
    'overdue', count(*) FILTER (WHERE q.deadline IS NOT NULL AND q.deadline < now()))
   FROM sector_workspace.quality_nonconformities q WHERE q.status = ANY (v_nc_open)),
  'collection', (
   SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.readings DESC), '[]'::jsonb) FROM (
    SELECT e.cell_name AS cell, count(*) FILTER (WHERE e.event_type = 'stage_advance') AS readings,
     count(*) FILTER (WHERE e.event_type = 'block') AS blocked, max(e.created_at) AS last_at
    FROM sector_workspace.production_events e
    WHERE e.created_at >= v_start AND e.created_at < v_end
      AND e.event_type IN ('stage_advance', 'block') AND nullif(btrim(e.cell_name), '') IS NOT NULL
    GROUP BY e.cell_name) c),
  'downtime', (
   SELECT jsonb_build_object(
    'occurrences', (SELECT count(*) FROM sector_workspace.occurrences o WHERE o.date = v_date),
    'occurrence_minutes', (SELECT coalesce(sum(coalesce(o.duration_minutes, o.downtime, 0)), 0) FROM sector_workspace.occurrences o WHERE o.date = v_date),
    'entries_with_downtime', (SELECT count(*) FROM sector_workspace.production_entries pe WHERE pe.date = v_date AND pe.downtime > 0),
    'entry_minutes', (SELECT coalesce(sum(pe.downtime), 0) FROM sector_workspace.production_entries pe WHERE pe.date = v_date AND pe.downtime > 0)))
 );
END
$function$;

REVOKE ALL ON FUNCTION public.get_shift_center_summary_v1(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shift_center_summary_v1(date) TO authenticated, service_role;
COMMENT ON FUNCTION public.get_shift_center_summary_v1(date) IS
 'Central do Turno: lotes abertos, reposições abertas, NCs, coletas e paradas do dia no setor selecionado. Leitura; invoker.';
