-- Já aplicada em produção em 23/11/2026 (schema_migrations, versão 20261123022050).
-- Trazida do PR #421 em 26/12/2026 só para o repositório refletir o banco.
-- No PR o arquivo se chamava 20261123023000; aqui usa a versão registrada no banco.
-- Conferida em 26/12/2026: as funções em produção correspondem a este SQL.
-- NÃO reaplicar: recriaria get_operator_shift_kpis_v2 sem a otimização de
-- 20261215170000. Os comentários internos dessa função foram retirados, como no
-- banco: 20261215170000 confere o md5 do corpo sem eles.
-- O recálculo dos lançamentos antigos citado no PR #421 não faz parte deste arquivo.
--
-- Coleta em metros (Bordo) e chapas (Corte) e turno da estação na unidade da célula.
--
-- Medido em produção em 23/11/2026, lançamentos da coleta desde 08/09:
--   Bordo: 1.667 peças gravadas como 1.954 m; metragem real dos itens = 700 m.
--   Corte: 4.066 peças gravadas como 4.066 chapas; equivalente real = 221 chapas.
-- Causas:
--   a) a projeção v3 grava realized_quantity = quantidade de peças e
--      enrich_production_entry_metric só convertia para metros/chapas quando o
--      realizado chegava zerado; peça sem fita virava 1 m e cada peça 1 chapa;
--   b) sync_realtime_counter_from_production_entry trocava realizado 0 por
--      produced (1), recolocando 1 m para a peça sem fita;
--   c) get_operator_shift_kpis_v2 devolvia só contagem de bipagens (a tela
--      rotulava "Aprovadas (metros)" com peças) e zerava tudo para o operador
--      logado fora do turno cadastrado.
-- Regra de chapas: a mesma do painel (área da peça / área da chapa informada no
-- material, ex. "MDF ... 2750X1850X15MM", espessura compatível e peça cabendo
-- na chapa). É equivalente de área: não inclui perda de corte.

-- 1 ---------------------------------------------------------------------------
create or replace function private.piece_sheet_equivalent_v1(p_width numeric, p_height numeric, p_thickness numeric, p_material text)
returns numeric
language plpgsql
immutable
set search_path to 'pg_catalog'
as $function$
declare
  v_stock text[];
  v_length numeric;
  v_width numeric;
  v_thickness numeric;
begin
  if p_width is null or p_height is null or p_thickness is null or p_material is null
     or p_width <= 0 or p_height <= 0 or p_width > 100000 or p_height > 100000 then
    return null;
  end if;
  if (select count(*) from regexp_matches(upper(p_material),
      '[0-9]+(?:[.,][0-9]+)?[[:space:]]*[X×][[:space:]]*[0-9]+(?:[.,][0-9]+)?[[:space:]]*[X×][[:space:]]*[0-9]+(?:[.,][0-9]+)?[[:space:]]*MM', 'g')) <> 1 then
    return null;
  end if;
  v_stock := regexp_match(upper(p_material),
    '([0-9]+(?:[.,][0-9]+)?)[[:space:]]*[X×][[:space:]]*([0-9]+(?:[.,][0-9]+)?)[[:space:]]*[X×][[:space:]]*([0-9]+(?:[.,][0-9]+)?)[[:space:]]*MM');
  v_length := replace(v_stock[1], ',', '.')::numeric;
  v_width := replace(v_stock[2], ',', '.')::numeric;
  v_thickness := replace(v_stock[3], ',', '.')::numeric;
  if v_length <= 0 or v_width <= 0 or v_length > 100000 or v_width > 100000
     or abs(v_thickness - p_thickness) >= 0.02
     or not ((p_width <= v_length and p_height <= v_width) or (p_height <= v_length and p_width <= v_width)) then
    return null;
  end if;
  return (p_width * p_height) / (v_length * v_width);
end;
$function$;
revoke all on function private.piece_sheet_equivalent_v1(numeric, numeric, numeric, text) from public, anon;
grant execute on function private.piece_sheet_equivalent_v1(numeric, numeric, numeric, text) to authenticated, service_role;

-- 2 ---------------------------------------------------------------------------
do $enrich$
declare
  v_identity regprocedure := 'public.enrich_production_entry_metric()'::regprocedure;
  v_source text := pg_get_functiondef(v_identity);
  v_old_declare constant text := '  v_has_diagram boolean := false;';
  v_new_declare constant text := '  v_has_diagram boolean := false;
  v_qty numeric;';
  v_anchor constant text := '  NEW.realized_quantity := COALESCE(v_realized, 0);';
  v_block constant text := '  -- A collected piece is measured by its own item: real edge meters (0 when the
  -- piece has no edge band) and sheet equivalents by area. The piece count sent
  -- by the collection is never a quantity of meters or sheets.
  IF v_reading_item_id IS NOT NULL AND v_item_id IS NOT NULL AND v_unit IN (''meters'', ''sheets'') THEN
    v_qty := greatest(coalesce(nullif(NEW.pieces_quantity, 0), nullif(NEW.produced, 0), 1), 1)
      / greatest(coalesce(nullif(v_item_pieces, 0), 1), 1);
    IF v_unit = ''meters'' THEN
      v_realized := round(coalesce(v_item_edge, 0) * v_qty, 5);
      NEW.edge_meters := v_realized;
    ELSE
      v_realized := round(coalesce(
        nullif(v_item_sheet, 0),
        (SELECT private.piece_sheet_equivalent_v1(p.width, p.height, p.thickness, p.material)
           FROM sector_workspace.production_pieces p
          WHERE p.legacy_production_lot_item_id = v_item_id
          ORDER BY p.created_at LIMIT 1),
        0) * v_qty, 6);
      NEW.sheet_count := v_realized;
    END IF;
  END IF;

';
begin
  if position('v_qty numeric;' in v_source) > 0 then
    return; -- already applied
  end if;
  if md5(v_source) <> '8cb02920cd94ff2e818a3039ed017900'
     or position(v_old_declare in v_source) = 0 or position(v_anchor in v_source) = 0 then
    raise exception 'COLLECTION_METRIC_ENRICH_SOURCE_DRIFT';
  end if;
  execute replace(replace(v_source, v_old_declare, v_new_declare), v_anchor, v_block || v_anchor);
  if position('piece_sheet_equivalent_v1' in pg_get_functiondef(v_identity)) = 0 then
    raise exception 'COLLECTION_METRIC_ENRICH_NOT_APPLIED';
  end if;
end
$enrich$;

-- 3 ---------------------------------------------------------------------------
do $counter$
declare
  v_identity regprocedure := 'public.sync_realtime_counter_from_production_entry()'::regprocedure;
  v_source text := pg_get_functiondef(v_identity);
  v_old_old constant text := '    v_qty := COALESCE(NULLIF(OLD.realized_quantity, 0), OLD.produced, 0);';
  v_new_old constant text := '    v_qty := CASE WHEN OLD.metric_unit IN (''meters'', ''sheets'', ''covers'') THEN COALESCE(OLD.realized_quantity, 0)
      ELSE COALESCE(NULLIF(OLD.realized_quantity, 0), OLD.produced, 0) END;';
  v_old_new constant text := '    v_qty := COALESCE(NULLIF(NEW.realized_quantity, 0), NEW.produced, 0);';
  v_new_new constant text := '    v_qty := CASE WHEN NEW.metric_unit IN (''meters'', ''sheets'', ''covers'') THEN COALESCE(NEW.realized_quantity, 0)
      ELSE COALESCE(NULLIF(NEW.realized_quantity, 0), NEW.produced, 0) END;';
begin
  if position('OLD.metric_unit IN' in v_source) > 0 then
    return; -- already applied
  end if;
  if md5(v_source) <> '6bb67df02741a9181d9e2e06a572b840'
     or position(v_old_old in v_source) = 0 or position(v_old_new in v_source) = 0 then
    raise exception 'COLLECTION_METRIC_COUNTER_SOURCE_DRIFT';
  end if;
  execute replace(replace(v_source, v_old_old, v_new_old), v_old_new, v_new_new);
end
$counter$;

-- 4 ---------------------------------------------------------------------------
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
  v_off_shift boolean := false;
  v_session_started_at timestamptz;
  v_session_shift_ends_at timestamptz;
  v_approved bigint := 0;
  v_rejected bigint := 0;
  v_blocked bigint := 0;
  v_cell text;
  v_machine uuid;
  v_unit text;
  v_quantities jsonb := '{}'::jsonb;
  v_goal numeric;
BEGIN
 IF private.sector_access_is_enforced() AND coalesce(auth.role(),'')<>'service_role' AND NOT private.sector_is_admin() AND NOT EXISTS(SELECT 1 FROM public.sectors s WHERE private.sector_can_read(s.id)) THEN
 RAISE EXCEPTION 'COLLECTION_SECTOR_REQUIRED' USING errcode='42501';
 END IF;
  IF auth.uid() IS NULL OR p_operator_id IS NULL THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_REQUIRED' USING ERRCODE = '42501';
  END IF;

  SELECT session.started_at, session.shift_ends_at
  INTO v_session_started_at, v_session_shift_ends_at
  FROM sector_workspace.operator_sessions session
  WHERE session.operator_id = p_operator_id
    AND session.auth_user_id = auth.uid()
    AND session.ended_at IS NULL
    AND session.revoked_at IS NULL
    AND session.expires_at > clock_timestamp()
  ORDER BY session.started_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'OPERATOR_SESSION_INVALID' USING ERRCODE = '42501';
  END IF;

  v_window := public.resolve_operator_shift_window(p_operator_id, p_reference_time);
  v_inside := coalesce((v_window ->> 'is_inside_shift')::boolean, false);
  v_start := (v_window ->> 'shift_started_at')::timestamptz;
  v_end := (v_window ->> 'shift_ends_at')::timestamptz;

  IF NOT v_inside AND v_session_shift_ends_at IS NOT NULL AND v_session_started_at >= v_session_shift_ends_at THEN
    v_off_shift := true;
    v_inside := true;
    v_start := greatest(v_session_shift_ends_at, p_reference_time - interval '12 hours');
    v_end := p_reference_time + interval '1 second';
  END IF;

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

    SELECT event.cell_name, event.machine_id
    INTO v_cell, v_machine
    FROM sector_workspace.production_collection_events event
    WHERE event.operator_id = p_operator_id
      AND event.occurred_at >= v_start
      AND event.occurred_at < v_end AND (NOT private.sector_access_is_enforced() OR auth.role()='service_role' OR private.sector_can_read_cell(event.cell_name))
    ORDER BY event.occurred_at DESC
    LIMIT 1;

    SELECT coalesce(jsonb_object_agg(per_unit.metric_unit, per_unit.quantity), '{}'::jsonb)
    INTO v_quantities
    FROM (
      SELECT entry.metric_unit, round(sum(entry.realized_quantity), 3) AS quantity
      FROM sector_workspace.production_collection_events event
      JOIN sector_workspace.production_entries entry ON entry.client_event_id = event.client_event_id
      WHERE event.operator_id = p_operator_id
        AND event.occurred_at >= v_start
        AND event.occurred_at < v_end
        AND event.result_status = 'approved'
        AND coalesce(entry.approval_status, 'valid') = 'valid'
        AND entry.metric_unit IS NOT NULL
        AND (NOT private.sector_access_is_enforced() OR auth.role()='service_role' OR private.sector_can_read_cell(event.cell_name))
      GROUP BY entry.metric_unit
    ) per_unit;
  END IF;

  v_unit := CASE WHEN v_cell IS NOT NULL THEN public.production_metric_unit_for_cell(v_cell, NULL, NULL) END;

  IF v_unit IS NOT NULL AND NOT v_off_shift AND nullif(v_window ->> 'shift_name', '') IS NOT NULL THEN
    IF v_machine IS NOT NULL THEN
      SELECT goal.target INTO v_goal
      FROM public.production_machine_goals goal
      WHERE goal.machine_id = v_machine
        AND goal.shift = v_window ->> 'shift_name'
        AND goal.metric_unit = v_unit
        AND goal.date <= (v_window ->> 'shift_work_date')::date
      ORDER BY goal.date DESC, goal.updated_at DESC NULLS LAST
      LIMIT 1;
    END IF;
    IF v_goal IS NULL THEN
      SELECT goal.target INTO v_goal
      FROM public.production_daily_goals goal
      WHERE lower(btrim(goal.cell_name)) = lower(btrim(v_cell))
        AND goal.shift = v_window ->> 'shift_name'
        AND goal.metric_unit = v_unit
        AND goal.date <= (v_window ->> 'shift_work_date')::date
      ORDER BY goal.date DESC, goal.updated_at DESC NULLS LAST
      LIMIT 1;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'operator_id', p_operator_id,
    'shift_work_date', v_window ->> 'shift_work_date',
    'shift_name', v_window ->> 'shift_name',
    'shift_started_at', v_start,
    'shift_ends_at', v_end,
    'is_inside_shift', v_inside AND NOT v_off_shift,
    'off_shift', v_off_shift,
    'approved', v_approved,
    'produced_this_shift', v_approved,
    'rejected', v_rejected,
    'blocked', v_blocked,
    'station_cell_name', v_cell,
    'metric_unit', v_unit,
    'metric_unit_label', CASE WHEN v_unit IS NOT NULL THEN public.production_metric_unit_label(v_unit) END,
    'approved_quantity', CASE WHEN v_unit IS NOT NULL THEN coalesce((v_quantities ->> v_unit)::numeric, 0) END,
    'quantities_by_unit', v_quantities,
    'shift_goal', v_goal,
    'server_time', clock_timestamp()
  );
END;
$function$;
