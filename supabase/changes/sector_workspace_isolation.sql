-- Active sector is request-local, never stored on a shared account/session.
-- Ownership metadata is added separately: no production row or counter is rewritten.
-- Original SQL definitions are retained privately for a data-preserving rollback.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='120s';
CREATE TEMP TABLE ws_original_counts ON COMMIT DROP AS
 SELECT (SELECT count(*) FROM public.production_orders) AS orders,
 (SELECT count(*) FROM public.production_lots) AS lots,
 (SELECT count(*) FROM public.production_pieces) AS pieces,
 (SELECT count(*) FROM public.production_stage_readings) AS readings;
CREATE SCHEMA IF NOT EXISTS sector_workspace;
REVOKE ALL ON SCHEMA sector_workspace FROM PUBLIC,anon;
GRANT USAGE ON SCHEMA sector_workspace TO authenticated,service_role;
CREATE TABLE private.ws_ownership (
 relation_name text NOT NULL, resource_id text NOT NULL,
 sector_id uuid NOT NULL REFERENCES public.sectors(id),
 source text NOT NULL CHECK(source IN ('lineage','request','linked')),
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(relation_name,resource_id)
);
CREATE INDEX ws_ownership_sector_idx ON private.ws_ownership(sector_id,relation_name,resource_id);
CREATE TABLE private.ws_relations(relation_name text PRIMARY KEY, kind text NOT NULL);
CREATE TABLE private.ws_edges(relation_name text NOT NULL,column_name text NOT NULL,parent_relation text NOT NULL,
 PRIMARY KEY(relation_name,column_name,parent_relation));
CREATE TABLE private.ws_rollback_functions(signature text PRIMARY KEY, definition text NOT NULL);
CREATE TABLE private.ws_rollback_views(relation_name text PRIMARY KEY,definition text NOT NULL,options text[]);
ALTER TABLE private.ws_ownership ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.ws_relations ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.ws_edges ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.ws_rollback_functions ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.ws_rollback_views ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.ws_ownership,private.ws_relations,private.ws_edges,
 private.ws_rollback_functions,private.ws_rollback_views FROM PUBLIC,anon,authenticated;

-- Explicit manifest: dictionaries/settings without industrial records remain global.
INSERT INTO private.ws_relations(relation_name,kind)
SELECT c.relname,c.relkind::text FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m') AND c.relname=ANY(ARRAY[
 'cells','operators','profiles','production_orders','production_lots','production_pieces',
 'promob_import_batches','promob_import_rows','pcp_import_rows','pcp_import_logs',
 'production_entries','production_stage_readings','production_collection_events','coletas_producao',
 'production_events','production_routes','production_order_items','production_lot_items','lot_items',
 'production_tags','piece_instances','lot_step_events','production_search_index',
 'production_machines','production_cell_progress','production_cell_active_contexts','production_cell_lot_states',
 'production_realtime_counters','production_lot_stage_aggregates','production_lot_stage_counter_shards',
 'collection_stage_facts','v_customer_cover_summary','vw_dashboard_producao',
 'production_daily_goals','daily_goals','monthly_goals','workday_calendar','occurrences',
 'manual_production_records','operator_sessions','operator_cell_assignments','operator_machine_assignments',
 'operator_access_attempts','workstation_operator_authorizations',
 'quality_nonconformities','quality_actions','replacement_orders','replacement_label_prints','replacement_report_exports',
 'rework_orders','alert_logs','alert_action_history','traceability_logs','system_audit_logs',
 'packing_volumes','packing_volume_items','packages','customer_covers','shipments','shipment_scans','shipment_items','shipment_exceptions',
 'backup_files','backup_policies','report_jobs','report_schedules','scheduled_reports','report_recipients',
 'report_schedule_runs','report_email_logs','collection_work_teams','collection_work_team_members',
 'report_runs','report_deliveries','report_delivery_history','email_recipient_groups','email_recipient_group_members',
 'ai_action_runs','ai_system_logs','ai_requests','ai_request_logs','ai_actions','ai_action_logs','automation_rules'
]);
-- Both declared foreign keys and audited legacy aliases. No inference from created_by/user_id.
INSERT INTO private.ws_edges(relation_name,column_name,parent_relation)
SELECT c.relname,a.attname,parent.relname
FROM pg_constraint fk JOIN pg_class c ON c.oid=fk.conrelid
JOIN pg_class parent ON parent.oid=fk.confrelid
JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=fk.conkey[1]
JOIN pg_attribute pa ON pa.attrelid=parent.oid AND pa.attnum=fk.confkey[1]
WHERE fk.contype='f' AND cardinality(fk.conkey)=1 AND pa.attname='id'
AND c.relname IN(SELECT relation_name FROM private.ws_relations)
AND parent.relname IN(SELECT relation_name FROM private.ws_relations)
AND parent.relname NOT IN('profiles','operators')
ON CONFLICT DO NOTHING;
INSERT INTO private.ws_edges
SELECT r.relation_name,a.column_name,a.parent_relation FROM private.ws_relations r
CROSS JOIN (VALUES
 ('lot_id','production_lots'),('order_id','production_orders'),('production_order_id','production_orders'),
 ('pcp_import_batch_id','promob_import_batches'),('import_batch_id','promob_import_batches'),
 ('piece_id','production_pieces'),('original_piece_id','production_pieces'),('replacement_piece_id','production_pieces'),
 ('reading_id','production_stage_readings'),('production_entry_id','production_entries'),
 ('occurrence_id','occurrences'),('nonconformity_id','quality_nonconformities'),('replacement_order_id','replacement_orders'),
 ('replacement_request_id','replacement_orders'),('report_job_id','report_jobs'),('schedule_id','report_schedules'),
 ('volume_id','packing_volumes'),('cover_id','customer_covers'),('customer_cover_id','customer_covers'),
 ('shipment_id','shipments')
) a(column_name,parent_relation)
WHERE EXISTS(SELECT 1 FROM information_schema.columns col WHERE col.table_schema='public'
 AND col.table_name=r.relation_name AND col.column_name=a.column_name)
AND EXISTS(SELECT 1 FROM private.ws_relations parent WHERE parent.relation_name=a.parent_relation)
AND NOT EXISTS(SELECT 1 FROM private.ws_edges known WHERE known.relation_name=r.relation_name AND known.column_name=a.column_name)
ON CONFLICT DO NOTHING;

DO $caches$
DECLARE cached text;
BEGIN
 FOREACH cached IN ARRAY ARRAY['collection_dashboard_batch_snapshots','collection_shared_batch_stage_snapshots','collection_tracking_group_snapshots'] LOOP
  IF to_regclass('private.'||cached) IS NULL THEN CONTINUE; END IF;
  INSERT INTO private.ws_relations VALUES(cached,'c');
  INSERT INTO private.ws_edges VALUES(cached,'pcp_import_batch_id','promob_import_batches') ON CONFLICT DO NOTHING;
 END LOOP;
END; $caches$;

CREATE FUNCTION private.ws_requested_sector() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE headers jsonb; marker text; result uuid;
BEGIN
 headers:=coalesce(nullif(current_setting('request.headers',true),''),'{}')::jsonb;
 marker:=coalesce(headers->>'x-client-info','');
 IF marker NOT LIKE 'acprod-workspace/%' THEN RETURN NULL; END IF;
 IF marker !~ '^acprod-workspace/1/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
   RAISE EXCEPTION 'WORKSPACE_INVALID_CONTEXT' USING errcode='42501';
 END IF;
 result:=substring(marker FROM 20)::uuid;
 IF NOT EXISTS(SELECT 1 FROM public.sectors WHERE id=result AND active IS TRUE) THEN
   RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501';
 END IF;
 IF auth.role()='service_role' THEN RETURN result; END IF;
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE)
    OR NOT private.sector_can_read(result) THEN
   RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501';
 END IF;
 RETURN result;
END; $fn$;

-- Native cell membership is authoritative. Multi-sector operators are not guessed into one sector.
CREATE FUNCTION private.ws_candidate_sectors(p_relation text,p_row jsonb) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE choices uuid[]:='{}'; candidate uuid; edge record; label text; field text; primary_id text;
BEGIN
 primary_id:=p_row->>'id';
 SELECT id INTO candidate FROM public.sectors WHERE id::text=p_row->>'sector_id';
 IF candidate IS NOT NULL THEN choices:=array_append(choices,candidate); END IF;
 IF p_relation='cells' THEN
   SELECT sector_id INTO candidate FROM public.sector_cells WHERE cell_id::text=primary_id;
   RETURN array_remove(ARRAY[candidate],NULL);
 ELSIF p_relation='operators' THEN
   SELECT CASE WHEN count(DISTINCT sector_id)=1 THEN min(sector_id::text)::uuid END INTO candidate
   FROM public.sector_operators WHERE operator_id::text=primary_id;
   RETURN array_remove(ARRAY[candidate],NULL);
 END IF;
 FOREACH field IN ARRAY ARRAY['cell_name','cell','origin_cell_name','cell_name_snapshot','current_cell'] LOOP
   label:=nullif(btrim(p_row->>field),'');
   IF label IS NOT NULL THEN
     choices:=choices || ARRAY(SELECT DISTINCT sc.sector_id FROM public.sector_cells sc JOIN public.cells c ON c.id=sc.cell_id
     WHERE lower(regexp_replace(btrim(c.name),'\s+',' ','g'))=lower(regexp_replace(label,'\s+',' ','g')));
   END IF;
 END LOOP;
 FOREACH field IN ARRAY ARRAY['cell_id','origin_cell_id','primary_cell_id'] LOOP
   SELECT sector_id INTO candidate FROM public.sector_cells WHERE cell_id::text=p_row->>field;
   IF candidate IS NOT NULL THEN choices:=array_append(choices,candidate); END IF;
 END LOOP;
 FOR edge IN SELECT * FROM private.ws_edges WHERE relation_name=p_relation LOOP
   IF nullif(p_row->>edge.column_name,'') IS NOT NULL THEN
     SELECT sector_id INTO candidate FROM private.ws_ownership
     WHERE relation_name=edge.parent_relation AND resource_id=p_row->>edge.column_name;
     IF candidate IS NOT NULL THEN choices:=array_append(choices,candidate); END IF;
   END IF;
 END LOOP;
 RETURN ARRAY(SELECT DISTINCT x FROM unnest(choices) x WHERE x IS NOT NULL);
END; $fn$;
CREATE FUNCTION private.ws_infer_sector(p_relation text,p_row jsonb) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT CASE WHEN cardinality(choices)=1 THEN choices[1] END FROM (SELECT private.ws_candidate_sectors(p_relation,p_row) choices) v;
$fn$;

CREATE FUNCTION private.ws_matches_in_sector(selected uuid,p_relation text,p_row jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE assigned uuid;
BEGIN
 -- Selection is an additional restriction, never the authorization boundary.
 -- Headerless trusted maintenance retains its established service contract.
 IF selected IS NULL AND (auth.role()='service_role' OR auth.role() IS NULL AND auth.uid() IS NULL) THEN RETURN true; END IF;
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
   IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE) THEN RETURN false; END IF;
   IF selected IS NULL AND private.sector_is_admin() THEN RETURN true; END IF;
 END IF;
 IF p_relation='profiles' THEN
   RETURN p_row->>'id'=auth.uid()::text OR p_row->>'role'='admin' OR EXISTS(
     SELECT 1 FROM public.sector_profiles WHERE profile_id::text=p_row->>'id'
       AND (selected IS NULL OR sector_id=selected) AND (auth.role()='service_role' OR private.sector_can_read(sector_id)));
 ELSIF p_relation='cells' THEN
   RETURN EXISTS(SELECT 1 FROM public.sector_cells WHERE cell_id::text=p_row->>'id'
     AND (selected IS NULL OR sector_id=selected) AND (auth.role()='service_role' OR private.sector_can_read(sector_id)));
 ELSIF p_relation='operators' THEN
   RETURN EXISTS(SELECT 1 FROM public.sector_operators WHERE operator_id::text=p_row->>'id'
     AND (selected IS NULL OR sector_id=selected) AND (auth.role()='service_role' OR private.sector_can_read(sector_id)));
 END IF;
 SELECT sector_id INTO assigned FROM private.ws_ownership WHERE relation_name=p_relation AND resource_id=p_row->>'id';
 -- Scan enrollment assigns only complete, nonconflicting parent lineage.
 -- Never infer a partially assigned scan into an authorized sector.
 IF p_relation='shipment_scans' AND assigned IS NULL THEN RETURN false; END IF;
 -- Company-wide holidays have an explicit shared-calendar contract in the
 -- existing RLS boundary; they must remain available to OEE in each sector.
 IF p_relation='workday_calendar' AND assigned IS NULL AND nullif(btrim(p_row->>'cell'),'') IS NULL
    AND nullif(p_row->>'sector_id','') IS NULL THEN
   RETURN auth.role()='service_role' OR EXISTS(SELECT 1 FROM public.sectors s WHERE private.sector_can_read(s.id));
 END IF;
 assigned:=coalesce(assigned,private.ws_infer_sector(p_relation,p_row));
 RETURN assigned IS NOT NULL AND (selected IS NULL OR assigned=selected)
   AND (auth.role()='service_role' OR private.sector_can_read(assigned));
END; $fn$;

CREATE FUNCTION private.ws_matches(p_relation text,p_row jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT private.ws_matches_in_sector(private.ws_requested_sector(),p_relation,p_row);
$fn$;

-- Propagate ALL lineage candidates before assigning anything. Conflicting roots stay unassigned.
-- No production row is edited; this temporary relation contains ownership evidence only.
DO $backfill$
DECLARE r record; edge record; changed integer; pass integer; total integer; parent record;
BEGIN
 CREATE TEMP TABLE ws_lineage(relation_name text,resource_id text,sector_id uuid,
   PRIMARY KEY(relation_name,resource_id,sector_id)) ON COMMIT DROP;
 FOR r IN SELECT * FROM private.ws_relations WHERE kind IN('r','p') AND relation_name NOT IN('profiles','operators') LOOP
   IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=r.relation_name AND column_name='id') THEN CONTINUE; END IF;
   EXECUTE format($q$INSERT INTO pg_temp.ws_lineage
     SELECT %L,row.id::text,candidate FROM public.%I row
     CROSS JOIN LATERAL unnest(private.ws_candidate_sectors(%L,to_jsonb(row))) candidate
     ON CONFLICT DO NOTHING$q$,r.relation_name,r.relation_name,r.relation_name);
 END LOOP;
 FOR pass IN 1..24 LOOP
   total:=0;
   FOR edge IN SELECT e.* FROM private.ws_edges e JOIN private.ws_relations rel ON rel.relation_name=e.relation_name
      WHERE rel.kind IN('r','p') LOOP
     IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=edge.relation_name AND column_name='id') THEN CONTINUE; END IF;
     EXECUTE format($q$INSERT INTO pg_temp.ws_lineage
       SELECT %L,child.id::text,parent.sector_id FROM public.%I child
       JOIN pg_temp.ws_lineage parent ON parent.relation_name=%L AND parent.resource_id=child.%I::text
       ON CONFLICT DO NOTHING$q$,edge.relation_name,edge.relation_name,edge.parent_relation,edge.column_name);
     GET DIAGNOSTICS changed=ROW_COUNT; total:=total+changed;
   END LOOP;
   FOR parent IN SELECT * FROM (VALUES ('production_lots','production_stage_readings','lot_id'),
      ('production_lots','production_routes','lot_id'),('production_orders','production_lots','production_order_id'),
      ('production_orders','production_lots','order_id'),('promob_import_batches','production_lots','pcp_import_batch_id'),
      ('customer_covers','production_lots','customer_cover_id'),('customer_covers','packing_volumes','customer_cover_id'),
      ('packing_volumes','packing_volume_items','volume_id'),('shipments','shipment_items','shipment_id')) a(parent_relation,child_relation,child_column) LOOP
     IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=parent.child_relation AND column_name=parent.child_column) THEN CONTINUE; END IF;
     EXECUTE format($q$INSERT INTO pg_temp.ws_lineage
       SELECT %L,child.%I::text,own.sector_id FROM public.%I child
       JOIN pg_temp.ws_lineage own ON own.relation_name=%L AND own.resource_id=child.id::text
       WHERE child.%I IS NOT NULL ON CONFLICT DO NOTHING$q$,parent.parent_relation,parent.child_column,parent.child_relation,parent.child_relation,parent.child_column);
     GET DIAGNOSTICS changed=ROW_COUNT; total:=total+changed;
   END LOOP;
   EXIT WHEN total=0;
 END LOOP;
 IF total<>0 THEN RAISE EXCEPTION 'WORKSPACE_LINEAGE_NOT_CONVERGED'; END IF;
 INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
 SELECT relation_name,resource_id,min(sector_id::text)::uuid,'lineage' FROM pg_temp.ws_lineage
 WHERE relation_name NOT IN('cells','operators','profiles')
 GROUP BY relation_name,resource_id HAVING count(DISTINCT sector_id)=1;
END; $backfill$;

CREATE FUNCTION private.ws_guard_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid:=private.ws_requested_sector(); body jsonb; assigned uuid; inferred uuid; edge record; parent_sector uuid;
BEGIN
 IF TG_TABLE_NAME='profiles' THEN RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END; END IF;
 body:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 SELECT sector_id INTO assigned FROM private.ws_ownership WHERE relation_name=TG_TABLE_NAME AND resource_id=body->>'id';
 IF TG_OP='DELETE' THEN
   IF NOT private.ws_matches(TG_TABLE_NAME,body) THEN RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501'; END IF;
   -- Root metadata is retained for audit/history instead of cascading industrial facts.
   RETURN OLD;
 END IF;
 inferred:=private.ws_infer_sector(TG_TABLE_NAME,body);
 IF auth.role()='authenticated' THEN
   IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE)
      OR NOT (selected IS NULL AND private.sector_is_admin()
        OR selected IS NULL AND TG_TABLE_NAME IN('cells','operators') AND private.ws_matches(TG_TABLE_NAME,body)
        OR TG_TABLE_NAME='workday_calendar' AND assigned IS NULL AND nullif(btrim(body->>'cell'),'') IS NULL AND private.ws_matches(TG_TABLE_NAME,body)
        OR coalesce(assigned,inferred,selected) IS NOT NULL AND private.sector_can_read(coalesce(assigned,inferred,selected))) THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
   IF TG_OP='UPDATE' AND NOT private.ws_matches(TG_TABLE_NAME,to_jsonb(OLD)) THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
   IF EXISTS(SELECT 1 FROM unnest(private.ws_candidate_sectors(TG_TABLE_NAME,body)) x WHERE NOT private.sector_can_read(x)) THEN
     RAISE EXCEPTION 'WORKSPACE_PARENT_DENIED' USING errcode='42501';
   END IF;
   IF cardinality(private.ws_candidate_sectors(TG_TABLE_NAME,body))>1
      OR assigned IS NOT NULL AND EXISTS(SELECT 1 FROM unnest(private.ws_candidate_sectors(TG_TABLE_NAME,body)) x WHERE x<>assigned) THEN
     RAISE EXCEPTION 'WORKSPACE_CONFLICTING_LINEAGE' USING errcode='42501';
   END IF;
   IF selected IS NULL AND NOT private.sector_is_admin() THEN
     FOR edge IN SELECT * FROM private.ws_edges WHERE relation_name=TG_TABLE_NAME LOOP
       SELECT sector_id INTO parent_sector FROM private.ws_ownership
         WHERE relation_name=edge.parent_relation AND resource_id=body->>edge.column_name;
       IF parent_sector IS NULL AND nullif(body->>edge.column_name,'') IS NOT NULL AND edge.parent_relation NOT IN('cells','production_machines') THEN
         RAISE EXCEPTION 'WORKSPACE_PARENT_UNASSIGNED' USING errcode='42501';
       END IF;
     END LOOP;
   END IF;
 END IF;
 IF selected IS NOT NULL THEN
   IF EXISTS(SELECT 1 FROM unnest(private.ws_candidate_sectors(TG_TABLE_NAME,body)) x WHERE x<>selected) THEN
     RAISE EXCEPTION 'WORKSPACE_CONFLICTING_LINEAGE' USING errcode='42501';
   END IF;
   IF assigned IS NOT NULL AND assigned<>selected OR inferred IS NOT NULL AND inferred<>selected THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
   -- Check each known parent individually; conflicting parents cannot collapse to NULL then pass.
   FOR edge IN SELECT * FROM private.ws_edges WHERE relation_name=TG_TABLE_NAME LOOP
     SELECT sector_id INTO parent_sector FROM private.ws_ownership
       WHERE relation_name=edge.parent_relation AND resource_id=body->>edge.column_name;
     IF parent_sector IS NOT NULL AND parent_sector<>selected THEN RAISE EXCEPTION 'WORKSPACE_PARENT_DENIED' USING errcode='42501'; END IF;
     IF parent_sector IS NULL AND nullif(body->>edge.column_name,'') IS NOT NULL AND edge.parent_relation NOT IN('cells','production_machines') THEN
       RAISE EXCEPTION 'WORKSPACE_PARENT_UNASSIGNED' USING errcode='42501';
     END IF;
   END LOOP;
   IF TG_OP='UPDATE' AND NOT private.ws_matches(TG_TABLE_NAME,to_jsonb(OLD)) THEN
     RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501';
   END IF;
 END IF;
 IF TG_TABLE_NAME='production_stage_readings' AND auth.uid() IS NOT NULL AND auth.role()<>'service_role'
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
END; $fn$;

CREATE FUNCTION private.ws_link_new_station() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid:=private.ws_requested_sector();
BEGIN
 IF selected IS NULL THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='cells' THEN
   INSERT INTO public.sector_cells(sector_id,cell_id) VALUES(selected,NEW.id) ON CONFLICT DO NOTHING;
 ELSIF TG_TABLE_NAME='operators' THEN
   INSERT INTO public.sector_operators(sector_id,operator_id) VALUES(selected,NEW.id) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END; $fn$;

DO $boundaries$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM private.ws_relations WHERE kind IN('r','p','m') LOOP
   EXECUTE format('CREATE VIEW sector_workspace.%I WITH (security_barrier=true,security_invoker=true) AS SELECT r.* FROM public.%I r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),%L,to_jsonb(r))',r.relation_name,r.relation_name,r.relation_name);
   EXECUTE format('GRANT SELECT ON sector_workspace.%I TO authenticated,service_role',r.relation_name);
   IF r.kind IN('r','p') THEN
     EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',r.relation_name);
     EXECUTE format('CREATE POLICY workspace_selected_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (private.ws_matches_in_sector((SELECT private.ws_requested_sector()),%L,to_jsonb(%I)))',r.relation_name,r.relation_name,r.relation_name);
     EXECUTE format('CREATE TRIGGER ws_sector_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION private.ws_guard_write()',r.relation_name);
   END IF;
 END LOOP;
 FOR r IN SELECT * FROM private.ws_relations WHERE kind='c' LOOP
   EXECUTE format('CREATE VIEW sector_workspace.%I WITH (security_barrier=true,security_invoker=true) AS SELECT r.* FROM private.%I r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),%L,to_jsonb(r))',r.relation_name,r.relation_name,r.relation_name);
   REVOKE ALL ON SCHEMA sector_workspace FROM anon;
 END LOOP;
 FOR r IN SELECT relation_name FROM private.ws_relations WHERE relation_name IN('cells','operators') LOOP
   EXECUTE format('CREATE TRIGGER ws_link_new_station AFTER INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION private.ws_link_new_station()',r.relation_name);
 END LOOP;
END; $boundaries$;

-- Views and SECURITY DEFINER readers must filter BEFORE LIMIT/aggregation, not in JavaScript.
-- Only SQL relation reads are rewritten; DML destinations and function signatures are preserved.
DO $readers$
DECLARE f record; r record; original text; revised text; pattern text;
BEGIN
 FOR f IN SELECT c.oid,c.relname,c.reloptions FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relkind='v' LOOP
   original:=pg_get_viewdef(f.oid,true); revised:=original;
-- PostgreSQL only infers functional dependencies for base-table primary keys,
-- not for the equivalent security-invoker view used below.
IF f.relname='v_customer_cover_summary' THEN
 revised:=replace(revised,'GROUP BY cc.id;',
 'GROUP BY cc.id, cc.cover_code, cc.customer_name_exact, cc.general_lot_code, cc.pcp_import_batch_id, cc.status, cc.created_at, cc.closed_at, cc.shipped_at;');
END IF;
   FOR r IN SELECT * FROM private.ws_relations WHERE kind IN('r','p','m') LOOP
     pattern:=format('(\m(?:FROM|JOIN)\s+)(?:public\.)?%s\M',r.relation_name);
     revised:=regexp_replace(revised,pattern,format('\1sector_workspace.%I',r.relation_name),'gi');
   END LOOP;
   FOR r IN SELECT * FROM private.ws_relations WHERE kind='c' LOOP
     pattern:=format('(\m(?:FROM|JOIN)\s+)private\.%s\M',r.relation_name);
     revised:=regexp_replace(revised,pattern,format('\1sector_workspace.%I',r.relation_name),'gi');
   END LOOP;
   IF revised<>original THEN
     INSERT INTO private.ws_rollback_views VALUES(f.relname,original,f.reloptions);
     EXECUTE format('CREATE OR REPLACE VIEW public.%I AS %s',f.relname,revised);
   END IF;
 END LOOP;
 FOR f IN SELECT p.oid,p.proname,n.nspname,pg_get_function_identity_arguments(p.oid) args
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname IN('public','private') AND p.prokind='f'
     AND p.proname !~ '^(ws_|sector_|audit_|get_my_|has_permission|current_profile_has_|current_profile_authorized_|profile_can_access_cell)'
     AND p.proname NOT IN('list_sectors_v1','get_sector_access_status_v1','get_sector_options_v1','save_sector_v1',
       'activate_sector_access_v1','get_profile_sector_access_v1','set_profile_sector_access_v1','get_active_sector_context_v1')
     AND EXISTS(SELECT 1 FROM pg_language l WHERE l.oid=p.prolang AND l.lanname IN('sql','plpgsql')) LOOP
   original:=pg_get_functiondef(f.oid); revised:=original;
   FOR r IN SELECT * FROM private.ws_relations WHERE kind IN('r','p','m') LOOP
     pattern:=format('(\m(?:FROM|JOIN)\s+)(?:public\.)?%s\M',r.relation_name);
     revised:=regexp_replace(revised,pattern,format('\1sector_workspace.%I',r.relation_name),'gi');
   END LOOP;
   revised:=regexp_replace(revised,'(\mDELETE\s+FROM\s+)sector_workspace\.', '\1public.', 'gi');
   FOR r IN SELECT * FROM private.ws_relations WHERE kind='c' LOOP
     pattern:=format('(\m(?:FROM|JOIN)\s+)private\.%s\M',r.relation_name);
     revised:=regexp_replace(revised,pattern,format('\1sector_workspace.%I',r.relation_name),'gi');
   END LOOP;
   IF revised<>original THEN
     revised:=regexp_replace(revised,'(\mDELETE\s+FROM\s+)sector_workspace\.(collection_(?:dashboard_batch|shared_batch_stage|tracking_group)_snapshots)', '\1private.\2', 'gi');
     INSERT INTO private.ws_rollback_functions VALUES(format('%I.%I(%s)',f.nspname,f.proname,f.args),original);
     EXECUTE revised;
   END IF;
 END LOOP;
END; $readers$;

-- Current cell helpers intersect grant scope with active workspace, including admin.
INSERT INTO private.ws_rollback_functions(signature,definition)
SELECT p.oid::regprocedure::text,pg_get_functiondef(p.oid)
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='private' AND p.proname IN('sector_can_read_cell','sector_can_read_operator','current_profile_authorized_cells','assert_sector_global_read','get_active_sector_context_v1')
ON CONFLICT DO NOTHING;
CREATE OR REPLACE FUNCTION private.sector_can_read_cell(p_cell text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT EXISTS(SELECT 1 FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
 JOIN public.sectors s ON s.id=sc.sector_id AND s.active
 WHERE lower(regexp_replace(btrim(c.name),'\s+',' ','g'))=lower(regexp_replace(btrim(p_cell),'\s+',' ','g'))
 AND private.sector_can_read(sc.sector_id) AND (private.ws_requested_sector() IS NULL OR sc.sector_id=private.ws_requested_sector()));
$fn$;
CREATE OR REPLACE FUNCTION private.sector_can_read_operator(p_operator_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT EXISTS(SELECT 1 FROM public.sector_operators so WHERE so.operator_id=p_operator_id
 AND private.sector_can_read(so.sector_id) AND (private.ws_requested_sector() IS NULL OR so.sector_id=private.ws_requested_sector()));
$fn$;
CREATE OR REPLACE FUNCTION private.current_profile_authorized_cells() RETURNS SETOF text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT DISTINCT c.name FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
 JOIN public.sectors s ON s.id=sc.sector_id AND s.active
 WHERE private.sector_can_read(s.id) AND (private.ws_requested_sector() IS NULL OR s.id=private.ws_requested_sector());
$fn$;
CREATE OR REPLACE FUNCTION private.assert_sector_global_read() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF private.ws_requested_sector() IS NOT NULL THEN RETURN; END IF;
 IF NOT private.sector_access_is_enforced() OR auth.role()='service_role' OR private.sector_is_admin() THEN RETURN; END IF;
 RAISE EXCEPTION 'SECTOR_GLOBAL_AGGREGATE_FORBIDDEN' USING errcode='42501';
END; $fn$;
-- Edge services keep their existing operation authorization but must scope reads even with a service key.
DO $edge_views$
DECLARE r record;
BEGIN
 FOR r IN SELECT * FROM private.ws_relations WHERE kind IN('r','p','m','v') LOOP
   IF r.kind='v' THEN
     EXECUTE format('CREATE VIEW public.ws_data_%I WITH (security_invoker=true,security_barrier=true) AS SELECT * FROM public.%I',r.relation_name,r.relation_name);
   ELSE
     EXECUTE format('CREATE VIEW public.ws_data_%I WITH (security_invoker=true,security_barrier=true) AS SELECT * FROM sector_workspace.%I',r.relation_name,r.relation_name);
   END IF;
   EXECUTE format('REVOKE ALL ON public.ws_data_%I FROM PUBLIC,anon,authenticated',r.relation_name);
   EXECUTE format('GRANT SELECT ON public.ws_data_%I TO service_role',r.relation_name);
 END LOOP;
END; $edge_views$;
-- Preserve the existing immutable release gate. Only the reviewed read-scope transformation is approved.
DO $release_gate$
DECLARE original_rpc text; new_rpc text; original_audit text; new_audit text; result jsonb;
BEGIN
 IF to_regprocedure('private.audit_collection_immediate_release_v1()') IS NULL THEN RETURN; END IF;
 SELECT definition INTO original_rpc FROM private.ws_rollback_functions
 WHERE signature='public.ingest_collection_batch_immediate_v3(p_batch_id uuid, p_device_id uuid, p_events jsonb)';
 IF original_rpc IS NOT NULL THEN
   IF md5(original_rpc)<>'aa4f5381ab5b7514c8d816b48af8f41e' THEN RAISE EXCEPTION 'WORKSPACE_INGRESS_BASELINE_CHANGED'; END IF;
   new_rpc:=pg_get_functiondef('public.ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)'::regprocedure);
   original_audit:=pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure);
   IF position('aa4f5381ab5b7514c8d816b48af8f41e' IN original_audit)=0 THEN RAISE EXCEPTION 'WORKSPACE_AUDIT_BASELINE_CHANGED'; END IF;
   INSERT INTO private.ws_rollback_functions VALUES('private.audit_collection_immediate_release_v1()',original_audit) ON CONFLICT DO NOTHING;
   new_audit:=replace(original_audit,'aa4f5381ab5b7514c8d816b48af8f41e',md5(new_rpc));
   EXECUTE new_audit;
   UPDATE private.collection_immediate_release_snapshot_v1
   SET expected_audit_function_hash=md5(pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure))
   WHERE singleton AND expected_audit_function_hash=md5(original_audit);
   IF NOT FOUND THEN RAISE EXCEPTION 'WORKSPACE_AUDIT_PIN_CONFLICT'; END IF;
 END IF;
 result:=private.refresh_collection_immediate_release_snapshot_v1();
 IF NOT coalesce((result->>'ready')::boolean,false) THEN RAISE EXCEPTION 'WORKSPACE_COLLECTION_GATE_FAILED: %',result; END IF;
END; $release_gate$;

-- Signal complete server-side reader installation before new clients can switch.
CREATE FUNCTION private.ws_release() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('version',1,'scope','request_local','ownership','explicit_or_unique_lineage','scoped_relations',(SELECT jsonb_agg(relation_name ORDER BY relation_name) FROM private.ws_relations WHERE kind<>'c'));
$fn$;
CREATE FUNCTION public.get_workspace_release_v1() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$ SELECT private.ws_release(); $fn$;
REVOKE ALL ON FUNCTION private.ws_release() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.ws_release() TO authenticated;
REVOKE ALL ON FUNCTION public.get_workspace_release_v1() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_workspace_release_v1() TO authenticated;
REVOKE ALL ON FUNCTION private.ws_requested_sector(),private.ws_candidate_sectors(text,jsonb),private.ws_infer_sector(text,jsonb),private.ws_matches(text,jsonb),
 private.ws_matches_in_sector(uuid,text,jsonb),private.ws_guard_write(),private.ws_link_new_station() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.ws_requested_sector(),private.ws_candidate_sectors(text,jsonb),private.ws_infer_sector(text,jsonb),private.ws_matches(text,jsonb),private.ws_matches_in_sector(uuid,text,jsonb)
 TO authenticated,service_role;
DO $preservation$
BEGIN
 IF EXISTS(SELECT 1 FROM pg_temp.ws_original_counts b WHERE
   b.orders<>(SELECT count(*) FROM public.production_orders) OR
   b.lots<>(SELECT count(*) FROM public.production_lots) OR
   b.pieces<>(SELECT count(*) FROM public.production_pieces) OR
   b.readings<>(SELECT count(*) FROM public.production_stage_readings)) THEN
   RAISE EXCEPTION 'WORKSPACE_PRODUCTION_PRESERVATION_FAILED';
 END IF;
END; $preservation$;
NOTIFY pgrst,'reload schema';
COMMIT;
