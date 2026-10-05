CREATE OR REPLACE FUNCTION public.reconcile_mes_alerts(p_alerts jsonb, p_active_signatures text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_alert jsonb;
  v_signature text;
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

  -- Evita que diagnosticos simultaneos de abas/usuarios conciliem estados cruzados.
  PERFORM pg_advisory_xact_lock(hashtext('public.reconcile_mes_alerts'));

  FOR v_alert IN
    SELECT value
      FROM jsonb_array_elements(COALESCE(p_alerts, '[]'::jsonb))
  LOOP
    v_signature := NULLIF(btrim(v_alert->>'signature'), '');
    IF v_signature IS NULL THEN
      CONTINUE;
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
      v_alert->>'cell',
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
     AND COALESCE(resolved, false) = false
     AND NOT (signature = ANY(v_active_signatures));

  GET DIAGNOSTICS v_resolved_count = ROW_COUNT;

  -- Uma baixa manual continua resolvida, mas registramos quando sua condicao
  -- fisica desapareceu. Se a assinatura voltar depois, sera uma nova ocorrencia.
  UPDATE public.alert_logs
     SET condition_active = false,
         updated_at = v_now
   WHERE source = 'mes_diagnostic'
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
$function$
;
CREATE OR REPLACE FUNCTION public.handle_alert_logs_after()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_action text;
  v_user_id uuid;
  v_note text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_action := 'create';
    v_user_id := NEW.created_by;
    v_note := 'Alerta registrado pelo sistema.';
  ELSIF COALESCE(OLD.resolved, false) = false AND NEW.resolved = true THEN
    IF NEW.resolution_source = 'automatic' THEN
      v_action := 'resolve_auto';
      v_note := 'Resolvido automaticamente (condicao normalizada).';
    ELSE
      v_action := 'resolve_manual';
      v_user_id := NEW.resolved_by;
      v_note := COALESCE(NEW.resolution_note, 'Resolvido manualmente.');
    END IF;
  ELSIF OLD.resolved = true AND COALESCE(NEW.resolved, false) = false THEN
    v_action := 'reopen';
    v_note := 'Alerta reaberto apos nova ocorrencia da condicao.';
  ELSE
    RETURN NEW;
  END IF;

  INSERT INTO public.alert_action_history (
    alert_id,
    action,
    user_id,
    note,
    metadata
  ) VALUES (
    NEW.id,
    v_action,
    v_user_id,
    v_note,
    jsonb_build_object(
      'signature', NEW.signature,
      'cell', NEW.cell,
      'message', NEW.message,
      'severity', NEW.severity,
      'occurrence_count', NEW.occurrence_count,
      'condition_active', NEW.condition_active,
      'metadata', COALESCE(NEW.metadata, '{}'::jsonb)
    )
  );

  RETURN NEW;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.handle_alert_logs_before()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
BEGIN
  NEW.source := COALESCE(NEW.source, 'mes_diagnostic');

  IF TG_OP = 'INSERT' THEN
    NEW.condition_active := COALESCE(NEW.condition_active, true);
    NEW.first_triggered_at := COALESCE(NEW.first_triggered_at, NEW.triggered_at, now());
    NEW.last_detected_at := COALESCE(NEW.last_detected_at, NEW.triggered_at, now());
    NEW.occurrence_count := GREATEST(COALESCE(NEW.occurrence_count, 1), 1);
    NEW.resolved := COALESCE(NEW.resolved, false);
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.resolved, false) = false THEN
    NEW.condition_active := true;
    NEW.last_detected_at := now();

    IF COALESCE(OLD.resolved, false) = true THEN
      IF COALESCE(OLD.condition_active, true) = true
         AND COALESCE(OLD.resolution_source, 'manual') <> 'automatic' THEN
        -- E a mesma ocorrencia ainda ativa. Preserva integralmente a baixa manual.
        NEW.resolved := true;
        NEW.resolved_at := OLD.resolved_at;
        NEW.resolved_by := OLD.resolved_by;
        NEW.resolution_source := COALESCE(OLD.resolution_source, 'manual');
        NEW.resolution_note := OLD.resolution_note;
        NEW.triggered_at := OLD.triggered_at;
        NEW.first_triggered_at := OLD.first_triggered_at;
        NEW.occurrence_count := COALESCE(OLD.occurrence_count, 1);
      ELSE
        -- A condicao ja havia normalizado e voltou: nova ocorrencia legitima.
        NEW.resolved := false;
        NEW.resolved_at := NULL;
        NEW.resolved_by := NULL;
        NEW.resolution_source := NULL;
        NEW.resolution_note := NULL;
        NEW.triggered_at := now();
        NEW.first_triggered_at := COALESCE(OLD.first_triggered_at, OLD.triggered_at, now());
        NEW.occurrence_count := COALESCE(OLD.occurrence_count, 1) + 1;
      END IF;
    ELSE
      -- Continua sendo a mesma ocorrencia aberta.
      NEW.triggered_at := OLD.triggered_at;
      NEW.first_triggered_at := COALESCE(OLD.first_triggered_at, OLD.triggered_at, now());
      NEW.occurrence_count := COALESCE(OLD.occurrence_count, 1);
    END IF;
  ELSIF COALESCE(OLD.resolved, false) = false THEN
    -- Transicao aberta -> resolvida.
    NEW.resolved_at := COALESCE(NEW.resolved_at, now());
    NEW.resolution_source := COALESCE(NEW.resolution_source, 'manual');
    IF NEW.resolution_source = 'automatic' THEN
      NEW.condition_active := false;
    ELSE
      NEW.condition_active := COALESCE(OLD.condition_active, true);
    END IF;
  END IF;

  RETURN NEW;
END;
$function$
;
