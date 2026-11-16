CREATE SCHEMA sector_workspace;
CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,sector_id uuid,general_lot_code text,status text,production_archived boolean DEFAULT false,collection_snapshot_updated_at timestamptz DEFAULT '2026-11-10T12:00Z');
CREATE TABLE public.production_lots(id uuid PRIMARY KEY,sector_id uuid,pcp_import_batch_id uuid,order_number text,status text DEFAULT 'planned');
CREATE TABLE public.production_pieces(id uuid PRIMARY KEY,sector_id uuid,lot_id uuid,pcp_import_batch_id uuid,is_replacement boolean DEFAULT false,status text DEFAULT 'planned',quantity integer DEFAULT 1,is_active boolean DEFAULT true,
 route_steps text[] DEFAULT ARRAY['cut'],completed_steps text[] DEFAULT '{}',requires_cut boolean DEFAULT true,requires_edge boolean DEFAULT false,requires_cnc boolean DEFAULT false,
 requires_joinery boolean DEFAULT false,manual_joinery boolean DEFAULT false,requires_separation boolean DEFAULT false,requires_packaging boolean DEFAULT false,updated_at timestamptz DEFAULT '2026-11-10T12:00Z');
CREATE TABLE public.replacement_orders(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),sector_id uuid,original_piece_id uuid,replacement_piece_id uuid,status text,created_at timestamptz DEFAULT '2026-11-10T12:00Z',updated_at timestamptz DEFAULT '2026-11-10T12:00Z');
CREATE TABLE public.manual_production_records(pcp_import_batch_id uuid,sector_id uuid,created_at timestamptz DEFAULT '2026-11-10T12:00Z');
CREATE TABLE public.pcp_order_load_assignments(batch_id uuid,order_number text,load_code text,updated_at timestamptz DEFAULT '2026-11-10T12:00Z',PRIMARY KEY(batch_id,order_number));
CREATE VIEW sector_workspace.promob_import_batches AS SELECT * FROM public.promob_import_batches WHERE sector_id=private.ws_requested_sector();
CREATE VIEW sector_workspace.production_lots AS SELECT * FROM public.production_lots WHERE sector_id=private.ws_requested_sector();
CREATE VIEW sector_workspace.production_pieces AS SELECT * FROM public.production_pieces WHERE sector_id=private.ws_requested_sector();
CREATE VIEW sector_workspace.replacement_orders AS SELECT * FROM public.replacement_orders WHERE sector_id=private.ws_requested_sector();
CREATE VIEW sector_workspace.manual_production_records AS SELECT * FROM public.manual_production_records WHERE sector_id=private.ws_requested_sector();
CREATE TABLE public.production_stage_policies(stage_code text PRIMARY KEY,traceable_collection_required boolean);
INSERT INTO public.production_stage_policies VALUES('cut',true),('packaging',false);
CREATE FUNCTION public.normalize_route_step_code(step text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE lower(btrim(step)) WHEN 'corte' THEN 'cut' ELSE lower(btrim(step)) END $$;
CREATE TABLE public.fixture_stage_progress(batch_id uuid PRIMARY KEY,value jsonb);
CREATE FUNCTION public.get_lot_route_stage_progress(p_batch_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT value FROM public.fixture_stage_progress WHERE batch_id=p_batch_id $$;
CREATE TABLE public.fixture_admin_completion(root_id uuid PRIMARY KEY);
CREATE FUNCTION private.has_admin_batch_completion_root_v1(p_root uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS(SELECT 1 FROM public.fixture_admin_completion WHERE root_id=p_root) $$;
-- Full actor and recipient scope, required for a route-wide completion report.
UPDATE public.profiles SET managed_cells=ARRAY['Corte','Bordo'];
UPDATE public.report_contacts SET managed_cells=ARRAY['Corte','Bordo'];
INSERT INTO public.promob_import_batches(id,sector_id,general_lot_code,status,production_archived) VALUES
 ('10000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','27001','processed',false),
 ('10000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','27002','processed',false),
 ('10000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','PENDING','pending',false),
 ('10000000-0000-4000-8000-000000000004','11111111-1111-4111-8111-111111111111','ARCHIVED','processed',true),
 ('10000000-0000-4000-8000-000000000005','99999999-9999-4999-8999-999999999999','OTHER-SECTOR','processed',false);
INSERT INTO public.production_lots(id,sector_id,pcp_import_batch_id,order_number) VALUES
 ('20000000-0000-4000-8000-000000000001','11111111-1111-4111-8111-111111111111','10000000-0000-4000-8000-000000000001','ORDER-A'),
 ('20000000-0000-4000-8000-000000000002','11111111-1111-4111-8111-111111111111','10000000-0000-4000-8000-000000000002','ORDER-A'),
 ('20000000-0000-4000-8000-000000000003','11111111-1111-4111-8111-111111111111','10000000-0000-4000-8000-000000000001','ORDER-MANUAL'),
 ('20000000-0000-4000-8000-000000000004','11111111-1111-4111-8111-111111111111','10000000-0000-4000-8000-000000000004','ARCHIVED'),
 ('20000000-0000-4000-8000-000000000005','99999999-9999-4999-8999-999999999999','10000000-0000-4000-8000-000000000005','OTHER-SECTOR');
INSERT INTO public.pcp_order_load_assignments(batch_id,order_number,load_code) VALUES
 ('10000000-0000-4000-8000-000000000001','ORDER-A','920001'),('10000000-0000-4000-8000-000000000002','ORDER-A','920001');
INSERT INTO public.production_pieces(id,sector_id,lot_id,pcp_import_batch_id,completed_steps) SELECT ('30000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,
 '11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',CASE WHEN i IN(1,2,3,4) THEN ARRAY['cut'] ELSE '{}'::text[] END FROM generate_series(1,7) i;
-- 1 complete; 2 open replacement -> incomplete; 3 completed replacement with
-- an incomplete effective route -> incomplete; 4 pending special step; 5 admin
-- audited completion without a route; 6 completed effective replacement; 7 cancelled.
UPDATE public.production_pieces SET route_steps=ARRAY['cut','usi_especial'] WHERE id='30000000-0000-4000-8000-000000000004';
UPDATE public.production_pieces SET route_steps='{}',requires_cut=false WHERE id='30000000-0000-4000-8000-000000000005';
INSERT INTO public.fixture_admin_completion VALUES('30000000-0000-4000-8000-000000000005');
UPDATE public.production_pieces SET status='cancelled' WHERE id='30000000-0000-4000-8000-000000000007';
INSERT INTO public.production_pieces(id,sector_id,lot_id,pcp_import_batch_id,is_replacement,completed_steps) VALUES
 ('30000000-0000-4000-8000-000000000008','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',true,'{}'),
 ('30000000-0000-4000-8000-000000000009','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',true,ARRAY['corte']),
 ('30000000-0000-4000-8000-000000000010','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002',false,ARRAY['cut']),
 ('30000000-0000-4000-8000-000000000011','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001',false,'{}'),
 ('30000000-0000-4000-8000-000000000012','11111111-1111-4111-8111-111111111111','20000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000004',false,ARRAY['cut']),
 ('30000000-0000-4000-8000-000000000013','99999999-9999-4999-8999-999999999999','20000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000005',false,ARRAY['cut']);
INSERT INTO public.replacement_orders(sector_id,original_piece_id,replacement_piece_id,status) VALUES
 ('11111111-1111-4111-8111-111111111111','30000000-0000-4000-8000-000000000002',NULL,'requested'),
 ('11111111-1111-4111-8111-111111111111','30000000-0000-4000-8000-000000000003','30000000-0000-4000-8000-000000000008','completed'),
 ('11111111-1111-4111-8111-111111111111','30000000-0000-4000-8000-000000000006','30000000-0000-4000-8000-000000000009','completed');
INSERT INTO public.fixture_stage_progress VALUES
 ('10000000-0000-4000-8000-000000000001','{"lot_stages":{"20000000-0000-4000-8000-000000000001":[{"required_pieces":6,"remaining_pieces":3,"replacement_pending_pieces":1}],"20000000-0000-4000-8000-000000000003":[{"required_pieces":1,"remaining_pieces":0,"replacement_pending_pieces":0}]}}'),
 ('10000000-0000-4000-8000-000000000002','{"lot_stages":{"20000000-0000-4000-8000-000000000002":[{"required_pieces":1,"remaining_pieces":0,"replacement_pending_pieces":0}]}}');
-- Exercise migration creation and SECURITY DEFINER execution under a reader
-- owner that cannot set protected server parameters (unlike the fixture admin).
CREATE ROLE cometa_reader_owner;
GRANT USAGE ON SCHEMA public,private,auth,sector_workspace TO cometa_reader_owner;
GRANT CREATE ON SCHEMA public TO cometa_reader_owner;
GRANT SELECT ON ALL TABLES IN SCHEMA public,sector_workspace TO cometa_reader_owner;
SET ROLE cometa_reader_owner;
DO $$ DECLARE denied boolean:=false; BEGIN
 BEGIN EXECUTE 'CREATE FUNCTION public.fixture_forbidden_setting() RETURNS integer LANGUAGE sql SET session_replication_role=replica AS ''SELECT 1''';
 EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'fixture owner unexpectedly can configure protected parameters'; END IF;
END $$;
RESET ROLE;
