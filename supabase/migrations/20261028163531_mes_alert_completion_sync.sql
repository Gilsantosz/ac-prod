-- Background reconciliation only: ingestion/automatic completion writes acquire
-- no new triggers, scans or locks. Process a bounded page of existing alerts.
CREATE TABLE IF NOT EXISTS private.mes_alert_completion_sync_state_v1 (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  last_alert_id uuid,
  checked_at timestamptz
);
ALTER TABLE private.mes_alert_completion_sync_state_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.mes_alert_completion_sync_state_v1 FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO private.mes_alert_completion_sync_state_v1(singleton) VALUES(true) ON CONFLICT DO NOTHING;

CREATE INDEX IF NOT EXISTS alert_logs_completion_sync_v1_idx ON public.alert_logs(id)
WHERE source='mes_diagnostic' AND resolved=false
  AND split_part(signature,':',1) IN ('stuck_pieces_group','pending_special_piece','pending_replacement','late_lot','blocked_lot');

CREATE OR REPLACE FUNCTION private.reconcile_mes_completion_alerts_v1(p_limit integer DEFAULT 250)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog
SET statement_timeout='8s'
AS $function$
DECLARE
  a public.alert_logs%ROWTYPE; position_id uuid; last_id uuid; selected_sector uuid;
  ids uuid[]; remaining uuid[]; known integer; family text; stage text; target text;
  group_lot_id uuid; group_batch_id uuid;
  p public.production_pieces%ROWTYPE; r public.replacement_orders%ROWTYPE; l public.production_lots%ROWTYPE;
  scanned integer:=0; resolved_count integer:=0; updated_count integer:=0; should_resolve boolean;
BEGIN
  IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION 'MES_ALERT_SYNC_INVALID_LIMIT'; END IF;
  IF NOT pg_try_advisory_xact_lock(hashtextextended('mes-alert-completion-sync-v1',0)) THEN
    RETURN jsonb_build_object('scanned',0,'resolved',0,'updated',0,'busy',true);
  END IF;
  SELECT last_alert_id INTO position_id FROM private.mes_alert_completion_sync_state_v1 WHERE singleton FOR UPDATE;
  IF NOT EXISTS(SELECT 1 FROM public.alert_logs WHERE source='mes_diagnostic' AND resolved=false
    AND split_part(signature,':',1) IN ('stuck_pieces_group','pending_special_piece','pending_replacement','late_lot','blocked_lot')
    AND (position_id IS NULL OR id>position_id)) THEN position_id:=NULL; END IF;
  FOR a IN SELECT * FROM public.alert_logs WHERE source='mes_diagnostic' AND resolved=false
    AND split_part(signature,':',1) IN ('stuck_pieces_group','pending_special_piece','pending_replacement','late_lot','blocked_lot')
    AND (position_id IS NULL OR id>position_id) ORDER BY id LIMIT p_limit FOR UPDATE SKIP LOCKED
  LOOP
    scanned:=scanned+1; last_id:=a.id; should_resolve:=false;
    SELECT sector_id INTO selected_sector FROM private.ws_ownership WHERE relation_name='alert_logs' AND resource_id=a.id::text;
    IF selected_sector IS NULL THEN CONTINUE; END IF;
    family:=split_part(a.signature,':',1);
    IF family='stuck_pieces_group' THEN
      IF jsonb_typeof(a.metadata->'piece_ids') IS DISTINCT FROM 'array' THEN CONTINUE; END IF;
      IF jsonb_array_length(a.metadata->'piece_ids')=0 THEN CONTINUE; END IF;
      IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(a.metadata->'piece_ids') x WHERE x !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN CONTINUE; END IF;
      SELECT array_agg(DISTINCT x::uuid ORDER BY x::uuid) INTO ids FROM jsonb_array_elements_text(a.metadata->'piece_ids') x;
      IF cardinality(ids)>20000 THEN CONTINUE; END IF;
      stage:=coalesce(nullif(a.metadata->>'stage',''),split_part(a.signature,':',4));
      IF nullif(stage,'') IS NULL THEN CONTINUE; END IF;
      SELECT count(piece.id),coalesce(array_agg(piece.id ORDER BY piece.id) FILTER(WHERE piece.is_active IS DISTINCT FROM false
        AND coalesce(piece.status,'') NOT IN('completed','shipped','cancelled','replaced')
        AND (piece.current_stage IS NULL OR lower(piece.current_stage)=lower(stage))),'{}'::uuid[])
      INTO known,remaining FROM unnest(ids) k LEFT JOIN public.production_pieces piece ON piece.id=k
        AND EXISTS(SELECT 1 FROM private.ws_ownership own WHERE own.relation_name='production_pieces' AND own.resource_id=piece.id::text AND own.sector_id=selected_sector);
      -- Missing/foreign references never count as evidence of completion.
      IF known<>cardinality(ids) THEN CONTINUE; END IF;
      should_resolve:=cardinality(remaining)=0;
      IF should_resolve THEN
        -- A group may have received new members since its last full diagnostic.
        -- Confirm that its canonical lot/batch/stage is empty before closing it;
        -- the existing lot/stage indexes bound this check to the affected group.
        -- Avulso/legacy references remain for the full diagnostic to reconcile.
        IF coalesce(a.metadata->>'client_lot_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          OR coalesce(a.metadata->>'general_lot_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN CONTINUE; END IF;
        group_lot_id:=(a.metadata->>'client_lot_id')::uuid;
        group_batch_id:=(a.metadata->>'general_lot_id')::uuid;
        IF NOT EXISTS(SELECT 1 FROM public.production_lots lot JOIN private.ws_ownership own
          ON own.relation_name='production_lots' AND own.resource_id=lot.id::text AND own.sector_id=selected_sector
          WHERE lot.id=group_lot_id) THEN CONTINUE; END IF;
        IF EXISTS(SELECT 1 FROM public.production_pieces piece JOIN public.production_lots lot ON lot.id=piece.lot_id
          WHERE piece.lot_id=group_lot_id AND coalesce(piece.pcp_import_batch_id,lot.pcp_import_batch_id)=group_batch_id
          AND piece.current_stage=stage AND piece.is_active IS DISTINCT FROM false
          AND coalesce(piece.status,'') NOT IN('completed','shipped','cancelled','replaced')
          AND EXISTS(SELECT 1 FROM private.ws_ownership own WHERE own.relation_name='production_pieces'
            AND own.resource_id=piece.id::text AND own.sector_id=selected_sector)) THEN CONTINUE; END IF;
      END IF;
      IF NOT should_resolve AND cardinality(remaining)<cardinality(ids) THEN
        UPDATE public.alert_logs SET metadata=coalesce(a.metadata,'{}'::jsonb)||jsonb_build_object(
          'original_piece_ids',coalesce(a.metadata->'original_piece_ids',a.metadata->'piece_ids'),
          'piece_ids',to_jsonb(remaining),'piece_count',cardinality(remaining),'count',cardinality(remaining),'completion_synced_at',now()),
          message=regexp_replace(a.message,'[0-9]+ peça\(s\) retida\(s\)',cardinality(remaining)::text||' peça(s) retida(s)'),updated_at=now()
        WHERE id=a.id;
        updated_count:=updated_count+1;
      END IF;
    ELSIF family='pending_special_piece' THEN
      target:=a.metadata->>'piece_id';
      IF target !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR target IS NULL THEN CONTINUE; END IF;
      SELECT piece.* INTO p FROM public.production_pieces piece JOIN private.ws_ownership own
        ON own.relation_name='production_pieces' AND own.resource_id=piece.id::text AND own.sector_id=selected_sector WHERE piece.id=target::uuid;
      IF NOT FOUND THEN CONTINUE; END IF;
      should_resolve:=p.is_active=false OR p.status IN('completed','shipped','cancelled','replaced') OR p.manual_joinery=false;
    ELSIF family='pending_replacement' THEN
      target:=a.metadata->>'replacement_order_id';
      IF target !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR target IS NULL THEN CONTINUE; END IF;
      SELECT replacement.* INTO r FROM public.replacement_orders replacement JOIN private.ws_ownership own
        ON own.relation_name='replacement_orders' AND own.resource_id=replacement.id::text AND own.sector_id=selected_sector WHERE replacement.id=target::uuid;
      IF NOT FOUND THEN CONTINUE; END IF;
      should_resolve:=r.status IN('completed','cancelled');
    ELSE
      target:=coalesce(a.metadata->>'lot_id',a.metadata->>'client_lot_id');
      IF target !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR target IS NULL THEN CONTINUE; END IF;
      SELECT lot.* INTO l FROM public.production_lots lot JOIN private.ws_ownership own
        ON own.relation_name='production_lots' AND own.resource_id=lot.id::text AND own.sector_id=selected_sector WHERE lot.id=target::uuid;
      IF NOT FOUND THEN CONTINUE; END IF;
      should_resolve:=l.status IN('completed','shipped','cancelled') OR family='blocked_lot' AND l.status<>'blocked';
    END IF;
    IF should_resolve THEN
      UPDATE public.alert_logs SET resolved=true,condition_active=false,resolved_at=now(),resolved_by=NULL,
        resolution_source='automatic',resolution_note='Condição encerrada após baixa automática ou atualização da produção.',updated_at=now() WHERE id=a.id;
      resolved_count:=resolved_count+1;
    END IF;
  END LOOP;
  UPDATE private.mes_alert_completion_sync_state_v1 SET last_alert_id=last_id,checked_at=now() WHERE singleton;
  RETURN jsonb_build_object('scanned',scanned,'resolved',resolved_count,'updated',updated_count,'busy',false);
END;
$function$;
REVOKE ALL ON FUNCTION private.reconcile_mes_completion_alerts_v1(integer) FROM PUBLIC,anon,authenticated,service_role;

-- Existing pg_cron infrastructure; no browser must stay open for a completion
-- to normalize an existing MES condition. New alerts keep their existing rules.
SELECT cron.schedule('mes-alert-completion-sync-v1','* * * * *','SET statement_timeout=''8s''; SET lock_timeout=''1s''; SELECT private.reconcile_mes_completion_alerts_v1(250);');
