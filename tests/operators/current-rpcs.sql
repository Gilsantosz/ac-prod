-- Exact operator RPC definitions verified against LeoFlow on 2026-10-12.
-- Function code only; the test schema and all identities are synthetic.
-- Base definition md5 before the fix: 6eec9e99abb4fe83f3d4dbe0ebc4484b.
CREATE OR REPLACE FUNCTION public.admin_upsert_operator(p_operator_id uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_operator public.operators%ROWTYPE;
  v_existing public.operators%ROWTYPE;
  v_cell_ids uuid[];
  v_machine_ids uuid[];
  v_primary_cell_id uuid;
  v_primary_machine_id uuid;
  v_name text := btrim(coalesce(p_data ->> 'name', ''));
  v_login text := lower(btrim(coalesce(p_data ->> 'login_name', '')));
  v_registration text := nullif(btrim(coalesce(p_data ->> 'registration', '')), '');
  v_shift text := nullif(btrim(coalesce(p_data ->> 'shift', '')), '');
  v_shift_start_time time;
  v_shift_end_time time;
  v_timezone text := coalesce(nullif(btrim(p_data ->> 'timezone'), ''), 'America/Sao_Paulo');
  v_replacement_enabled boolean := false;
  v_active boolean := coalesce(nullif(p_data ->> 'active', '')::boolean, true);
  v_primary_cell_name text;
  v_invalid_count integer;
BEGIN
  IF NOT public.can_manage_operators() THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sem permissão para gerenciar operadores.');
  END IF;

  IF p_operator_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM sector_workspace.operators
    WHERE id = p_operator_id;
  END IF;

  v_shift := coalesce(v_shift, v_existing.shift);
  v_active := coalesce(nullif(p_data ->> 'active', '')::boolean, v_existing.active, true);

  IF v_name = '' OR v_login = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'Nome e login são obrigatórios.');
  END IF;

  IF v_login !~ '^[a-z0-9.]+$' THEN
    RETURN jsonb_build_object('success', false, 'error', 'O login aceita apenas letras minúsculas, números e pontos.');
  END IF;

  v_shift_start_time := coalesce(
    nullif(p_data ->> 'shift_start_time', '')::time,
    v_existing.shift_start_time,
    CASE
      WHEN lower(coalesce(v_shift, '')) LIKE '%3%' THEN '22:00:00'::time
      WHEN lower(coalesce(v_shift, '')) LIKE '%2%' THEN '14:00:00'::time
      ELSE '06:00:00'::time
    END
  );

  v_shift_end_time := coalesce(
    nullif(p_data ->> 'shift_end_time', '')::time,
    v_existing.shift_end_time,
    CASE
      WHEN lower(coalesce(v_shift, '')) LIKE '%3%' THEN '06:00:00'::time
      WHEN lower(coalesce(v_shift, '')) LIKE '%2%' THEN '22:00:00'::time
      ELSE '14:00:00'::time
    END
  );

  v_timezone := coalesce(nullif(btrim(p_data ->> 'timezone'), ''), v_existing.timezone, 'America/Sao_Paulo');
  v_replacement_enabled := coalesce(
    nullif(p_data ->> 'replacement_enabled', '')::boolean,
    v_existing.replacement_enabled,
    false
  );

  IF v_shift_start_time = v_shift_end_time THEN
    RETURN jsonb_build_object('success', false, 'error', 'O horário inicial não pode ser igual ao horário final.');
  END IF;

  BEGIN
    PERFORM clock_timestamp() AT TIME ZONE v_timezone;
  EXCEPTION WHEN invalid_parameter_value THEN
    RETURN jsonb_build_object('success', false, 'error', 'Fuso horário inválido.');
  END;

  SELECT coalesce(array_agg(DISTINCT value::uuid), ARRAY[]::uuid[])
  INTO v_cell_ids
  FROM jsonb_array_elements_text(coalesce(p_data -> 'cell_ids', '[]'::jsonb));

  SELECT coalesce(array_agg(DISTINCT value::uuid), ARRAY[]::uuid[])
  INTO v_machine_ids
  FROM jsonb_array_elements_text(coalesce(p_data -> 'machine_ids', '[]'::jsonb));

  v_primary_cell_id := nullif(p_data ->> 'primary_cell_id', '')::uuid;
  v_primary_machine_id := nullif(p_data ->> 'primary_machine_id', '')::uuid;

  IF cardinality(v_cell_ids) = 0 OR v_primary_cell_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Vincule ao menos uma célula e defina a célula principal.');
  END IF;

  IF NOT (v_primary_cell_id = ANY(v_cell_ids)) THEN
    RETURN jsonb_build_object('success', false, 'error', 'A célula principal deve estar entre as células autorizadas.');
  END IF;

  SELECT count(*)
  INTO v_invalid_count
  FROM unnest(v_cell_ids) requested(cell_id)
  LEFT JOIN sector_workspace.cells cell
    ON cell.id = requested.cell_id
   AND cell.active = true
  WHERE cell.id IS NULL;

  IF v_invalid_count > 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Uma ou mais células são inválidas ou estão inativas.');
  END IF;

  SELECT count(*)
  INTO v_invalid_count
  FROM unnest(v_machine_ids) requested(machine_id)
  LEFT JOIN sector_workspace.production_machines machine
    ON machine.id = requested.machine_id
   AND machine.active = true
  LEFT JOIN sector_workspace.cells cell
    ON lower(btrim(cell.name)) = lower(btrim(machine.cell_name))
   AND cell.id = ANY(v_cell_ids)
  WHERE machine.id IS NULL OR cell.id IS NULL;

  IF v_invalid_count > 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Uma máquina selecionada não pertence às células autorizadas.');
  END IF;

  IF v_primary_machine_id IS NOT NULL
     AND NOT (v_primary_machine_id = ANY(v_machine_ids)) THEN
    RETURN jsonb_build_object('success', false, 'error', 'A máquina principal deve estar entre as máquinas autorizadas.');
  END IF;

  SELECT name INTO v_primary_cell_name
  FROM sector_workspace.cells
  WHERE id = v_primary_cell_id;

  IF p_operator_id IS NULL THEN
    IF v_registration IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'A matrícula é obrigatória para um novo operador.');
    END IF;

    INSERT INTO public.operators (
      name, role, active, registration, login_name, primary_cell, cells, shift,
      shift_start_time, shift_end_time, timezone, replacement_enabled,
      login_enabled, primary_cell_id, primary_machine_id
    ) VALUES (
      v_name, 'operator', v_active, v_registration, v_login, v_primary_cell_name,
      ARRAY(SELECT name FROM sector_workspace.cells WHERE id = ANY(v_cell_ids) ORDER BY name),
      v_shift, v_shift_start_time, v_shift_end_time, v_timezone, v_replacement_enabled,
      true, v_primary_cell_id, v_primary_machine_id
    )
    RETURNING * INTO v_operator;
  ELSE
    UPDATE public.operators
    SET name = v_name,
        login_name = v_login,
        registration = coalesce(v_registration, registration),
        primary_cell = v_primary_cell_name,
        cells = ARRAY(SELECT name FROM sector_workspace.cells WHERE id = ANY(v_cell_ids) ORDER BY name),
        shift = v_shift,
        shift_start_time = v_shift_start_time,
        shift_end_time = v_shift_end_time,
        timezone = v_timezone,
        replacement_enabled = v_replacement_enabled,
        active = v_active,
        login_enabled = v_active,
        primary_cell_id = v_primary_cell_id,
        primary_machine_id = v_primary_machine_id,
        deactivated_at = CASE WHEN v_active THEN NULL ELSE coalesce(deactivated_at, clock_timestamp()) END,
        deactivated_by = CASE WHEN v_active THEN NULL ELSE auth.uid() END
    WHERE id = p_operator_id
    RETURNING * INTO v_operator;

    IF v_operator.id IS NULL THEN
      RETURN jsonb_build_object('success', false, 'error', 'Operador não encontrado.');
    END IF;
  END IF;

  UPDATE public.operator_cell_assignments
  SET active = false,
      valid_until = clock_timestamp(),
      is_primary = false,
      updated_at = clock_timestamp()
  WHERE operator_id = v_operator.id
    AND active = true;

  INSERT INTO public.operator_cell_assignments (
    operator_id, cell_id, is_primary, active, valid_from, valid_until, assigned_by
  )
  SELECT v_operator.id, requested.cell_id, requested.cell_id = v_primary_cell_id,
         true, clock_timestamp(), NULL, auth.uid()
  FROM unnest(v_cell_ids) AS requested(cell_id);

  UPDATE public.operator_machine_assignments
  SET active = false,
      valid_until = clock_timestamp(),
      is_primary = false,
      updated_at = clock_timestamp()
  WHERE operator_id = v_operator.id
    AND active = true;

  INSERT INTO public.operator_machine_assignments (
    operator_id, machine_id, is_primary, active, valid_from, valid_until, assigned_by
  )
  SELECT v_operator.id, requested.machine_id, requested.machine_id = v_primary_machine_id,
         true, clock_timestamp(), NULL, auth.uid()
  FROM unnest(v_machine_ids) AS requested(machine_id);

  RETURN jsonb_build_object(
    'success', true,
    'operator', to_jsonb(v_operator)
      - 'registration'
      - 'registration_normalized'
      - 'credential_hash'
  );
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('success', false, 'error', 'Login ou matrícula já está em uso por outro operador.');
  WHEN invalid_text_representation THEN
    RETURN jsonb_build_object('success', false, 'error', 'Um dos dados informados possui formato inválido.');
END;
$function$;

CREATE OR REPLACE FUNCTION public.admin_upsert_operator_v2(p_operator_id uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_result jsonb; v_operator_id uuid; v_replacement_enabled boolean; v_cell_ids uuid[];
  v_shift_start time := COALESCE(NULLIF(p_data->>'shift_start_time', '')::time, '06:00:00'::time);
  v_shift_end time := COALESCE(NULLIF(p_data->>'shift_end_time', '')::time, '14:00:00'::time);
  v_timezone text := COALESCE(NULLIF(btrim(p_data->>'timezone'), ''), 'America/Sao_Paulo'); v_operator_json jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_manage_operators() THEN RETURN jsonb_build_object('success',false,'error','Sem permissão para gerenciar colaboradores.'); END IF;
  IF v_shift_start = v_shift_end THEN RETURN jsonb_build_object('success',false,'error','O início e o término do turno não podem ser iguais.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names tz WHERE tz.name = v_timezone) THEN RETURN jsonb_build_object('success',false,'error','Fuso horário inválido.'); END IF;
  SELECT COALESCE(array_agg(DISTINCT value::uuid), ARRAY[]::uuid[]) INTO v_cell_ids FROM jsonb_array_elements_text(COALESCE(p_data->'cell_ids','[]'::jsonb));
  IF p_operator_id IS NOT NULL THEN PERFORM 1 FROM sector_workspace.operators op WHERE op.id=p_operator_id FOR UPDATE; END IF;
  IF NOT public.can_manage_operator_scope(p_operator_id,v_cell_ids) THEN RETURN jsonb_build_object('success',false,'error','Sem permissão para gerenciar colaboradores neste escopo.'); END IF;
  v_result := public.admin_upsert_operator(p_operator_id,COALESCE(p_data,'{}'::jsonb));
  IF COALESCE((v_result->>'success')::boolean,false) IS NOT TRUE THEN RETURN v_result; END IF;
  v_operator_id := NULLIF(v_result #>> '{operator,id}','')::uuid;
  IF v_operator_id IS NULL THEN RETURN jsonb_build_object('success',false,'error','O cadastro não retornou um colaborador válido.'); END IF;
  IF COALESCE(p_data,'{}'::jsonb) ? 'replacement_enabled' THEN v_replacement_enabled := COALESCE((p_data->>'replacement_enabled')::boolean,false);
  ELSE SELECT replacement_enabled INTO v_replacement_enabled FROM sector_workspace.operators WHERE id=v_operator_id; END IF;
  UPDATE public.operators SET shift_start_time=v_shift_start,shift_end_time=v_shift_end,timezone=v_timezone,replacement_enabled=COALESCE(v_replacement_enabled,false) WHERE id=v_operator_id;
  SELECT to_jsonb(op)-'registration'-'registration_normalized'-'credential_hash' INTO v_operator_json FROM sector_workspace.operators op WHERE op.id=v_operator_id;
  RETURN jsonb_set(v_result,'{operator}',v_operator_json,true);
EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('success',false,'error','Um dado ou vínculo informado possui formato inválido.');
END; $function$;
