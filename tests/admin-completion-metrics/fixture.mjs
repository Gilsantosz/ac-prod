import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

export const load = path => readFile(new URL(`../../supabase/${path}`, import.meta.url), 'utf8');
export const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const extractFunction = (source, signature, tag = 'function') => {
 const begin = source.indexOf(`CREATE OR REPLACE FUNCTION ${signature}`);
 const create = begin >= 0 ? begin : source.indexOf(`CREATE FUNCTION ${signature}`);
 assert.ok(create >= 0, `actual function ${signature} exists`);
 const marker = `$${tag}$;`;
 const end = source.indexOf(marker, create);
 assert.ok(end > create, `actual function ${signature} ends once`);
 return source.slice(create, end + marker.length);
};

// This fixture models authorization inputs, never production credentials or data.
// Calculation, snapshot helpers and cache trigger are the actual shipped SQL sources.
export async function createFixture(contract, database) {
 const db = database || new PGlite();
 await db.exec(`
 CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role BYPASSRLS;
 CREATE SCHEMA auth; CREATE SCHEMA private;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT current_setting('request.jwt.claim.role',true)$$;
 CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,active boolean,permissions jsonb);
 CREATE TABLE private.grants(profile_id uuid,sector_id uuid,lot_id uuid,cell_name text);
 CREATE TABLE private.ws_ownership(relation_name text,resource_id text,sector_id uuid);
 CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
 CREATE FUNCTION private.sector_can_read(selected uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT EXISTS(SELECT 1 FROM private.grants WHERE profile_id=auth.uid() AND sector_id=selected)$$;
 CREATE FUNCTION private.ws_matches_in_sector(selected uuid,p_relation text,p_row jsonb) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT EXISTS(SELECT 1 FROM private.ws_ownership own WHERE own.resource_id=p_row->>'id' AND own.relation_name=p_relation AND own.sector_id=selected)$$;
 CREATE FUNCTION public.has_permission(key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT coalesce((SELECT role='admin' OR permissions->key='true'::jsonb FROM public.profiles WHERE id=auth.uid() AND active),false)$$;
 CREATE FUNCTION public.current_profile_readable_lot_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT DISTINCT lot_id FROM private.grants WHERE profile_id=auth.uid() AND sector_id=private.ws_requested_sector() AND lot_id IS NOT NULL$$;
 CREATE FUNCTION public.profile_can_access_cell(cell text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT EXISTS(SELECT 1 FROM private.grants WHERE profile_id=auth.uid() AND sector_id=private.ws_requested_sector() AND cell_name=cell)$$;
 CREATE FUNCTION public.current_profile_has_global_cell_access() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT coalesce((SELECT role='admin' FROM public.profiles WHERE id=auth.uid()),false)$$;
 CREATE FUNCTION public.normalize_route_step_code(step text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT CASE lower(btrim(step)) WHEN 'corte' THEN 'cut' WHEN 'bordo' THEN 'edge' WHEN 'borda' THEN 'edge' ELSE lower(btrim(step)) END$$;
 CREATE TABLE public.cells(id uuid PRIMARY KEY,name text);
 CREATE TABLE public.routing_steps(code text,cell_id uuid,active boolean DEFAULT true);
 CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,general_lot_code text);
 CREATE TABLE public.production_lots(id uuid PRIMARY KEY,pcp_import_batch_id uuid,order_number text,production_order_id uuid,order_id uuid);
 CREATE TABLE public.production_pieces(id uuid PRIMARY KEY,pcp_import_batch_id uuid,lot_id uuid,legacy_production_lot_item_id uuid,traceability_code text);
 CREATE TABLE public.production_lot_items(id uuid PRIMARY KEY,lot_id uuid,edge_meters numeric);
 CREATE TABLE public.production_stage_readings(piece_id uuid,status text,step_name text);
 CREATE TABLE public.lot_step_events(lot_id uuid,event_type text,quantity int,step_code text);
 CREATE TABLE public.production_entries(lot_id uuid,production_order_id uuid,pcp_import_batch_id uuid,approval_status text,is_manual boolean,entry_mode text,source text,produced numeric,realized_quantity numeric,edge_meters numeric,sheet_count numeric,step_code text,process_step text,cell text);
 CREATE TABLE public.pcp_import_rows(batch_id uuid,barcode_normalized text,row_number int,normalized_payload jsonb);
 CREATE TABLE public.pcp_piece_images(batch_id uuid,file_key text,diagram_analysis jsonb);
 CREATE TABLE private.external_packaging_imports(id uuid PRIMARY KEY,batch_id uuid,sector_id uuid,state text,completed_at timestamptz,
  source_kind text NOT NULL DEFAULT 'official_csv' CHECK(source_kind IN('official_csv','admin_confirmation')),confirmed_at timestamptz);
 CREATE TABLE private.external_packaging_decisions(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,import_id uuid,piece_id uuid,root_piece_id uuid,processed boolean,action text,result text,apply_before_state jsonb,after_state jsonb,route_prefix text[],match_context jsonb DEFAULT '{}',identifier text,processed_at timestamptz);
 CREATE INDEX external_packaging_history_piece ON private.external_packaging_decisions(piece_id,processed_at,id) WHERE processed AND action IN('complete','missing');
 CREATE TABLE private.external_packaging_evidence(import_id uuid,piece_id uuid,step_code text,proven boolean NOT NULL DEFAULT false);
 GRANT USAGE ON SCHEMA public,auth,private TO authenticated,anon,service_role;
 `);
 const projection = await load('migrations/20261020165645_dashboard_decision_projection_cache.sql');
 await db.exec(projection.slice(projection.indexOf('CREATE TABLE private.external_completion_decision_projections'), projection.indexOf('CREATE FUNCTION private.external_completion_snapshot_projection_v1')));
 await db.exec(extractFunction(projection, 'private.external_completion_snapshot_projection_v1(', 'projection'));
 const metadata = await load('migrations/20261020172130_dashboard_projection_metadata.sql');
 await db.exec(metadata.slice(metadata.indexOf('ALTER TABLE private.external_completion_decision_projections'),metadata.indexOf('CREATE OR REPLACE FUNCTION private.refresh_external_completion_decision_projection_v1')));
 const audit = await load('migrations/20261020184512_dashboard_snapshot_audit_projection.sql');
 await db.exec(audit.slice(audit.indexOf('ALTER TABLE private.external_completion_decision_projections'),audit.indexOf('CREATE FUNCTION private.external_completion_audit_projection_v1')));
 await db.exec(extractFunction(audit, 'private.external_completion_audit_projection_v1(', 'audit_projection'));
 await db.exec(extractFunction(audit, 'private.refresh_external_completion_decision_projection_v1()', 'refresh'));
 await db.exec(`
 REVOKE ALL ON FUNCTION private.external_completion_snapshot_projection_v1(jsonb,boolean),private.external_completion_audit_projection_v1(uuid,text[],jsonb,jsonb),private.refresh_external_completion_decision_projection_v1() FROM PUBLIC,anon,authenticated,service_role;
 CREATE TRIGGER external_completion_decision_projection_refresh AFTER INSERT OR UPDATE ON private.external_packaging_decisions FOR EACH ROW EXECUTE FUNCTION private.refresh_external_completion_decision_projection_v1();
 `);
 const rollback = await load(`rollbacks/${contract.migration}`);
 await db.exec(extractFunction(rollback, 'private.dashboard_external_completion_metrics_v1('));
 await db.exec(`REVOKE ALL ON FUNCTION private.dashboard_external_completion_metrics_v1(date,date) FROM PUBLIC,anon,service_role;
 GRANT EXECUTE ON FUNCTION private.dashboard_external_completion_metrics_v1(date,date) TO authenticated;
 CREATE FUNCTION public.get_dashboard_external_completion_metrics_v1(p_from date,p_to date) RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $function$
 SELECT private.dashboard_external_completion_metrics_v1(p_from,p_to)
$function$;
 REVOKE ALL ON FUNCTION public.get_dashboard_external_completion_metrics_v1(date,date) FROM PUBLIC,anon,service_role;
 GRANT EXECUTE ON FUNCTION public.get_dashboard_external_completion_metrics_v1(date,date) TO authenticated;`);
 return db;
}
