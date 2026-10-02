-- Upgrade the installed workspace in place. No industrial facts are rewritten;
-- existing ownership/classification and rollback snapshots remain authoritative.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='120s';
-- The two exact baselines are the inspected deployed minified definitions and
-- their equivalent checked-in historical definitions. Unknown drift fails closed.
DO $baseline$
BEGIN
 IF to_regclass('private.ws_ownership') IS NULL
    OR coalesce(md5(pg_get_functiondef(to_regprocedure('private.ws_matches_in_sector(uuid,text,jsonb)'))),'') NOT IN ('8248a3d025baf94784ab46dfe94cc50f','1c1e9c70b404a87ca1985064600998bf')
    OR coalesce(md5(pg_get_functiondef(to_regprocedure('private.ws_guard_write()'))),'') NOT IN ('94a8d9a5075b09a4eb8ed4f4632da74a','11f394d273251813588c34d94f51649a') THEN
   RAISE EXCEPTION 'WORKSPACE_REVIEW_BASELINE_CHANGED';
 END IF;
 IF to_regclass('public.shipment_scans') IS NULL
    OR EXISTS(SELECT 1 FROM private.ws_relations WHERE relation_name='shipment_scans') THEN
   RAISE EXCEPTION 'WORKSPACE_SCAN_BASELINE_CHANGED';
 END IF;
END; $baseline$;
CREATE OR REPLACE FUNCTION private.ws_matches_in_sector(selected uuid,p_relation text,p_row jsonb) RETURNS boolean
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

CREATE OR REPLACE FUNCTION private.ws_guard_write() RETURNS trigger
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

INSERT INTO private.ws_relations(relation_name,kind) VALUES('shipment_scans','r');
-- Enroll declared industrial parents only; operator/profile identity is not ownership.
INSERT INTO private.ws_edges(relation_name,column_name,parent_relation)
SELECT 'shipment_scans',a.attname,parent.relname
FROM pg_constraint fk JOIN pg_class parent ON parent.oid=fk.confrelid
JOIN pg_attribute a ON a.attrelid=fk.conrelid AND a.attnum=fk.conkey[1]
JOIN pg_attribute pa ON pa.attrelid=parent.oid AND pa.attnum=fk.confkey[1]
WHERE fk.conrelid='public.shipment_scans'::regclass AND fk.contype='f'
 AND cardinality(fk.conkey)=1 AND pa.attname='id'
 AND parent.relname IN(SELECT relation_name FROM private.ws_relations)
 AND parent.relname NOT IN('profiles','operators')
ON CONFLICT DO NOTHING;
-- Add metadata only when EVERY referenced industrial parent is assigned and agrees.
-- Incomplete or conflicting lineage remains hidden until explicitly resolved.
DO $ownership$
DECLARE scan record; edge record; parent_sector uuid; choices uuid[]; complete boolean;
BEGIN
 FOR scan IN SELECT s.id,to_jsonb(s) AS body FROM public.shipment_scans s LOOP
   choices:='{}'; complete:=true;
   FOR edge IN SELECT * FROM private.ws_edges WHERE relation_name='shipment_scans' LOOP
     IF nullif(scan.body->>edge.column_name,'') IS NULL THEN CONTINUE; END IF;
     SELECT sector_id INTO parent_sector FROM private.ws_ownership
       WHERE relation_name=edge.parent_relation AND resource_id=scan.body->>edge.column_name;
     IF parent_sector IS NULL THEN complete:=false;
     ELSE choices:=array_append(choices,parent_sector); END IF;
   END LOOP;
   choices:=ARRAY(SELECT DISTINCT x FROM unnest(choices) x);
   IF complete AND cardinality(choices)=1 THEN
     INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
       VALUES('shipment_scans',scan.id::text,choices[1],'lineage') ON CONFLICT DO NOTHING;
   END IF;
 END LOOP;
END; $ownership$;
CREATE VIEW sector_workspace.shipment_scans WITH (security_invoker=true,security_barrier=true)
 AS SELECT s.* FROM public.shipment_scans s
 WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'shipment_scans',to_jsonb(s));
GRANT SELECT ON sector_workspace.shipment_scans TO authenticated,service_role;
ALTER TABLE public.shipment_scans ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_selected_read ON public.shipment_scans AS RESTRICTIVE
 FOR SELECT TO authenticated
 USING(private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'shipment_scans',to_jsonb(shipment_scans)));
CREATE TRIGGER ws_sector_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.shipment_scans
 FOR EACH ROW EXECUTE FUNCTION private.ws_guard_write();
CREATE VIEW public.ws_data_shipment_scans WITH (security_invoker=true,security_barrier=true)
 AS SELECT * FROM sector_workspace.shipment_scans;
REVOKE ALL ON public.ws_data_shipment_scans FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.ws_data_shipment_scans TO service_role;
-- Restrict existing definer readers before aggregation/LIMIT, preserving DML targets.
DO $scan_readers$
DECLARE f record; original text; revised text; signature text;
BEGIN
 FOR f IN SELECT c.oid,c.relname,c.reloptions FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relkind='v' AND c.relname<>'ws_data_shipment_scans' LOOP
   original:=pg_get_viewdef(f.oid,true);
   revised:=regexp_replace(original,'(\m(?:FROM|JOIN)\s+)(?:public\.)?shipment_scans\M','\1sector_workspace.shipment_scans','gi');
   IF revised<>original THEN
     INSERT INTO private.ws_rollback_views VALUES(f.relname,original,f.reloptions) ON CONFLICT DO NOTHING;
     EXECUTE format('CREATE OR REPLACE VIEW public.%I AS %s',f.relname,revised);
   END IF;
 END LOOP;
 FOR f IN SELECT p.oid,p.proname,n.nspname,pg_get_function_identity_arguments(p.oid) args
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   JOIN pg_language l ON l.oid=p.prolang
   WHERE n.nspname IN('public','private') AND p.prokind='f' AND l.lanname IN('sql','plpgsql')
   AND p.proname !~ '^(ws_|sector_|audit_|get_my_|has_permission|current_profile_has_|current_profile_authorized_|profile_can_access_cell)'
   AND p.proname NOT IN('list_sectors_v1','get_sector_access_status_v1','get_sector_options_v1','save_sector_v1',
     'activate_sector_access_v1','get_profile_sector_access_v1','set_profile_sector_access_v1','get_active_sector_context_v1') LOOP
   original:=pg_get_functiondef(f.oid);
   revised:=regexp_replace(original,'(\m(?:FROM|JOIN)\s+)(?:public\.)?shipment_scans\M','\1sector_workspace.shipment_scans','gi');
   IF revised<>original THEN
     signature:=format('%I.%I(%s)',f.nspname,f.proname,f.args);
     INSERT INTO private.ws_rollback_functions VALUES(signature,original) ON CONFLICT DO NOTHING;
     EXECUTE revised;
   END IF;
 END LOOP;
END; $scan_readers$;
-- Definer station callers retain owner privilege; the body/audit hash is unchanged.
REVOKE EXECUTE ON FUNCTION public.recalculate_replacement_lot_v2(uuid) FROM PUBLIC,anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
