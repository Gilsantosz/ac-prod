-- Synthetic authorization/sector boundary shared by the exact old/new refresh.
-- Domain function sources are captured verbatim. This schema is not a copy of
-- every production permission policy; no live records or connection are used.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA private;
CREATE SCHEMA sector_workspace;
CREATE SCHEMA extensions;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('test.actor_id',true),'')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('test.claim_role',true),''),'authenticated') $$;
CREATE TABLE public.test_profiles(id uuid PRIMARY KEY, active boolean NOT NULL);
CREATE FUNCTION public.test_scope() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('test.sector_id',true),'')::uuid $$;
CREATE FUNCTION public.test_active() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM public.test_profiles WHERE id=auth.uid() AND active) $$;
CREATE FUNCTION private.assert_sector_global_read() RETURNS void LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF auth.role()<>'service_role' AND (public.test_scope() IS NULL OR NOT public.test_active()) THEN
    RAISE EXCEPTION 'TEST_SECTOR_READ_DENIED' USING errcode='42501';
  END IF;
END $$;
CREATE TABLE public.production_pieces(
  id uuid PRIMARY KEY, lot_id uuid, pcp_import_batch_id uuid, is_replacement boolean DEFAULT false,
  route_steps text[], completed_steps text[], status text,
  requires_cut boolean, requires_edge boolean, requires_cnc boolean, requires_joinery boolean,
  manual_joinery boolean, requires_separation boolean, requires_packaging boolean,
  sector_id uuid, visible boolean NOT NULL DEFAULT true
);
CREATE TABLE public.production_lots(id uuid PRIMARY KEY, created_at timestamptz, sector_id uuid, visible boolean NOT NULL DEFAULT true);
CREATE TABLE public.replacement_orders(id uuid PRIMARY KEY,original_piece_id uuid,replacement_piece_id uuid,
  status text,created_at timestamptz,updated_at timestamptz,sector_id uuid,visible boolean NOT NULL DEFAULT true);
CREATE TABLE public.manual_production_records(id uuid PRIMARY KEY,pcp_import_batch_id uuid,stage_code text,
  quantity numeric,traceability_type text,status text,sector_id uuid,visible boolean NOT NULL DEFAULT true);
CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,total_parts bigint,completed_parts bigint,
  pending_parts bigint,total_operations bigint,completed_operations bigint,progress_percent numeric,
  note text DEFAULT 'untouched',sector_id uuid,visible boolean NOT NULL DEFAULT true);
CREATE TABLE public.production_stage_policies(stage_code text PRIMARY KEY,
  traceable_collection_required boolean,manual_quantity_allowed boolean);
CREATE TABLE public.routing_steps(code text,name text,active boolean,sequence integer,created_at timestamptz);
INSERT INTO public.production_stage_policies VALUES
  ('cut',true,true),('edge',true,true),('drill',true,true),('cnc',true,true),('joinery',true,true),
  ('separation',true,true),('packaging',true,true),('shipping',true,false),('canal',true,false);
INSERT INTO public.routing_steps SELECT code,code,true,n,now() FROM unnest(
  ARRAY['cut','edge','drill','cnc','joinery','separation','packaging','shipping','canal']) WITH ORDINALITY r(code,n);
CREATE INDEX idx_production_pieces_batch_lot ON public.production_pieces(pcp_import_batch_id,lot_id);
CREATE INDEX idx_replacement_orders_original_status ON public.replacement_orders(original_piece_id,status);
CREATE FUNCTION public.normalize_production_name(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(lower(translate($1,'áàâãéêíóôõúç','aaaaeeiooouc')),'[^a-z0-9]','','g') $$;

DO $fixture$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY['production_pieces','production_lots','replacement_orders',
    'manual_production_records','promob_import_batches'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',relation);
    EXECUTE format('CREATE POLICY fixture_read ON public.%I FOR SELECT TO authenticated USING
      (visible AND sector_id=public.test_scope() AND public.test_active())',relation);
    -- Filter on claims rather than current_user, so the security-definer
    -- refresh still observes synthetic sector visibility as in workspace views.
    EXECUTE format('CREATE VIEW sector_workspace.%I WITH(security_barrier=true,security_invoker=true) AS
      SELECT * FROM public.%I WHERE auth.role()=''service_role'' OR
        (visible AND sector_id=public.test_scope() AND public.test_active())',relation,relation);
  END LOOP;
END;
$fixture$;
GRANT USAGE ON SCHEMA auth,private,sector_workspace TO authenticated,service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public,sector_workspace TO authenticated,service_role;
