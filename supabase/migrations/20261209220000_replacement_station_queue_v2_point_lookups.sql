-- Posto de Reposição: a fila parou com "canceling statement due to statement
-- timeout" depois que ~300 reposições foram liberadas de uma vez (09/12/2026).
--
-- Causa: get_replacement_station_queue_v2 juntava as ordens liberadas com
-- sector_workspace.production_pieces (duas vezes). Com poucas liberadas o
-- planejador buscava cada peça pelo índice; com centenas ele passa a varrer
-- todas as peças da fábrica e a montar o conjunto inteiro de posse do setor
-- (hashed SubPlan), avaliando o filtro de setor em ~100 mil linhas. Reproduzido
-- no banco gerenciado com 300 ordens: 19,9 s (o papel authenticated tem 8 s).
--
-- Correção: o mesmo padrão já usado na v4 para as solicitadas. Cada ordem lê
-- suas peças por busca pontual (JOIN LATERAL ... LIMIT 1), o filtro de setor
-- continua sendo o das visões, e os nomes de etapa são normalizados uma vez por
-- nome, não por peça. Mesmo padrão, mesmas 300 ordens: 0,2 s. A saída (campos,
-- ordem, grupos, isolamento por setor) é a mesma; o teste
-- supabase/tests/replacement_station_queue_v2_point_lookups.test.mjs compara
-- item a item com a versão anterior. Sem efeito colateral novo.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';

DO $guard$
DECLARE
  v_hash text := md5(pg_get_functiondef('public.get_replacement_station_queue_v2(text,text)'::regprocedure));
BEGIN
  IF v_hash NOT IN ('57372469e411f2939c019f3f76fc3e90', 'c8ac717cadd022fbba1f8bb16b83c6bc')
     OR (SELECT proacl::text FROM pg_proc WHERE oid = 'public.get_replacement_station_queue_v2(text,text)'::regprocedure)
       IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}' THEN
    RAISE EXCEPTION 'REPLACEMENT_STATION_QUEUE_V2_SOURCE_DRIFT';
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.get_replacement_station_queue_v2(p_session_token text, p_device_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
declare
  v_session public.operator_sessions%rowtype;
  v_operator public.operators%rowtype;
  v_cell_code text;
  v_shift_start timestamptz;
  v_available jsonb := '[]'::jsonb;
  v_on_way jsonb := '[]'::jsonb;
  v_completed jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    return jsonb_build_object('success', false, 'reason_code', 'AUTH_REQUIRED', 'message', 'Autenticacao do sistema expirada.');
  end if;

  select * into v_session
  from sector_workspace.operator_sessions session_row
  where session_row.token_hash = encode(extensions.digest(coalesce(p_session_token, ''), 'sha256'), 'hex')
    and session_row.auth_user_id = auth.uid()
    and session_row.device_id = btrim(coalesce(p_device_id, ''))
    and session_row.ended_at is null
    and session_row.revoked_at is null
    and session_row.expires_at > clock_timestamp();

  if v_session.id is null then
    return jsonb_build_object('success', false, 'reason_code', 'SESSION_EXPIRED', 'message', 'Sessao operacional invalida, expirada ou revogada.');
  end if;
  if v_session.cell_id is null then
    return jsonb_build_object('success', false, 'reason_code', 'CONTEXT_REQUIRED', 'message', 'Selecione a celula e o posto de reposicao.');
  end if;

  select * into v_operator from sector_workspace.operators where id = v_session.operator_id and active = true;
  if v_operator.id is null then
    return jsonb_build_object('success', false, 'reason_code', 'OPERATOR_INACTIVE', 'message', 'Operador inativo.');
  end if;

  v_cell_code := public.normalize_replacement_step_code(v_session.cell_name_snapshot);
  v_shift_start := case
    when coalesce(v_session.shift_snapshot, '') like '%2%' then date_trunc('day', clock_timestamp()) + interval '14 hours'
    when coalesce(v_session.shift_snapshot, '') like '%3%' then
      case when localtime < time '06:00'
        then date_trunc('day', clock_timestamp()) - interval '2 hours'
        else date_trunc('day', clock_timestamp()) + interval '22 hours' end
    else date_trunc('day', clock_timestamp()) + interval '6 hours'
  end;

  -- Cada reposição liberada lê só as suas duas peças, uma a uma. Com centenas
  -- de liberações de uma vez, a junção direta com as visões do setor fazia o
  -- planejador varrer todas as peças da fábrica avaliando o filtro de setor em
  -- cada uma, e o posto estourava o statement_timeout.
  with scoped_orders as materialized (
    select replacement.*
    from sector_workspace.replacement_orders replacement
    where replacement.status in ('released', 'in_production')
      and replacement.replacement_piece_id is not null
  ), base as materialized (
    select
      replacement.id as replacement_order_id,
      replacement.replacement_code,
      coalesce(replacement.replacement_barcode, replacement_piece.traceability_code, replacement_piece.piece_uid) as barcode,
      replacement.status,
      replacement.reason,
      replacement.priority,
      replacement.created_at,
      replacement.general_lot_code,
      replacement.lot_code,
      replacement.order_number,
      replacement.customer_name,
      replacement.environment_name,
      replacement_piece.id as replacement_piece_id,
      replacement_piece.piece_code as replacement_piece_code,
      replacement_piece.piece_name as replacement_piece_name,
      replacement_piece.description,
      replacement_piece.material,
      replacement_piece.color,
      replacement_piece.thickness,
      replacement_piece.width,
      replacement_piece.height,
      replacement_piece.length,
      original_piece.id as original_piece_id,
      original_piece.piece_code as original_piece_code,
      original_piece.piece_name as original_piece_name,
      coalesce(replacement_piece.route_steps, original_piece.route_steps, array[]::text[]) as route_steps,
      coalesce(replacement_piece.completed_steps, array[]::text[]) as completed_steps
    from scoped_orders replacement
    join lateral (
      select piece.*
      from sector_workspace.production_pieces piece
      where piece.id = replacement.replacement_piece_id
      limit 1
    ) replacement_piece on true
    join lateral (
      select piece.*
      from sector_workspace.production_pieces piece
      where piece.id = replacement.original_piece_id
      limit 1
    ) original_piece on true
    where replacement_piece.is_replacement is true
      and replacement_piece.status not in ('completed', 'cancelled')
  ), step_codes as materialized (
    -- Normaliza cada nome de etapa uma vez, não uma vez por peça.
    select steps.step, public.normalize_replacement_step_code(steps.step) as code
    from (select distinct unnest(base.route_steps || base.completed_steps) as step from base) steps
  ), routed as (
    select base.*,
      route_codes.codes,
      completed_codes.codes as completed_codes,
      pending.pending_index,
      cell_position.cell_index
    from base
    cross join lateral (
      select coalesce(array_agg(dictionary.code order by route.ord), array[]::text[]) as codes
      from unnest(base.route_steps) with ordinality route(step, ord)
      left join step_codes dictionary on dictionary.step = route.step
    ) route_codes
    cross join lateral (
      select coalesce(array_agg(dictionary.code), array[]::text[]) as codes
      from unnest(base.completed_steps) done(step)
      left join step_codes dictionary on dictionary.step = done.step
    ) completed_codes
    cross join lateral (
      select min(ord)::integer as pending_index
      from unnest(route_codes.codes) with ordinality route(code, ord)
      where not (route.code = any(completed_codes.codes))
    ) pending
    cross join lateral (
      select min(ord)::integer as cell_index
      from unnest(route_codes.codes) with ordinality route(code, ord)
      where route.code = v_cell_code
    ) cell_position
  ), cards as (
    select routed.*,
      jsonb_build_object(
        'replacement_order_id', replacement_order_id,
        'replacement_piece_id', replacement_piece_id,
        'replacement_code', replacement_code,
        'barcode', barcode,
        'original_piece', jsonb_build_object('id', original_piece_id, 'code', original_piece_code, 'name', original_piece_name),
        'replacement_piece', jsonb_build_object('id', replacement_piece_id, 'code', replacement_piece_code, 'name', replacement_piece_name),
        'general_lot_code', general_lot_code,
        'client_lot_code', lot_code,
        'order_number', order_number,
        'customer_name', customer_name,
        'environment_name', environment_name,
        'description', description,
        'material', material,
        'color', color,
        'thickness', thickness,
        'dimensions', jsonb_build_object('width', width, 'height', height, 'length', length),
        'rejection_reason', reason,
        'priority', priority,
        'route', route_steps,
        'completed_steps', completed_steps,
        'current_step', case when pending_index is not null then route_steps[pending_index] end,
        'next_step', case when pending_index is not null and pending_index < cardinality(route_steps) then route_steps[pending_index + 1] end,
        'open_seconds', greatest(extract(epoch from clock_timestamp() - created_at)::bigint, 0),
        'status', status
      ) as item
    from routed
  )
  select
    coalesce(jsonb_agg(item order by
      case priority when 'critical' then 1 when 'high' then 2 else 3 end,
      created_at) filter (where pending_index = cell_index), '[]'::jsonb),
    coalesce(jsonb_agg(item order by
      case priority when 'critical' then 1 when 'high' then 2 else 3 end,
      created_at) filter (where cell_index > pending_index), '[]'::jsonb)
  into v_available, v_on_way
  from cards;

  select coalesce(jsonb_agg(completed.item order by completed.completed_at desc), '[]'::jsonb)
  into v_completed
  from (
    select distinct on (reading.id)
      reading.created_at as completed_at,
      jsonb_build_object(
        'reading_id', reading.id,
        'completed_at', reading.created_at,
        'completed_stage', reading.step_name,
        'operator_name', reading.operator_name_snapshot,
        'machine_name', reading.machine_name,
        'replacement_order_id', replacement.id,
        'replacement_code', replacement.replacement_code,
        'barcode', coalesce(replacement.replacement_barcode, replacement_piece.traceability_code, replacement_piece.piece_uid),
        'original_piece', jsonb_build_object('id', original_piece.id, 'code', original_piece.piece_code, 'name', original_piece.piece_name),
        'replacement_piece', jsonb_build_object('id', replacement_piece.id, 'code', replacement_piece.piece_code, 'name', replacement_piece.piece_name),
        'general_lot_code', replacement.general_lot_code,
        'client_lot_code', replacement.lot_code,
        'order_number', replacement.order_number,
        'customer_name', replacement.customer_name,
        'environment_name', replacement.environment_name,
        'description', replacement_piece.description,
        'material', replacement_piece.material,
        'color', replacement_piece.color,
        'thickness', replacement_piece.thickness,
        'dimensions', jsonb_build_object('width', replacement_piece.width, 'height', replacement_piece.height, 'length', replacement_piece.length),
        'rejection_reason', replacement.reason,
        'priority', replacement.priority,
        'route', replacement_piece.route_steps,
        'completed_steps', replacement_piece.completed_steps,
        'status', replacement.status
      ) as item
    from sector_workspace.production_stage_readings reading
    join lateral (
      select piece.*
      from sector_workspace.production_pieces piece
      where piece.id = reading.piece_id and piece.is_replacement is true
      limit 1
    ) replacement_piece on true
    join lateral (
      select order_row.*
      from sector_workspace.replacement_orders order_row
      where order_row.replacement_piece_id = replacement_piece.id
      limit 1
    ) replacement on true
    join lateral (
      select piece.*
      from sector_workspace.production_pieces piece
      where piece.id = replacement.original_piece_id
      limit 1
    ) original_piece on true
    where reading.event_type = 'replacement_approval'
      and public.normalize_replacement_step_code(reading.step_name) = v_cell_code
      and reading.created_at >= v_shift_start
      and (v_session.machine_id is null or reading.machine_id = v_session.machine_id)
  ) completed;

  update public.operator_sessions set last_seen_at = clock_timestamp() where id = v_session.id;

  return jsonb_build_object(
    'success', true,
    'session', jsonb_build_object(
      'operator_id', v_operator.id,
      'operator_name', v_operator.name,
      'cell_id', v_session.cell_id,
      'cell_name', v_session.cell_name_snapshot,
      'machine_id', v_session.machine_id,
      'machine_name', v_session.machine_name_snapshot,
      'station_name', v_session.station_name_snapshot,
      'shift', v_session.shift_snapshot
    ),
    'available', v_available,
    'on_way', v_on_way,
    'completed', v_completed,
    'summary', jsonb_build_object(
      'available', jsonb_array_length(v_available),
      'on_way', jsonb_array_length(v_on_way),
      'completed', jsonb_array_length(v_completed)
    )
  );
end;
$function$;

DO $verify$
BEGIN
  IF md5(pg_get_functiondef('public.get_replacement_station_queue_v2(text,text)'::regprocedure)) IS DISTINCT FROM 'c8ac717cadd022fbba1f8bb16b83c6bc'
     OR (SELECT proacl::text FROM pg_proc WHERE oid = 'public.get_replacement_station_queue_v2(text,text)'::regprocedure)
       IS DISTINCT FROM '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}' THEN
    RAISE EXCEPTION 'REPLACEMENT_STATION_QUEUE_V2_APPLY_MISMATCH';
  END IF;
END
$verify$;
NOTIFY pgrst, 'reload schema';
COMMIT;
