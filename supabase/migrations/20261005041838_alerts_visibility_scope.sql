BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $guard$ BEGIN
 IF md5(pg_get_functiondef('public.reconcile_mes_alerts(jsonb,text[])'::regprocedure)) <> '37c5e5701423ce30ddf314f08225803e' THEN
  RAISE EXCEPTION 'ALERT_RECONCILE_SOURCE_CHANGED';
 END IF;
END $guard$;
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
$function$
;

-- Recover only provable lineage for existing alerts. No alert text, production
-- facts, statuses, permissions or policies are changed. Unknown/conflicting
-- lineage stays hidden. A deleted import may be ignored only when all other
-- extant origins are owned by one active sector.
WITH orphan AS MATERIALIZED (
 SELECT a.* FROM public.alert_logs a
 WHERE NOT EXISTS (SELECT 1 FROM private.ws_ownership o
   WHERE o.relation_name='alert_logs' AND o.resource_id=a.id::text)
), refs AS (
 SELECT a.id,r.relation_name,r.resource_id FROM orphan a CROSS JOIN LATERAL (
  SELECT 'promob_import_batches'::text relation_name,a.metadata->>'general_lot_id' resource_id
  UNION ALL SELECT 'promob_import_batches',a.metadata->>'pcp_import_batch_id'
  UNION ALL SELECT 'production_lots',a.metadata->>'lot_id'
  UNION ALL SELECT 'production_lots',a.metadata->>'client_lot_id'
  UNION ALL SELECT 'production_pieces',a.metadata->>'piece_id'
  UNION ALL SELECT 'production_pieces',a.metadata->>'original_piece_id'
  UNION ALL SELECT 'replacement_orders',a.metadata->>'replacement_order_id'
  UNION ALL SELECT 'rework_orders',a.metadata->>'rework_order_id'
  UNION ALL SELECT 'production_collection_events',a.metadata->>'event_id'
  UNION ALL SELECT 'production_pieces',jsonb_array_elements_text(
    CASE WHEN jsonb_typeof(a.metadata->'piece_ids')='array' THEN a.metadata->'piece_ids' ELSE '[]'::jsonb END)
 ) r WHERE nullif(r.resource_id,'') IS NOT NULL
), linked AS (
 SELECT r.*,o.sector_id,
   o.sector_id IS NOT NULL OR r.relation_name='promob_import_batches'
     AND NOT EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id::text=r.resource_id) AS accounted
 FROM refs r LEFT JOIN private.ws_ownership o USING(relation_name,resource_id)
), agreed AS (
 SELECT id,min(sector_id::text)::uuid sector_id FROM linked GROUP BY id
 HAVING bool_and(accounted) AND count(DISTINCT sector_id)=1
)
INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
SELECT 'alert_logs',g.id::text,g.sector_id,'lineage'
FROM agreed g JOIN orphan a USING(id) JOIN public.sectors s ON s.id=g.sector_id AND s.active
WHERE NOT EXISTS(SELECT 1 FROM unnest(private.ws_candidate_sectors('alert_logs',to_jsonb(a))) c WHERE c<>g.sector_id)
ON CONFLICT DO NOTHING;

COMMIT;

