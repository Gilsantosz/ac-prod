CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE foreign_grantee;
CREATE SCHEMA private; CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth,private TO authenticated,service_role;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.role',true),'')$$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,active boolean,permissions jsonb,cells text[]);
CREATE TABLE public.sectors(id uuid PRIMARY KEY,active boolean);
CREATE TABLE public.sector_profiles(profile_id uuid,sector_id uuid);
GRANT SELECT ON public.profiles,public.sectors,public.sector_profiles TO authenticated;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY self_read ON public.profiles FOR SELECT TO authenticated USING(id=auth.uid());
CREATE FUNCTION private.sector_can_read(p_sector uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE AND (
  p.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.profile_id=p.id AND sp.sector_id=p_sector)))
$$;
CREATE TABLE public.production_pieces(id uuid PRIMARY KEY,piece_uid text,traceability_code text,piece_code text,piece_name text,description text,
 material text,color text,length numeric,width numeric,height numeric,thickness numeric,machining_side_a text,machining_side_b text,machining_code text,
 lot_id uuid,production_order_id uuid,pcp_import_batch_id uuid,general_lot_code text,order_number text,customer_name text,status text,current_stage text,
 route_steps text[],completed_steps text[],is_replacement boolean,is_active boolean,fixture_sector uuid,fixture_cell text);
CREATE TABLE public.production_lots(id uuid PRIMARY KEY,lot_code text,general_lot_code text,order_number text,customer_name text,production_order_id uuid,order_id uuid,pcp_import_batch_id uuid,fixture_sector uuid,fixture_cell text);
CREATE TABLE public.production_orders(id uuid PRIMARY KEY,order_number text,order_code text,customer_order_number text,system_order_number text,customer_name text,customer_trade_name text,customer_legal_name text,fixture_sector uuid,fixture_cell text);
CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,general_lot_code text,production_archived boolean,production_closed_at timestamptz,fixture_sector uuid,fixture_cell text);
ALTER TABLE public.production_pieces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.production_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.promob_import_batches ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.production_pieces,public.production_lots,public.production_orders,public.promob_import_batches TO authenticated;
CREATE FUNCTION private.fixture_cell_visible(p_cell text) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND p.active IS TRUE AND (p.role='admin' OR p_cell=ANY(p.cells)))
$$;
