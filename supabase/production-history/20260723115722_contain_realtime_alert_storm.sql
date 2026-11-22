-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260723115722 / nome contain_realtime_alert_storm. Registro histórico: NÃO reaplicar.

-- AC.Prod: contenção da tempestade de alertas/Reatime

-- Alertas passam a ser consultados por polling controlado, não por broadcast global.
ALTER PUBLICATION supabase_realtime DROP TABLE public.alert_logs;

-- Índices para as consultas operacionais da central e do histórico.
CREATE INDEX IF NOT EXISTS idx_alert_logs_active_triggered_at
  ON public.alert_logs (triggered_at DESC)
  WHERE resolved IS FALSE OR resolved IS NULL;

CREATE INDEX IF NOT EXISTS idx_alert_action_history_created_at
  ON public.alert_action_history (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_alert_action_history_user_id
  ON public.alert_action_history (user_id);

-- Reconciliador idempotente: não executa UPDATE quando o conteúdo do alerta
-- permanece igual, evitando triggers, histórico e mensagens desnecessárias.
CREATE OR REPLACE FUNCTION public.reconcile_mes_alerts(
  p_alerts jsonb,
  p_active_signatures text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_alert jsonb;
  v_signature text;
  v_cell text;
  v_message text;
  v_severity text;
  v_metadata jsonb;
  v_processed_count integer := 0;
  v_changed_count integer := 0;
  v_resolved_count integer := 0;
  v_now timestamptz := now();
  v_user_id uuid;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = v_user_id
      AND role IN ('admin', 'manager', 'supervisor')
  ) THEN
    RAISE EXCEPTION 'Permissão insuficiente para rodar diagnóstico.' USING ERRCODE = '42501';
  END IF;

  FOR v_alert IN
    SELECT value FROM jsonb_array_elements(COALESCE(p_alerts, '[]'::jsonb))
  LOOP
    v_signature := v_alert->>'signature';
    v_cell := v_alert->>'cell';
    v_message := v_alert->>'message';
    v_severity := COALESCE(v_alert->>'severity', 'warning');
    v_metadata := COALESCE(v_alert->'metadata', '{}'::jsonb);

    IF NULLIF(trim(v_signature), '') IS NULL THEN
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
      triggered_at,
      date
    )
    VALUES (
      v_signature,
      v_cell,
      v_message,
      v_severity,
      v_metadata,
      'mes_diagnostic',
      false,
      v_now,
      v_now::date
    )
    ON CONFLICT (signature) DO UPDATE
    SET cell = EXCLUDED.cell,
        message = EXCLUDED.message,
        severity = EXCLUDED.severity,
        metadata = EXCLUDED.metadata,
        resolved = false
    WHERE public.alert_logs.cell IS DISTINCT FROM EXCLUDED.cell
       OR public.alert_logs.message IS DISTINCT FROM EXCLUDED.message
       OR public.alert_logs.severity IS DISTINCT FROM EXCLUDED.severity
       OR public.alert_logs.metadata IS DISTINCT FROM EXCLUDED.metadata
       OR public.alert_logs.resolved IS TRUE
       OR public.alert_logs.condition_active IS FALSE;

    v_processed_count := v_processed_count + 1;
    IF FOUND THEN
      v_changed_count := v_changed_count + 1;
    END IF;
  END LOOP;

  UPDATE public.alert_logs
  SET resolved = true,
      resolved_at = v_now,
      resolution_source = 'automatic',
      resolution_note = 'Normalizado automaticamente no diagnóstico.',
      condition_active = false,
      updated_at = v_now
  WHERE source = 'mes_diagnostic'
    AND resolved IS FALSE
    AND NOT (signature = ANY(COALESCE(p_active_signatures, ARRAY[]::text[])));

  GET DIAGNOSTICS v_resolved_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'success', true,
    'processed_count', v_processed_count,
    'changed_count', v_changed_count,
    'resolved_count', v_resolved_count
  );
END;
$function$;
