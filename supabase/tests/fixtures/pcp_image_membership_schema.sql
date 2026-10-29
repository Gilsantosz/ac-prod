CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS; CREATE ROLE anon;
CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA storage; CREATE SCHEMA sector_workspace;
CREATE TABLE public.profiles(id uuid PRIMARY KEY,active boolean,role text,manage_pcp boolean,view_pcp boolean,sectors uuid[]);
CREATE TABLE public.sectors(id uuid PRIMARY KEY,active boolean);
CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,sector_id uuid);
CREATE TABLE public.pcp_import_rows(
 id uuid PRIMARY KEY,batch_id uuid NOT NULL,row_number integer NOT NULL,raw_cells jsonb NOT NULL DEFAULT '[]',normalized_payload jsonb NOT NULL DEFAULT '{}',
 barcode_raw text,barcode_normalized text,validation_status text NOT NULL DEFAULT 'valid',validation_errors jsonb NOT NULL DEFAULT '[]',
 mapping_version integer NOT NULL DEFAULT 2,row_hash text NOT NULL DEFAULT 'fixture',created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(batch_id,row_number));
CREATE INDEX idx_pcp_import_rows_batch_id ON public.pcp_import_rows(batch_id);
CREATE INDEX external_packaging_origin_barcode_idx ON public.pcp_import_rows(batch_id,barcode_normalized);
CREATE TABLE public.pcp_piece_images(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),batch_id uuid,file_key text,storage_path text,uploaded_by uuid,diagram_analysis jsonb DEFAULT '{"status":"pending"}',UNIQUE(batch_id,file_key));
CREATE TABLE storage.objects(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),bucket_id text,name text,owner_id text,UNIQUE(bucket_id,name));
CREATE TABLE public.production_pieces(id uuid PRIMARY KEY,pcp_import_batch_id uuid,traceability_code text,legacy_production_lot_item_id uuid);
CREATE TABLE public.production_lot_items(id uuid PRIMARY KEY,edge_meters numeric);
CREATE TABLE public.pcp_import_logs(import_file_id uuid,user_id uuid,action text,message text,severity text,metadata_json jsonb);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.test_actor',true),'')::uuid$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.test_role',true),'')$$;
CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT role FROM public.profiles WHERE id=auth.uid() AND active$$;
CREATE FUNCTION public.has_permission(key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT coalesce((SELECT active AND CASE key WHEN 'manage_pcp' THEN manage_pcp WHEN 'view_pcp' THEN view_pcp ELSE false END FROM public.profiles WHERE id=auth.uid()),false)$$;
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.test_sector',true),'')::uuid$$;
-- Synthetic scope adapter: old and new production expressions use this exact same boundary.
CREATE FUNCTION private.ws_matches_in_sector(selected uuid,relation text,body jsonb) RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE source uuid;
BEGIN
 IF selected IS NULL OR NOT EXISTS(SELECT 1 FROM public.sectors WHERE id=selected AND active) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active AND (p.role='admin' OR selected=ANY(p.sectors))) THEN RETURN false; END IF;
 source:=CASE relation WHEN 'promob_import_batches' THEN (body->>'id')::uuid WHEN 'production_pieces' THEN (body->>'pcp_import_batch_id')::uuid ELSE (body->>'batch_id')::uuid END;
 RETURN EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id=source AND b.sector_id=selected);
END $$;
GRANT USAGE ON SCHEMA auth,private,storage,sector_workspace TO authenticated,service_role,anon;
GRANT SELECT ON public.profiles,public.sectors TO authenticated,service_role;
GRANT ALL ON public.pcp_import_rows,public.pcp_piece_images,public.promob_import_batches TO authenticated,anon,service_role;
GRANT SELECT ON storage.objects TO authenticated,service_role;
ALTER TABLE public.pcp_import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pcp_piece_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promob_import_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE POLICY pcp_import_rows_manage ON public.pcp_import_rows FOR ALL TO authenticated USING(get_my_role() IN('admin','manager') OR has_permission('manage_pcp')) WITH CHECK(get_my_role() IN('admin','manager') OR has_permission('manage_pcp'));
CREATE POLICY pcp_import_rows_authorized_read ON public.pcp_import_rows FOR SELECT TO authenticated USING(get_my_role() IN('admin','manager') OR has_permission('view_pcp') OR has_permission('manage_pcp'));
CREATE POLICY workspace_selected_read ON public.pcp_import_rows AS RESTRICTIVE FOR SELECT TO authenticated USING(private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'pcp_import_rows',to_jsonb(pcp_import_rows.*)));
CREATE POLICY batch_read ON public.promob_import_batches FOR SELECT TO authenticated USING((get_my_role() IN('admin','manager') OR has_permission('view_pcp') OR has_permission('manage_pcp')) AND private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'promob_import_batches',to_jsonb(promob_import_batches.*)));
CREATE POLICY image_storage_read ON storage.objects FOR SELECT TO authenticated USING(bucket_id='pcp-piece-images' AND EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id::text=split_part(objects.name,'/',1)));
CREATE POLICY pcp_images_analysis_insert_guard ON public.pcp_piece_images AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK(diagram_analysis='{"status":"pending"}'::jsonb);
CREATE POLICY pcp_images_read ON public.pcp_piece_images FOR SELECT TO authenticated USING(EXISTS(SELECT 1 FROM public.promob_import_batches b WHERE b.id=pcp_piece_images.batch_id));
CREATE VIEW sector_workspace.promob_import_batches WITH(security_barrier=true,security_invoker=true) AS SELECT b.* FROM public.promob_import_batches b WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'promob_import_batches',to_jsonb(b.*));
CREATE VIEW sector_workspace.production_pieces WITH(security_barrier=true,security_invoker=true) AS SELECT p.* FROM public.production_pieces p WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p.*));
GRANT SELECT ON sector_workspace.promob_import_batches,sector_workspace.production_pieces TO authenticated,service_role;
