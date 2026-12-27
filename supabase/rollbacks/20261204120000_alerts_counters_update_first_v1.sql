-- Desfaz 20261204120000_alerts_counters_update_first_v1.sql: devolve as duas
-- funções às definições VIVAS de produção de 04/12/2026 (guardadas por inteiro
-- abaixo), com md5 de prosrc e de pg_get_functiondef conferidos no fim:
--   private.reconcile_mes_alerts_config_core_v1(jsonb,text[])
--     prosrc 6bc73ea3fb3f185d48967813c31015af, definição 60e17778decae83719650af317bcc4fe
--   private.flush_production_realtime_counter_deltas_v1(integer)
--     prosrc 2f0d1eb56649643b82d22aac7887f0dc, definição d79ae5393fdb2c7741b79882c4059a76
-- Posses órfãs já criadas ou removidas não são tocadas. Se as funções vivas não
-- forem nem as da migração nem as originais, a reversão aborta sem alterar nada.

set local lock_timeout = '3s';

-- So desfaz se as funcoes vivas forem as da migracao (ou ja as originais).
-- Qualquer outra definicao significa que alguem alterou depois: nada e
-- sobrescrito e a mensagem diz qual.
do $guard$
declare
  r record;
  v_src text;
  v_def text;
begin
  for r in
    select * from (values
      ('private.reconcile_mes_alerts_config_core_v1(jsonb,text[])', '6bc73ea3fb3f185d48967813c31015af', '60e17778decae83719650af317bcc4fe', '27e32ea0baa06c07d927c3bf7a8664b5', '1a16de49da33d7bb561c71858595b6d1'),
      ('private.flush_production_realtime_counter_deltas_v1(integer)', '2f0d1eb56649643b82d22aac7887f0dc', 'd79ae5393fdb2c7741b79882c4059a76', 'e69ccb65f1e71a0b16691a0dc8a7b74e', '194df54133446b5f98a9c0092c0d2c83')
    ) as t(sig, old_src, old_def, new_src, new_def)
  loop
    if to_regprocedure(r.sig) is null then
      raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_ROLLBACK_FUNCTION_MISSING: %', r.sig;
    end if;
    select md5(p.prosrc), md5(pg_get_functiondef(p.oid)) into v_src, v_def
      from pg_proc p where p.oid = to_regprocedure(r.sig);
    if not ((v_src = r.new_src and v_def = r.new_def) or (v_src = r.old_src and v_def = r.old_def)) then
      raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_ROLLBACK_DRIFT: % prosrc=% definicao=%', r.sig, v_src, v_def;
    end if;
  end loop;
end
$guard$;

-- Definicoes de producao de antes da migracao, guardadas por inteiro.
CREATE OR REPLACE FUNCTION private.reconcile_mes_alerts_config_core_v1(p_alerts jsonb, p_active_signatures text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_alert jsonb;
  v_signature text;
  v_cell text;
  v_stage text;
  v_cell_count integer;
  v_catalog_cell text;
  v_now timestamptz := now();
  v_user_id uuid := auth.uid();
  v_detected_count integer := 0;
  v_resolved_count integer := 0;
  v_normalized_count integer := 0;
  v_active_signatures text[] := COALESCE(p_active_signatures, ARRAY[]::text[]);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuario nao autenticado.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM sector_workspace.profiles
     WHERE id = v_user_id
       AND COALESCE(active, true) = true
  ) THEN
    RAISE EXCEPTION 'Usuario inativo ou nao autorizado para sincronizar alertas.'
      USING ERRCODE = '42501';
  END IF;

  -- The selected workspace and existing page/cell permissions remain mandatory.
  PERFORM private.assert_sector_global_read();
  IF private.ws_requested_sector() IS NULL
     OR NOT (public.has_permission('view_mes_alerts') OR public.has_permission('resolve_mes_alerts')) THEN
    RAISE EXCEPTION 'WORKSPACE_ALERT_DIAGNOSTIC_DENIED' USING ERRCODE = '42501';
  END IF;

  -- Evita que diagnosticos simultaneos de abas/usuarios conciliem estados cruzados.
  PERFORM pg_advisory_xact_lock(hashtext('public.reconcile_mes_alerts/' || private.ws_requested_sector()::text));

  FOR v_alert IN
    SELECT value
      FROM jsonb_array_elements(COALESCE(p_alerts, '[]'::jsonb))
  LOOP
    v_signature := NULLIF(btrim(v_alert->>'signature'), '');
    IF v_signature IS NULL THEN
      CONTINUE;
    END IF;

    -- Old open tabs may still send Borda/Usinagem or special-door names.
    -- Normalize only within the validated sector, with a unique catalog match.
    v_cell := v_alert->>'cell';
    IF COALESCE(v_alert->'metadata'->>'type',split_part(v_signature,':',1))
       IN ('stuck_pieces_group','pending_rework','pending_replacement','special_piece','pending_special_piece') THEN
      v_stage := CASE WHEN public.normalize_production_name(COALESCE(NULLIF(v_alert->'metadata'->>'stage',''),v_cell))
        IN ('maranello','sorrento','gallardos','puxadorescavagallardos','puxadorcavagallardos') THEN 'joinery'
        ELSE public.canonical_production_stage_name(COALESCE(NULLIF(v_alert->'metadata'->>'stage',''),v_cell)) END;
      IF NOT EXISTS(SELECT 1 FROM public.sector_cells sc JOIN public.cells c ON c.id=sc.cell_id
        WHERE sc.sector_id=private.ws_requested_sector() AND lower(btrim(c.name))=lower(btrim(v_cell))) THEN
        SELECT count(*),min(c.name) INTO v_cell_count,v_catalog_cell
          FROM public.sector_cells sc JOIN public.cells c ON c.id=sc.cell_id
          WHERE sc.sector_id=private.ws_requested_sector() AND c.active IS TRUE
            AND public.canonical_production_stage_name(c.name)=v_stage;
        IF v_cell_count=1 THEN v_cell:=v_catalog_cell; END IF;
      END IF;
    END IF;

    INSERT INTO public.alert_logs (
      signature,
      cell,
      message,
      severity,
      metadata,
      source,
      resolved,
      condition_active,
      triggered_at,
      date
    ) VALUES (
      v_signature,
      v_cell,
      v_alert->>'message',
      COALESCE(v_alert->>'severity', 'warning'),
      COALESCE(v_alert->'metadata', '{}'::jsonb),
      'mes_diagnostic',
      false,
      true,
      v_now,
      v_now::date
    )
    ON CONFLICT (signature) DO UPDATE
      SET cell = EXCLUDED.cell,
          message = EXCLUDED.message,
          severity = EXCLUDED.severity,
          metadata = EXCLUDED.metadata,
          condition_active = true,
          resolved = false,
          updated_at = v_now;

    v_detected_count := v_detected_count + 1;
  END LOOP;

  -- Ocorrencias abertas que sumiram do diagnostico sao normalizadas automaticamente.
  UPDATE public.alert_logs
     SET resolved = true,
         resolved_at = v_now,
         resolution_source = 'automatic',
         resolution_note = 'Normalizado automaticamente no diagnostico.',
         condition_active = false,
         updated_at = v_now
   WHERE source = 'mes_diagnostic'
     AND private.ws_matches('alert_logs', to_jsonb(alert_logs))
     AND (public.current_profile_has_global_cell_access() OR public.profile_can_access_cell(cell))
     AND split_part(signature, ':', 1) IN (
       'stuck_pieces_group','pending_special_piece','late_lot','blocked_lot',
       'pending_rework','collection_error','stuck_collection',
       'high_rejections','high_duplicates','pending_replacement')
     AND COALESCE(resolved, false) = false
     AND NOT (signature = ANY(v_active_signatures));

  GET DIAGNOSTICS v_resolved_count = ROW_COUNT;

  -- Uma baixa manual continua resolvida, mas registramos quando sua condicao
  -- fisica desapareceu. Se a assinatura voltar depois, sera uma nova ocorrencia.
  UPDATE public.alert_logs
     SET condition_active = false,
         updated_at = v_now
   WHERE source = 'mes_diagnostic'
     AND private.ws_matches('alert_logs', to_jsonb(alert_logs))
     AND (public.current_profile_has_global_cell_access() OR public.profile_can_access_cell(cell))
     AND split_part(signature, ':', 1) IN (
       'stuck_pieces_group','pending_special_piece','late_lot','blocked_lot',
       'pending_rework','collection_error','stuck_collection',
       'high_rejections','high_duplicates','pending_replacement')
     AND resolved = true
     AND condition_active = true
     AND NOT (signature = ANY(v_active_signatures));

  GET DIAGNOSTICS v_normalized_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'success', true,
    'detected_count', v_detected_count,
    'resolved_count', v_resolved_count,
    'normalized_count', v_normalized_count
  );
END;
$function$;
REVOKE ALL ON FUNCTION private.reconcile_mes_alerts_config_core_v1(jsonb,text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.reconcile_mes_alerts_config_core_v1(jsonb,text[]) TO authenticated;

CREATE OR REPLACE FUNCTION private.flush_production_realtime_counter_deltas_v1(p_limit integer DEFAULT 5000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_zero uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  g record;
  v_id uuid;
  v_applied integer := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('flush_production_realtime_counter_deltas_v1', 0)) THEN
    RETURN 0;
  END IF;
  PERFORM set_config('lock_timeout', '3s', true);

  FOR g IN
    WITH taken AS (
      DELETE FROM private.production_realtime_counter_deltas_v1 d
      WHERE d.id IN (SELECT x.id FROM private.production_realtime_counter_deltas_v1 x ORDER BY x.id LIMIT greatest(1, p_limit))
      RETURNING d.*
    )
    SELECT t.date, t.lot_id, t.cell_name, t.machine_id,
      coalesce(t.load_number, '') k_load, coalesce(t.order_number, '') k_order, coalesce(t.environment_name, '') k_env,
      max(t.load_number) load_number, max(t.order_number) order_number, max(t.environment_name) environment_name,
      (array_agg(t.lot_code ORDER BY t.id DESC) FILTER (WHERE t.lot_code IS NOT NULL))[1] lot_code,
      (array_agg(t.customer_name ORDER BY t.id DESC) FILTER (WHERE t.customer_name IS NOT NULL))[1] customer_name,
      (array_agg(t.machine_name ORDER BY t.id DESC) FILTER (WHERE t.machine_name IS NOT NULL))[1] machine_name,
      (array_agg(t.metric_unit ORDER BY t.id DESC) FILTER (WHERE t.metric_unit IS NOT NULL))[1] metric_unit,
      (array_agg(t.metric_unit_label ORDER BY t.id DESC) FILTER (WHERE t.metric_unit_label IS NOT NULL))[1] metric_unit_label,
      (array_agg(t.sector_id ORDER BY t.id DESC) FILTER (WHERE t.sector_id IS NOT NULL))[1] sector_id,
      sum(t.planned_delta) planned_delta, sum(t.approved_delta) approved_delta, sum(t.rejected_delta) rejected_delta,
      sum(t.blocked_delta) blocked_delta, sum(t.pending_delta) pending_delta
    FROM taken t
    GROUP BY t.date, t.lot_id, coalesce(t.load_number, ''), coalesce(t.order_number, ''), coalesce(t.environment_name, ''), t.cell_name, t.machine_id
    ORDER BY t.date, coalesce(t.lot_id, v_zero), coalesce(t.load_number, ''), coalesce(t.order_number, ''),
      coalesce(t.environment_name, ''), t.cell_name, coalesce(t.machine_id, v_zero)
  LOOP
    IF g.lot_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.production_lots l WHERE l.id = g.lot_id) THEN
      CONTINUE;
    END IF;
    IF g.planned_delta = 0 AND g.approved_delta = 0 AND g.rejected_delta = 0 AND g.blocked_delta = 0 AND g.pending_delta = 0 THEN
      CONTINUE;
    END IF;

    INSERT INTO public.production_realtime_counters AS c (
      date, lot_id, lot_code, load_number, order_number, customer_name, environment_name,
      cell_name, machine_id, machine_name, metric_unit, metric_unit_label,
      planned_quantity, approved_quantity, rejected_quantity, blocked_quantity, pending_quantity,
      updated_at
    ) VALUES (
      g.date, g.lot_id, g.lot_code, g.load_number, g.order_number, g.customer_name, g.environment_name,
      g.cell_name, g.machine_id, g.machine_name, g.metric_unit, g.metric_unit_label,
      g.planned_delta, g.approved_delta, g.rejected_delta, g.blocked_delta, g.pending_delta,
      now()
    )
    ON CONFLICT (
      date,
      (COALESCE(lot_id, '00000000-0000-0000-0000-000000000000'::uuid)),
      (COALESCE(load_number, '')),
      (COALESCE(order_number, '')),
      (COALESCE(environment_name, '')),
      cell_name,
      (COALESCE(machine_id, '00000000-0000-0000-0000-000000000000'::uuid))
    )
    DO UPDATE SET
      lot_code = COALESCE(EXCLUDED.lot_code, c.lot_code),
      customer_name = COALESCE(EXCLUDED.customer_name, c.customer_name),
      machine_name = COALESCE(EXCLUDED.machine_name, c.machine_name),
      metric_unit = COALESCE(EXCLUDED.metric_unit, c.metric_unit),
      metric_unit_label = COALESCE(EXCLUDED.metric_unit_label, c.metric_unit_label),
      planned_quantity = GREATEST(c.planned_quantity + EXCLUDED.planned_quantity, 0),
      approved_quantity = GREATEST(c.approved_quantity + EXCLUDED.approved_quantity, 0),
      rejected_quantity = GREATEST(c.rejected_quantity + EXCLUDED.rejected_quantity, 0),
      blocked_quantity = GREATEST(c.blocked_quantity + EXCLUDED.blocked_quantity, 0),
      pending_quantity = GREATEST(c.pending_quantity + EXCLUDED.pending_quantity, 0),
      updated_at = now()
    RETURNING c.id INTO v_id;

    IF g.sector_id IS NOT NULL THEN
      INSERT INTO private.ws_ownership(relation_name, resource_id, sector_id, source)
      VALUES ('production_realtime_counters', v_id::text, g.sector_id, 'linked')
      ON CONFLICT DO NOTHING;
    END IF;

    DELETE FROM public.production_realtime_counters
    WHERE id = v_id
      AND COALESCE(planned_quantity, 0) <= 0
      AND COALESCE(approved_quantity, 0) <= 0
      AND COALESCE(rejected_quantity, 0) <= 0
      AND COALESCE(blocked_quantity, 0) <= 0
      AND COALESCE(pending_quantity, 0) <= 0;
    v_applied := v_applied + 1;
  END LOOP;
  RETURN v_applied;
END;
$function$;
REVOKE ALL ON FUNCTION private.flush_production_realtime_counter_deltas_v1(integer) FROM PUBLIC;

-- Conferencia: o restaurado tem de ter o md5 de producao de antes.
do $verify$
begin
  if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('private.reconcile_mes_alerts_config_core_v1(jsonb,text[])')) is distinct from '6bc73ea3fb3f185d48967813c31015af'
     or (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid = to_regprocedure('private.reconcile_mes_alerts_config_core_v1(jsonb,text[])')) is distinct from '60e17778decae83719650af317bcc4fe' then
    raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_ROLLBACK_VERIFY_FAILED: private.reconcile_mes_alerts_config_core_v1(jsonb,text[])';
  end if;
  if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('private.flush_production_realtime_counter_deltas_v1(integer)')) is distinct from '2f0d1eb56649643b82d22aac7887f0dc'
     or (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid = to_regprocedure('private.flush_production_realtime_counter_deltas_v1(integer)')) is distinct from 'd79ae5393fdb2c7741b79882c4059a76' then
    raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_ROLLBACK_VERIFY_FAILED: private.flush_production_realtime_counter_deltas_v1(integer)';
  end if;
end
$verify$;
