
-- Native MES rules preserve the existing thresholds; each sector owns its configuration.
CREATE TABLE IF NOT EXISTS public.mes_alert_rules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sector_id uuid NOT NULL REFERENCES public.sectors(id),
 native_key text,
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
 kind text NOT NULL CHECK (kind IN ('retention','special_piece','late_lot','blocked_lot','pending_rework','collection_error','stuck_collection','high_rejections','high_duplicates','pending_replacement')),
 stage text CHECK (stage IN ('cut','edge','drill','cnc','joinery','separation','other')),
 cell text NOT NULL DEFAULT '',
 threshold_minutes integer NOT NULL DEFAULT 0 CHECK (threshold_minutes BETWEEN 0 AND 525600),
 threshold_count integer NOT NULL DEFAULT 1 CHECK (threshold_count BETWEEN 1 AND 100000),
 window_minutes integer NOT NULL DEFAULT 60 CHECK (window_minutes BETWEEN 1 AND 1440),
 grace_days integer NOT NULL DEFAULT 0 CHECK (grace_days BETWEEN 0 AND 365),
 severity text NOT NULL DEFAULT 'warning' CHECK (severity IN ('info','warning','high','critical')),
 use_priority boolean NOT NULL DEFAULT false,
 active boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid DEFAULT auth.uid(),
 UNIQUE(sector_id,native_key),
 CHECK ((kind='retention' AND stage IS NOT NULL AND threshold_minutes>0) OR (kind<>'retention' AND stage IS NULL)),
 CHECK (kind<>'stuck_collection' OR threshold_minutes>0)
);
ALTER TABLE public.mes_alert_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mes_alert_rules FROM PUBLIC,anon;
GRANT SELECT,INSERT,UPDATE ON public.mes_alert_rules TO authenticated;
CREATE POLICY mes_rules_read ON public.mes_alert_rules FOR SELECT TO authenticated USING (
 sector_id=(SELECT private.ws_requested_sector()) AND private.sector_can_read(sector_id)
 AND EXISTS(SELECT 1 FROM public.profiles WHERE id=(SELECT auth.uid()) AND coalesce(active,true))
 AND (public.get_my_role()='admin' OR public.has_permission('view_mes_alerts') OR public.has_permission('resolve_mes_alerts'))
);
CREATE POLICY mes_rules_insert ON public.mes_alert_rules FOR INSERT TO authenticated WITH CHECK (
 sector_id=(SELECT private.ws_requested_sector()) AND private.sector_can_read(sector_id) AND public.get_my_role()='admin'
 AND EXISTS(SELECT 1 FROM public.profiles WHERE id=(SELECT auth.uid()) AND coalesce(active,true))
);
CREATE POLICY mes_rules_update ON public.mes_alert_rules FOR UPDATE TO authenticated USING (
 sector_id=(SELECT private.ws_requested_sector()) AND private.sector_can_read(sector_id) AND public.get_my_role()='admin'
 AND EXISTS(SELECT 1 FROM public.profiles WHERE id=(SELECT auth.uid()) AND coalesce(active,true))
) WITH CHECK (sector_id=(SELECT private.ws_requested_sector()) AND private.sector_can_read(sector_id) AND public.get_my_role()='admin');

CREATE OR REPLACE FUNCTION private.mes_rule_write_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('mes_alert_rules/'||NEW.sector_id::text));
 IF TG_OP='INSERT' THEN
   IF NEW.native_key IS NOT NULL AND current_user NOT IN ('postgres','supabase_admin') THEN RAISE EXCEPTION 'MES_NATIVE_RULE_IDENTITY_LOCKED'; END IF;
   NEW.revision:=1; NEW.created_at:=now(); NEW.created_by:=auth.uid();
 ELSE
   IF ROW(NEW.id,NEW.sector_id,NEW.native_key) IS DISTINCT FROM ROW(OLD.id,OLD.sector_id,OLD.native_key)
      OR (OLD.native_key IS NOT NULL AND ROW(NEW.kind,NEW.stage) IS DISTINCT FROM ROW(OLD.kind,OLD.stage)) THEN
     RAISE EXCEPTION 'MES_NATIVE_RULE_IDENTITY_LOCKED';
   END IF;
   NEW.revision:=OLD.revision+1; NEW.created_at:=OLD.created_at; NEW.created_by:=OLD.created_by;
 END IF;
 IF NEW.cell<>'' AND NOT EXISTS(SELECT 1 FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=NEW.sector_id AND c.name=NEW.cell AND c.active) THEN RAISE EXCEPTION 'MES_RULE_CELL_OUTSIDE_SECTOR'; END IF;
 NEW.updated_at:=now(); RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION private.mes_rule_write_guard() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER mes_rule_write_guard BEFORE INSERT OR UPDATE ON public.mes_alert_rules FOR EACH ROW EXECUTE FUNCTION private.mes_rule_write_guard();
CREATE TRIGGER mes_rule_audit AFTER INSERT OR UPDATE OR DELETE ON public.mes_alert_rules FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

CREATE OR REPLACE FUNCTION private.seed_mes_alert_rules(p_sector uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 INSERT INTO public.mes_alert_rules(sector_id,native_key,name,kind,stage,threshold_minutes,threshold_count,severity,use_priority)
 SELECT p_sector,k,n,t,s,m,c,v,p FROM (VALUES
 ('retention_cut','Peças paradas · Corte','retention','cut',240,1,'warning',false),
 ('retention_edge','Peças paradas · Bordo','retention','edge',480,1,'warning',false),
 ('retention_drill','Peças paradas · Furação','retention','drill',480,1,'warning',false),
 ('retention_cnc','Peças paradas · Usinagem CNC','retention','cnc',480,1,'warning',false),
 ('retention_joinery','Peças paradas · Marcenaria','retention','joinery',720,1,'warning',false),
 ('retention_separation','Peças paradas · Separação','retention','separation',720,1,'warning',false),
 ('retention_other','Peças paradas · Outras etapas','retention','other',720,1,'warning',false),
 ('special_piece','Peça especial aguardando baixa','special_piece',NULL,0,1,'warning',false),
 ('late_lot','Lote com entrega vencida','late_lot',NULL,0,1,'critical',false),
 ('blocked_lot','Lote bloqueado','blocked_lot',NULL,0,1,'critical',false),
 ('pending_rework','Retrabalho pendente','pending_rework',NULL,0,1,'warning',false),
 ('collection_error','Falha de coleta','collection_error',NULL,0,1,'warning',false),
 ('stuck_collection','Coleta sem finalizar','stuck_collection',NULL,15,1,'warning',false),
 ('high_rejections','Rejeições frequentes','high_rejections',NULL,0,5,'warning',false),
 ('high_duplicates','Leituras duplicadas frequentes','high_duplicates',NULL,0,10,'warning',false),
 ('pending_replacement','Reposição solicitada','pending_replacement',NULL,0,1,'high',true)
 ) AS defaults(k,n,t,s,m,c,v,p) ON CONFLICT(sector_id,native_key) DO NOTHING;
$$;
REVOKE ALL ON FUNCTION private.seed_mes_alert_rules(uuid) FROM PUBLIC,anon,authenticated,service_role;
SELECT private.seed_mes_alert_rules(id) FROM public.sectors;
CREATE OR REPLACE FUNCTION private.seed_sector_mes_alert_rules() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$ BEGIN PERFORM private.seed_mes_alert_rules(NEW.id); RETURN NEW; END; $$;
REVOKE ALL ON FUNCTION private.seed_sector_mes_alert_rules() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER seed_sector_mes_alert_rules AFTER INSERT ON public.sectors FOR EACH ROW EXECUTE FUNCTION private.seed_sector_mes_alert_rules();

CREATE OR REPLACE FUNCTION public.get_mes_alert_configuration_v1() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE rows_json jsonb; native_count integer;
BEGIN
 IF auth.uid() IS NULL OR private.ws_requested_sector() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND coalesce(active,true)) THEN RAISE EXCEPTION 'MES_RULE_CONFIGURATION_DENIED' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id),'[]'::jsonb),count(*) FILTER(WHERE native_key IS NOT NULL) INTO rows_json,native_count FROM public.mes_alert_rules r;
 RETURN jsonb_build_object('complete',native_count=16,'count',jsonb_array_length(rows_json),'rules',rows_json,'rules_version',md5(rows_json::text));
END; $$;
REVOKE ALL ON FUNCTION public.get_mes_alert_configuration_v1() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_mes_alert_configuration_v1() TO authenticated;

-- Preserve the audited reconciler, including its profile, sector, cell and manual-resolution checks.
DO $$ BEGIN IF md5(pg_get_functiondef('public.reconcile_mes_alerts(jsonb,text[])'::regprocedure))<>'62d137c53ac8fb5152356e52ab1bf0dc' THEN RAISE EXCEPTION 'MES_RECONCILER_DEFINITION_DRIFT'; END IF; END; $$;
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

CREATE OR REPLACE FUNCTION public.reconcile_mes_alerts(p_alerts jsonb,p_active_signatures text[]) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE config jsonb;
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtext('mes_alert_rules/'||private.ws_requested_sector()::text));
 config:=public.get_mes_alert_configuration_v1();
 IF NOT (config->>'complete')::boolean OR EXISTS(SELECT 1 FROM public.mes_alert_rules WHERE revision>1 OR native_key IS NULL) THEN RAISE EXCEPTION 'MES_RULE_CONFIGURATION_CHANGED_RELOAD'; END IF;
 RETURN private.reconcile_mes_alerts_config_core_v1(p_alerts,p_active_signatures);
END; $$;

CREATE OR REPLACE FUNCTION public.reconcile_mes_alert_config_batch_v1(p_alerts jsonb,p_active_signatures text[],p_complete boolean,p_rules_version text) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE config jsonb; a jsonb; v_rule public.mes_alert_rules; signatures text[]:=coalesce(p_active_signatures,ARRAY[]::text[]);
BEGIN
 PERFORM pg_advisory_xact_lock_shared(hashtext('mes_alert_rules/'||private.ws_requested_sector()::text));
 config:=public.get_mes_alert_configuration_v1();
 IF NOT (config->>'complete')::boolean OR config->>'rules_version' IS DISTINCT FROM p_rules_version THEN RAISE EXCEPTION 'MES_RULE_CONFIGURATION_CHANGED'; END IF;
 IF p_alerts IS NULL OR jsonb_typeof(p_alerts)<>'array' OR jsonb_array_length(p_alerts)>50 OR p_complete IS NULL THEN RAISE EXCEPTION 'MES_ALERT_BATCH_INVALID'; END IF;
 FOR a IN SELECT value FROM jsonb_array_elements(p_alerts) LOOP
   SELECT * INTO v_rule FROM public.mes_alert_rules WHERE id=(a->'metadata'->>'rule_id')::uuid AND active;
   IF NOT FOUND OR (CASE WHEN v_rule.kind='retention' THEN 'stuck_pieces_group' ELSE v_rule.kind END) IS DISTINCT FROM a->'metadata'->>'type'
     OR (v_rule.cell<>'' AND v_rule.cell IS DISTINCT FROM a->>'cell')
     OR (v_rule.native_key IS NULL AND right(a->>'signature',42) IS DISTINCT FROM ':rule:'||v_rule.id::text)
     OR a->>'severity' IS DISTINCT FROM (CASE WHEN v_rule.use_priority AND v_rule.kind='pending_replacement' AND a->'metadata'->>'priority'='critical' THEN 'critical' ELSE v_rule.severity END)
   THEN RAISE EXCEPTION 'MES_ALERT_RULE_MISMATCH'; END IF;
 END LOOP;
 SELECT signatures||coalesce(array_agg(l.signature),ARRAY[]::text[]) INTO signatures
 FROM public.alert_logs l WHERE l.source='mes_diagnostic' AND (
   NOT p_complete OR EXISTS(SELECT 1 FROM public.mes_alert_rules r WHERE NOT r.active AND (
    r.id::text=l.metadata->>'rule_id' OR (l.metadata->>'rule_id' IS NULL AND r.native_key=(
      CASE WHEN split_part(l.signature,':',1)='stuck_pieces_group' THEN 'retention_'||CASE
        WHEN public.normalize_production_name(coalesce(l.metadata->>'stage',l.cell)) IN ('maranello','sorrento','gallardos','puxadorescavagallardos','puxadorcavagallardos') THEN 'joinery'
        WHEN public.canonical_production_stage_name(coalesce(l.metadata->>'stage',l.cell)) IN ('cut','edge','drill','cnc','joinery','separation') THEN public.canonical_production_stage_name(coalesce(l.metadata->>'stage',l.cell)) ELSE 'other' END
      WHEN split_part(l.signature,':',1)='pending_special_piece' THEN 'special_piece'
      ELSE split_part(l.signature,':',1) END
    ))
   ))
 );
 RETURN private.reconcile_mes_alerts_config_core_v1(p_alerts,signatures);
END; $$;
REVOKE ALL ON FUNCTION public.reconcile_mes_alert_config_batch_v1(jsonb,text[],boolean,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_mes_alert_config_batch_v1(jsonb,text[],boolean,text) TO authenticated;
