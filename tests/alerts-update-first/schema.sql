-- Esquema mínimo, descartável, para provar a migração
-- 20261204120000_alerts_counters_update_first_v1 num PostgreSQL local.
--
-- O que é cópia fiel de produção (conferida por md5 de prosrc em run.sh):
--   private.ws_guard_write, public.handle_alert_logs_before/after,
--   private.enqueue_production_refresh_v1 e as duas funções alteradas
--   (definições VIVAS de 04/12/2026, não a cópia antiga do repositório).
-- O que é dublê: as funções auxiliares de escopo de setor (ws_requested_sector,
--   ws_matches, ws_candidate_sectors, sector_can_read...), auth.uid()/role() e o
--   gatilho de revisão de consulta. Os dublês só decidem "quem pode" de forma
--   determinística; as colunas, índices, gatilhos e a gravação de posse são os
--   de produção.
-- Gerado a partir das definições vivas; não edite as funções à mão.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS private;
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE SCHEMA IF NOT EXISTS sector_workspace;

-- Contexto da requisição, como o PostgREST entrega (GUCs de sessão).
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.role', true), '') $$;
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.sector', true), '')::uuid $$;

CREATE TABLE public.profiles (id uuid PRIMARY KEY, active boolean);
CREATE VIEW sector_workspace.profiles AS SELECT id, active FROM public.profiles;
CREATE TABLE public.cells (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, active boolean DEFAULT true);
CREATE TABLE public.sector_cells (sector_id uuid NOT NULL, cell_id uuid NOT NULL REFERENCES public.cells (id));
CREATE TABLE public.production_lots (id uuid PRIMARY KEY);

-- Dublês das funções de escopo.
CREATE FUNCTION private.assert_sector_global_read() RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
CREATE FUNCTION public.has_permission(p text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public.current_profile_has_global_cell_access() RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public.profile_can_access_cell(p text) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public.normalize_production_name(p text) RETURNS text LANGUAGE sql IMMUTABLE
AS $$ SELECT lower(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')) $$;
CREATE FUNCTION public.canonical_production_stage_name(p text) RETURNS text LANGUAGE sql IMMUTABLE
AS $$ SELECT CASE
  WHEN lower(coalesce(p, '')) ~ 'borda|coladeira' THEN 'edge'
  WHEN lower(coalesce(p, '')) ~ 'corte' THEN 'cut'
  WHEN lower(coalesce(p, '')) ~ 'furac' THEN 'drill'
  ELSE lower(coalesce(p, '')) END $$;
CREATE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
CREATE FUNCTION private.sector_is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION private.sector_can_read(p uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT p IS NOT NULL $$;
CREATE FUNCTION private.ws_infer_sector(p_relation text, p_body jsonb) RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE FUNCTION private.ws_candidate_sectors(p_relation text, p_body jsonb) RETURNS uuid[] LANGUAGE sql STABLE
AS $$ SELECT coalesce(array_agg(DISTINCT sc.sector_id), ARRAY[]::uuid[])
        FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id = c.id
       WHERE c.name = coalesce(p_body->>'cell', p_body->>'cell_name') $$;

-- Posse por setor: mesma estrutura e índices de produção.
CREATE TABLE private.ws_ownership (
  relation_name text NOT NULL,
  resource_id text NOT NULL,
  sector_id uuid NOT NULL,
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (relation_name, resource_id)
);
CREATE INDEX ws_ownership_sector_idx ON private.ws_ownership USING btree (sector_id, relation_name, resource_id);
CREATE INDEX ws_ownership_alert_logs_ios_idx ON private.ws_ownership USING btree (resource_id, relation_name) INCLUDE (sector_id) WHERE (relation_name = 'alert_logs'::text);
CREATE INDEX ws_ownership_lots_ios_idx ON private.ws_ownership USING btree (resource_id, relation_name) INCLUDE (sector_id) WHERE (relation_name = 'production_lots'::text);
CREATE INDEX ws_ownership_pieces_cover_idx ON private.ws_ownership USING btree (resource_id) INCLUDE (sector_id) WHERE (relation_name = 'production_pieces'::text);
CREATE INDEX ws_ownership_pieces_ios_idx ON private.ws_ownership USING btree (resource_id, relation_name) INCLUDE (sector_id) WHERE (relation_name = 'production_pieces'::text);

-- Gatilhos de instrução de ws_ownership (em produção: track_consultation_revision_v2).
CREATE FUNCTION private.track_consultation_revision_v2() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$;
CREATE TRIGGER consultation_revision_delete_v2 AFTER DELETE ON private.ws_ownership REFERENCING OLD TABLE AS consultation_old_rows FOR EACH STATEMENT EXECUTE FUNCTION private.track_consultation_revision_v2();
CREATE TRIGGER consultation_revision_insert_v2 AFTER INSERT ON private.ws_ownership REFERENCING NEW TABLE AS consultation_new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.track_consultation_revision_v2();
CREATE TRIGGER consultation_revision_update_v2 AFTER UPDATE ON private.ws_ownership REFERENCING OLD TABLE AS consultation_old_rows NEW TABLE AS consultation_new_rows FOR EACH STATEMENT EXECUTE FUNCTION private.track_consultation_revision_v2();

CREATE TABLE private.ws_edges (relation_name text, parent_relation text, column_name text);
CREATE TABLE private.production_refresh_config_v1 (id boolean PRIMARY KEY DEFAULT true CHECK (id), enabled boolean NOT NULL DEFAULT false);
INSERT INTO private.production_refresh_config_v1 (id, enabled) VALUES (true, false);
CREATE TABLE private.production_refresh_dirty_v1 (sector_id uuid, relation_name text);

CREATE FUNCTION private.ws_matches(p_relation text, p_body jsonb) RETURNS boolean LANGUAGE sql STABLE
AS $$ SELECT coalesce((SELECT o.sector_id = private.ws_requested_sector()
                         FROM private.ws_ownership o
                        WHERE o.relation_name = p_relation AND o.resource_id = p_body->>'id'), true) $$;

-- public.alert_logs: colunas, defaults e índices de produção.
CREATE TABLE public.alert_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  rule_id uuid,
  message text NOT NULL,
  triggered_at timestamptz NOT NULL DEFAULT now(),
  resolved boolean DEFAULT false,
  resolved_by uuid,
  cell text,
  severity text DEFAULT 'warning'::text,
  resolved_at timestamptz,
  metadata jsonb DEFAULT '{}'::jsonb,
  date date,
  signature text,
  source text DEFAULT 'mes_diagnostic'::text,
  condition_active boolean DEFAULT true,
  first_triggered_at timestamptz DEFAULT now(),
  last_detected_at timestamptz DEFAULT now(),
  occurrence_count integer DEFAULT 1,
  resolution_source text,
  resolution_note text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  created_by uuid
);
CREATE UNIQUE INDEX alert_logs_pkey ON public.alert_logs USING btree (id);
ALTER TABLE public.alert_logs ADD CONSTRAINT alert_logs_pkey PRIMARY KEY USING INDEX alert_logs_pkey;
CREATE INDEX idx_alert_logs_resolved ON public.alert_logs USING btree (resolved);
CREATE INDEX idx_alert_logs_cell ON public.alert_logs USING btree (cell);
CREATE INDEX idx_alert_logs_triggered ON public.alert_logs USING btree (triggered_at DESC);
CREATE INDEX idx_alert_logs_active_triggered_at ON public.alert_logs USING btree (triggered_at DESC) WHERE ((resolved IS FALSE) OR (resolved IS NULL));
CREATE UNIQUE INDEX alert_logs_signature_key ON public.alert_logs USING btree (signature);
CREATE INDEX idx_alert_logs_resolved_by ON public.alert_logs USING btree (resolved_by) WHERE (resolved_by IS NOT NULL);
CREATE INDEX alert_logs_completion_sync_v1_idx ON public.alert_logs USING btree (id) WHERE ((source = 'mes_diagnostic'::text) AND (resolved = false) AND (split_part(signature, ':'::text, 1) = ANY (ARRAY['stuck_pieces_group'::text, 'pending_special_piece'::text, 'pending_replacement'::text, 'late_lot'::text, 'blocked_lot'::text])));
CREATE INDEX idx_alert_logs_rule_id ON public.alert_logs USING btree (rule_id) WHERE (rule_id IS NOT NULL);

CREATE TABLE public.alert_action_history (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  alert_id uuid,
  action text,
  user_id uuid,
  note text,
  metadata jsonb,
  created_at timestamptz DEFAULT now()
);

-- public.production_realtime_counters e fila de deltas: colunas e índices de produção.
CREATE TABLE public.production_realtime_counters (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  date date NOT NULL DEFAULT ((now() AT TIME ZONE 'America/Sao_Paulo'::text))::date,
  lot_id uuid,
  lot_code text,
  load_number text,
  order_number text,
  customer_name text,
  environment_name text,
  cell_name text NOT NULL,
  machine_id uuid,
  machine_name text,
  metric_unit text,
  metric_unit_label text,
  planned_quantity numeric DEFAULT 0,
  approved_quantity numeric DEFAULT 0,
  rejected_quantity numeric DEFAULT 0,
  blocked_quantity numeric DEFAULT 0,
  pending_quantity numeric DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_realtime_counters_lot_id ON public.production_realtime_counters USING btree (lot_id) WHERE (lot_id IS NOT NULL);
CREATE INDEX idx_realtime_counters_machine_id ON public.production_realtime_counters USING btree (machine_id) WHERE (machine_id IS NOT NULL);
CREATE UNIQUE INDEX uq_production_realtime_counters ON public.production_realtime_counters USING btree (date, COALESCE(lot_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(load_number, ''::text), COALESCE(order_number, ''::text), COALESCE(environment_name, ''::text), cell_name, COALESCE(machine_id, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE TABLE private.production_realtime_counter_deltas_v1 (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  date date NOT NULL,
  lot_id uuid,
  lot_code text,
  load_number text,
  order_number text,
  customer_name text,
  environment_name text,
  cell_name text NOT NULL,
  machine_id uuid,
  machine_name text,
  metric_unit text,
  metric_unit_label text,
  planned_delta numeric NOT NULL DEFAULT 0,
  approved_delta numeric NOT NULL DEFAULT 0,
  rejected_delta numeric NOT NULL DEFAULT 0,
  blocked_delta numeric NOT NULL DEFAULT 0,
  pending_delta numeric NOT NULL DEFAULT 0,
  sector_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Cópia fiel de produção: private.ws_guard_write (md5 de prosrc 0d0b05ab87f3c9d3109ab72733b616be).
CREATE OR REPLACE FUNCTION private.ws_guard_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE selected uuid:=private.ws_requested_sector(); body jsonb; assigned uuid; inferred uuid; edge record; parent_sector uuid; candidate_sectors uuid[];
BEGIN
 IF TG_TABLE_NAME='profiles' THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
 body:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 SELECT sector_id INTO assigned FROM private.ws_ownership WHERE relation_name=(TG_TABLE_NAME::text COLLATE pg_catalog."default") AND resource_id=body->>'id';
 IF TG_OP='DELETE' THEN
   IF NOT private.ws_matches((TG_TABLE_NAME::text COLLATE pg_catalog."default"),body) THEN RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501'; END IF;
   -- Root metadata is retained for audit/history instead of cascading industrial facts.
   RETURN OLD;
 END IF;
 candidate_sectors:=private.ws_candidate_sectors((TG_TABLE_NAME::text COLLATE pg_catalog."default"),body);
 inferred:=CASE WHEN cardinality(candidate_sectors)=1 THEN candidate_sectors[1] END;
 IF auth.role()='authenticated' THEN
   IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=private.file_job_actor_v1() AND active IS TRUE)
      OR NOT (selected IS NULL AND private.sector_is_admin()
        OR selected IS NULL AND TG_TABLE_NAME IN('cells','operators') AND private.ws_matches((TG_TABLE_NAME::text COLLATE pg_catalog."default"),body)
        OR TG_TABLE_NAME='workday_calendar' AND assigned IS NULL AND nullif(btrim(body->>'cell'),'') IS NULL AND private.ws_matches((TG_TABLE_NAME::text COLLATE pg_catalog."default"),body)
        OR coalesce(assigned,inferred,selected) IS NOT NULL AND private.sector_can_read(coalesce(assigned,inferred,selected))) THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
   IF TG_OP='UPDATE' AND NOT private.ws_matches((TG_TABLE_NAME::text COLLATE pg_catalog."default"),to_jsonb(OLD)) THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
   IF EXISTS(SELECT 1 FROM unnest(candidate_sectors) x WHERE NOT private.sector_can_read(x)) THEN
     RAISE EXCEPTION 'WORKSPACE_PARENT_DENIED' USING errcode='42501';
   END IF;
   IF cardinality(candidate_sectors)>1
      OR assigned IS NOT NULL AND EXISTS(SELECT 1 FROM unnest(candidate_sectors) x WHERE x<>assigned) THEN
     RAISE EXCEPTION 'WORKSPACE_CONFLICTING_LINEAGE' USING errcode='42501';
   END IF;
   IF selected IS NULL AND NOT private.sector_is_admin() THEN
     FOR edge IN SELECT * FROM private.ws_edges WHERE relation_name=(TG_TABLE_NAME::text COLLATE pg_catalog."default") LOOP
       SELECT sector_id INTO parent_sector FROM private.ws_ownership
         WHERE relation_name=edge.parent_relation AND resource_id=body->>edge.column_name;
       IF parent_sector IS NULL AND nullif(body->>edge.column_name,'') IS NOT NULL AND edge.parent_relation NOT IN('cells','production_machines') THEN
         RAISE EXCEPTION 'WORKSPACE_PARENT_UNASSIGNED' USING errcode='42501';
       END IF;
     END LOOP;
   END IF;
 END IF;
 IF selected IS NOT NULL THEN
   IF EXISTS(SELECT 1 FROM unnest(candidate_sectors) x WHERE x<>selected) THEN
     RAISE EXCEPTION 'WORKSPACE_CONFLICTING_LINEAGE' USING errcode='42501';
   END IF;
   IF assigned IS NOT NULL AND assigned<>selected OR inferred IS NOT NULL AND inferred<>selected THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
   -- Check each known parent individually; conflicting parents cannot collapse to NULL then pass.
   FOR edge IN SELECT * FROM private.ws_edges WHERE relation_name=(TG_TABLE_NAME::text COLLATE pg_catalog."default") LOOP
     SELECT sector_id INTO parent_sector FROM private.ws_ownership
       WHERE relation_name=edge.parent_relation AND resource_id=body->>edge.column_name;
     IF parent_sector IS NOT NULL AND parent_sector<>selected THEN RAISE EXCEPTION 'WORKSPACE_PARENT_DENIED' USING errcode='42501'; END IF;
     IF parent_sector IS NULL AND nullif(body->>edge.column_name,'') IS NOT NULL AND edge.parent_relation NOT IN('cells','production_machines') THEN
       RAISE EXCEPTION 'WORKSPACE_PARENT_UNASSIGNED' USING errcode='42501';
     END IF;
   END LOOP;
   IF TG_OP='UPDATE' AND NOT private.ws_matches((TG_TABLE_NAME::text COLLATE pg_catalog."default"),to_jsonb(OLD)) THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
 END IF;
 IF TG_TABLE_NAME='production_stage_readings' AND private.file_job_actor_v1() IS NOT NULL AND auth.role()<>'service_role'
     AND (inferred IS NULL OR NOT private.sector_can_read(inferred)) THEN
   RAISE EXCEPTION 'WORKSPACE_READING_SCOPE_REQUIRED' USING errcode='42501';
 END IF;
 IF body->>'id' IS NOT NULL AND coalesce(assigned,inferred,selected) IS NOT NULL AND TG_TABLE_NAME NOT IN('cells','operators')
    AND NOT (TG_TABLE_NAME='workday_calendar' AND assigned IS NULL AND nullif(btrim(body->>'cell'),'') IS NULL AND nullif(body->>'sector_id','') IS NULL) THEN
   INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
   VALUES(TG_TABLE_NAME,body->>'id',coalesce(assigned,inferred,selected),CASE WHEN selected IS NULL THEN 'linked' ELSE 'request' END)
   ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END; $function$;

-- Cópia fiel de produção: gatilhos de alert_logs e de atualização de painel.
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
$function$;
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
$function$;
CREATE OR REPLACE FUNCTION private.enqueue_production_refresh_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE row_data jsonb;assigned uuid;active boolean;
BEGIN
 IF current_setting('acprod.collection_v3_decision',true)='on'
  OR current_setting('acprod.collection_v3_projection_cache',true)='on'
  OR to_regclass('pg_temp.collection_v3_projection_input') IS NOT NULL THEN RETURN NULL; END IF;
 SELECT enabled INTO active FROM private.production_refresh_config_v1 WHERE id;
 IF active IS DISTINCT FROM true THEN RETURN NULL; END IF;
 row_data:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 SELECT sector_id INTO assigned FROM private.ws_ownership WHERE relation_name=TG_TABLE_NAME::text AND resource_id=row_data->>'id';
 assigned:=coalesce(assigned,private.ws_infer_sector(TG_TABLE_NAME,row_data));
 INSERT INTO private.production_refresh_dirty_v1(sector_id,relation_name) VALUES(assigned,TG_TABLE_NAME);
 RETURN NULL;
END; $function$;

-- Definições VIVAS anteriores à migração (as que ela substitui).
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

-- Gatilhos de produção (mesmos nomes, momentos e ordem alfabética).
CREATE TRIGGER trg_alert_logs_after AFTER INSERT OR UPDATE ON public.alert_logs FOR EACH ROW EXECUTE FUNCTION public.handle_alert_logs_after();
CREATE TRIGGER trg_alert_logs_before BEFORE INSERT OR UPDATE ON public.alert_logs FOR EACH ROW EXECUTE FUNCTION public.handle_alert_logs_before();
CREATE TRIGGER ws_sector_write_guard BEFORE INSERT OR DELETE OR UPDATE ON public.alert_logs FOR EACH ROW EXECUTE FUNCTION private.ws_guard_write();
CREATE TRIGGER zz_production_refresh_v1 AFTER INSERT OR DELETE OR UPDATE ON public.alert_logs FOR EACH ROW EXECUTE FUNCTION private.enqueue_production_refresh_v1();
CREATE TRIGGER ws_sector_write_guard BEFORE INSERT OR DELETE OR UPDATE ON public.production_realtime_counters FOR EACH ROW EXECUTE FUNCTION private.ws_guard_write();
CREATE TRIGGER zz_production_refresh_v1 AFTER INSERT OR DELETE OR UPDATE ON public.production_realtime_counters FOR EACH ROW EXECUTE FUNCTION private.enqueue_production_refresh_v1();

-- Permissões de produção: conciliador executável por authenticated; a descarga so pelo dono.
REVOKE ALL ON FUNCTION private.reconcile_mes_alerts_config_core_v1(jsonb,text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.reconcile_mes_alerts_config_core_v1(jsonb,text[]) TO authenticated;
REVOKE ALL ON FUNCTION private.flush_production_realtime_counter_deltas_v1(integer) FROM PUBLIC;
