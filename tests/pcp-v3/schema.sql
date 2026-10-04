-- Disposable fixture. Synthetic operational contracts, never production data.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE SCHEMA auth;
CREATE SCHEMA private;
CREATE SCHEMA test;
GRANT USAGE ON SCHEMA auth,private,public TO authenticated;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,active boolean,permissions jsonb);
CREATE TABLE public.sectors(id uuid PRIMARY KEY,name text,active boolean);
CREATE TABLE public.sector_profiles(sector_id uuid,profile_id uuid);
CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,file_name text,general_lot_code text,status text,total_errors integer DEFAULT 0,original_storage_path text,raw_xml_storage_path text);
CREATE TABLE public.production_orders(id uuid PRIMARY KEY,order_code text,status text);
CREATE TABLE public.production_machines(id uuid PRIMARY KEY,name text,cell_name text,metric_unit text,active boolean,shifts text[]);
CREATE TABLE public.production_pieces(
 id uuid PRIMARY KEY,production_order_id uuid,lot_id uuid,pcp_import_batch_id uuid,original_piece_id uuid,is_replacement boolean,
 requires_cut boolean,requires_edge boolean,requires_cnc boolean,requires_joinery boolean,manual_joinery boolean,requires_separation boolean,requires_packaging boolean,
 route_steps text[],completed_steps text[],status text,is_blocked boolean,updated_at timestamptz DEFAULT clock_timestamp(),
 width numeric,height numeric,edge_front text,edge_back text,edge_left text,edge_right text,
 traceability_code text,is_rework boolean DEFAULT false);
CREATE TABLE public.production_stage_readings(id uuid PRIMARY KEY,piece_id uuid,production_cycle integer,status text);
CREATE TABLE public.manual_production_records(id uuid PRIMARY KEY,pcp_import_batch_id uuid,stage_code text,traceability_type text,status text,quantity numeric);
CREATE TABLE public.replacement_orders(id uuid PRIMARY KEY,original_piece_id uuid,replacement_piece_id uuid,status text,updated_at timestamptz,created_at timestamptz);
CREATE TABLE test.ownership(relation_name text,id uuid,sector_id uuid);
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.sector',true),'')::uuid $$;
CREATE FUNCTION private.sector_can_read(p_sector_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE AND role='admin')
 OR EXISTS(SELECT 1 FROM public.sector_profiles g JOIN public.profiles p ON p.id=g.profile_id AND p.active IS TRUE WHERE g.sector_id=p_sector_id AND p.id=auth.uid())
$$;
CREATE FUNCTION private.ws_matches_in_sector(selected uuid,relation text,row_data jsonb) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
 SELECT private.sector_can_read(selected) AND EXISTS(SELECT 1 FROM test.ownership o WHERE o.relation_name=relation AND o.id::text=row_data->>'id' AND o.sector_id=selected)
$$;
CREATE FUNCTION public.has_permission(key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$
 SELECT coalesce((SELECT active IS TRUE AND (role='admin' OR (permissions->>key)::boolean) FROM public.profiles WHERE id=auth.uid()),false)
$$;
-- Real production replacement-accounting function is extracted by the runner.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
