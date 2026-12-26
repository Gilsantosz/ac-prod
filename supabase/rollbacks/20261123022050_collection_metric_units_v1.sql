-- Reversão de 20261123022050_collection_metric_units_v1, trazida do PR #421.
-- NÃO usar em produção sem revisar: recria get_operator_shift_kpis_v2 na versão
-- antiga e perde também a otimização de 20261215170000.
--
-- Rollback da coleta em metros/chapas. Não desfaz o recálculo dos lançamentos já
-- corrigidos (os valores antigos eram contagem de peças rotulada como metros/chapas).
do $enrich$
declare
  v_identity regprocedure := 'public.enrich_production_entry_metric()'::regprocedure;
  v_source text := pg_get_functiondef(v_identity);
  v_start integer;
  v_end integer;
begin
  v_source := replace(v_source, '  v_has_diagram boolean := false;
  v_qty numeric;', '  v_has_diagram boolean := false;');
  v_start := position('  -- A collected piece is measured by its own item' in v_source);
  v_end := position('  NEW.realized_quantity := COALESCE(v_realized, 0);' in v_source);
  if v_start > 0 and v_end > v_start then
    v_source := substr(v_source, 1, v_start - 1) || substr(v_source, v_end);
  end if;
  execute v_source;
end
$enrich$;

do $counter$
declare
  v_identity regprocedure := 'public.sync_realtime_counter_from_production_entry()'::regprocedure;
  v_source text := pg_get_functiondef(v_identity);
begin
  v_source := replace(v_source, '    v_qty := CASE WHEN OLD.metric_unit IN (''meters'', ''sheets'', ''covers'') THEN COALESCE(OLD.realized_quantity, 0)
      ELSE COALESCE(NULLIF(OLD.realized_quantity, 0), OLD.produced, 0) END;',
    '    v_qty := COALESCE(NULLIF(OLD.realized_quantity, 0), OLD.produced, 0);');
  v_source := replace(v_source, '    v_qty := CASE WHEN NEW.metric_unit IN (''meters'', ''sheets'', ''covers'') THEN COALESCE(NEW.realized_quantity, 0)
      ELSE COALESCE(NULLIF(NEW.realized_quantity, 0), NEW.produced, 0) END;',
    '    v_qty := COALESCE(NULLIF(NEW.realized_quantity, 0), NEW.produced, 0);');
  execute v_source;
end
$counter$;

create or replace function public.get_operator_shift_kpis_v2(p_operator_id uuid, p_reference_time timestamp with time zone default clock_timestamp())
returns jsonb
language plpgsql
stable security definer
set search_path to 'pg_catalog', 'public', 'extensions', 'pg_temp'
as $function$
DECLARE
  v_window jsonb;
  v_start timestamptz;
  v_end timestamptz;
  v_inside boolean;
  v_approved bigint := 0;
  v_rejected bigint := 0;
  v_blocked bigint := 0;
BEGIN
 IF private.sector_access_is_enforced() AND coalesce(auth.role(),'')<>'service_role' AND NOT private.sector_is_admin() AND NOT EXISTS(SELECT 1 FROM public.sectors s WHERE private.sector_can_read(s.id)) THEN
 RAISE EXCEPTION 'COLLECTION_SECTOR_REQUIRED' USING errcode='42501';
 END IF;
  IF auth.uid() IS NULL OR p_operator_id IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM sector_workspace.operator_sessions session
    WHERE session.operator_id = p_operator_id
      AND session.auth_user_id = auth.uid()
      AND session.ended_at IS NULL
      AND session.revoked_at IS NULL
      AND session.expires_at > clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_INVALID' USING ERRCODE = '42501';
  END IF;

  v_window := public.resolve_operator_shift_window(p_operator_id, p_reference_time);
  v_inside := coalesce((v_window ->> 'is_inside_shift')::boolean, false);
  v_start := (v_window ->> 'shift_started_at')::timestamptz;
  v_end := (v_window ->> 'shift_ends_at')::timestamptz;

  IF v_inside THEN
    SELECT
      count(DISTINCT coalesce(event.client_event_id, event.id::text))
        FILTER (WHERE event.result_status = 'approved'),
      count(DISTINCT coalesce(event.client_event_id, event.id::text))
        FILTER (WHERE event.result_status = 'rejected'),
      count(DISTINCT coalesce(event.client_event_id, event.id::text))
        FILTER (WHERE event.result_status IN ('blocked', 'duplicated'))
    INTO v_approved, v_rejected, v_blocked
    FROM sector_workspace.production_collection_events event
    WHERE event.operator_id = p_operator_id
      AND event.occurred_at >= v_start
      AND event.occurred_at < v_end AND (NOT private.sector_access_is_enforced() OR auth.role()='service_role' OR private.sector_can_read_cell(event.cell_name));
  END IF;

  RETURN jsonb_build_object(
    'operator_id', p_operator_id,
    'shift_work_date', v_window ->> 'shift_work_date',
    'shift_started_at', v_start,
    'shift_ends_at', v_end,
    'is_inside_shift', v_inside,
    'approved', v_approved,
    'produced_this_shift', v_approved,
    'rejected', v_rejected,
    'blocked', v_blocked,
    'server_time', clock_timestamp()
  );
END;
$function$;

drop function if exists private.piece_sheet_equivalent_v1(numeric, numeric, numeric, text);
