-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260823142520 / nome persist_mes_alert_resolution_and_critical_audit. Registro histórico: NÃO reaplicar.

-- AC.PROD2: persistencia da resolucao de alertas MES e auditoria critica.
--
-- Regras do ciclo de vida:
-- 1. Uma resolucao manual permanece resolvida enquanto a mesma condicao estiver ativa.
-- 2. Quando a condicao deixa de existir, condition_active passa para false.
-- 3. Somente uma deteccao posterior a essa normalizacao cria uma nova ocorrencia.
-- 4. A resolucao manual e a identificacao do usuario sao gravadas na mesma transacao.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_alert_action_history_user_created
  ON public.alert_action_history (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_alert_action_history_action_created
  ON public.alert_action_history (action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_system_audit_logs_user_action_created
  ON public.system_audit_logs (user_id, action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_system_audit_logs_entity_created
  ON public.system_audit_logs (entity, created_at DESC);

-- O historico de alertas e append-only. Os registros sao criados pelos gatilhos
-- SECURITY DEFINER, nunca diretamente pelo navegador.
DROP POLICY IF EXISTS alert_action_history_insert ON public.alert_action_history;
DROP POLICY IF EXISTS alert_action_history_read ON public.alert_action_history;
DROP POLICY IF EXISTS alert_action_history_authorized_read ON public.alert_action_history;
DROP POLICY IF EXISTS alert_action_history_auditor_read ON public.alert_action_history;
CREATE POLICY alert_action_history_auditor_read ON public.alert_action_history
  FOR SELECT TO authenticated
  USING (
    public.get_my_role() IN ('admin', 'manager', 'supervisor')
    OR public.has_permission('view_mes_alerts')
    OR public.has_permission('manage_automations')
    OR public.has_permission('view_audit_logs')
  );
REVOKE INSERT, UPDATE, DELETE ON public.alert_action_history FROM authenticated, anon;

-- Impede que um cliente autenticado atribua um log a outro usuario. Mantem os
-- helpers atuais do aplicativo funcionando para o proprio usuario autenticado.
DROP POLICY IF EXISTS audit_insert_all_auth ON public.system_audit_logs;
DROP POLICY IF EXISTS audit_insert_own_auth ON public.system_audit_logs;
CREATE POLICY audit_insert_own_auth ON public.system_audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS audit_select_admin_manager ON public.system_audit_logs;
DROP POLICY IF EXISTS audit_select_authorized ON public.system_audit_logs;
CREATE POLICY audit_select_authorized ON public.system_audit_logs
  FOR SELECT TO authenticated
  USING (
    public.get_my_role() IN ('admin', 'manager')
    OR public.has_permission('view_audit_logs')
  );

DROP POLICY IF EXISTS profiles_auditor_read ON public.profiles;
CREATE POLICY profiles_auditor_read ON public.profiles
  FOR SELECT TO authenticated
  USING (
    public.get_my_role() IN ('admin', 'manager')
    OR public.has_permission('view_audit_logs')
  );

-- Logs de auditoria nao podem ser alterados ou removidos pela aplicacao.
DROP POLICY IF EXISTS audit_no_delete_no_update ON public.system_audit_logs;
REVOKE UPDATE, DELETE ON public.system_audit_logs FROM authenticated, anon;

-- Toda mudanca de estado do alerta passa pelas RPCs auditadas abaixo.
REVOKE INSERT, UPDATE, DELETE ON public.alert_logs FROM authenticated, anon;

CREATE OR REPLACE FUNCTION public.handle_alert_logs_before()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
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
$$;

CREATE OR REPLACE FUNCTION public.handle_alert_logs_after()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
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
$$;

CREATE OR REPLACE FUNCTION public.resolve_mes_alert(
  p_alert_id uuid,
  p_resolution_note text
)
RETURNS public.alert_logs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
DECLARE
  v_alert public.alert_logs;
  v_user_id uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_note text := NULLIF(btrim(COALESCE(p_resolution_note, '')), '');
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuario nao autenticado.' USING ERRCODE = '42501';
  END IF;

  SELECT *
    INTO v_profile
    FROM public.profiles
   WHERE id = v_user_id
     AND COALESCE(active, true) = true;

  IF NOT FOUND OR v_profile.role NOT IN ('admin', 'manager', 'supervisor', 'operator') THEN
    RAISE EXCEPTION 'Permissao insuficiente para resolver alertas.' USING ERRCODE = '42501';
  END IF;

  IF v_note IS NULL OR char_length(v_note) < 5 THEN
    RAISE EXCEPTION 'Informe uma justificativa de resolucao com pelo menos 5 caracteres.'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
    INTO v_alert
    FROM public.alert_logs
   WHERE id = p_alert_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Alerta com ID % nao localizado.', p_alert_id USING ERRCODE = 'P0012';
  END IF;

  -- Idempotencia: cliques repetidos ou respostas concorrentes nao duplicam auditoria.
  IF COALESCE(v_alert.resolved, false) = true THEN
    RETURN v_alert;
  END IF;

  UPDATE public.alert_logs
     SET resolved = true,
         resolved_at = now(),
         resolved_by = v_user_id,
         resolution_source = 'manual',
         resolution_note = v_note,
         updated_at = now()
   WHERE id = p_alert_id
   RETURNING * INTO v_alert;

  INSERT INTO public.system_audit_logs (
    user_id,
    user_name,
    user_email,
    user_role,
    action,
    entity,
    entity_id,
    entity_label,
    page,
    route,
    method,
    old_value,
    new_value,
    metadata,
    success,
    created_at
  ) VALUES (
    v_user_id,
    COALESCE(NULLIF(v_profile.name, ''), v_profile.email),
    v_profile.email,
    v_profile.role,
    'alert_resolve',
    'mes_alert',
    v_alert.id::text,
    concat_ws(' - ', NULLIF(v_alert.cell, ''), NULLIF(v_alert.message, '')),
    '/alertas-mes',
    'resolve_mes_alert',
    'rpc',
    jsonb_build_object(
      'resolved', false,
      'condition_active', v_alert.condition_active
    ),
    jsonb_build_object(
      'resolved', true,
      'resolved_at', v_alert.resolved_at,
      'resolved_by', v_user_id,
      'resolution_note', v_note
    ),
    jsonb_build_object(
      'critical_action', true,
      'signature', v_alert.signature,
      'cell', v_alert.cell,
      'severity', v_alert.severity,
      'source', v_alert.source,
      'occurrence_count', v_alert.occurrence_count,
      'alert_metadata', COALESCE(v_alert.metadata, '{}'::jsonb)
    ),
    true,
    now()
  );

  RETURN v_alert;
END;
$$;

CREATE OR REPLACE FUNCTION public.reconcile_mes_alerts(
  p_alerts jsonb,
  p_active_signatures text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, extensions
AS $$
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
      FROM public.profiles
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
$$;

REVOKE ALL ON FUNCTION public.resolve_mes_alert(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_mes_alert(uuid, text) TO authenticated;

REVOKE ALL ON FUNCTION public.reconcile_mes_alerts(jsonb, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reconcile_mes_alerts(jsonb, text[]) TO authenticated;

COMMIT;
