CREATE SCHEMA sector_workspace;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE ROLE outsider;

CREATE TABLE public.accounting_test_profiles(id uuid PRIMARY KEY, active boolean NOT NULL);
CREATE TABLE public.production_pieces(
  id uuid PRIMARY KEY,
  pcp_import_batch_id uuid,
  lot_id uuid,
  is_replacement boolean,
  sector_id uuid,
  visible boolean NOT NULL DEFAULT true
);
CREATE TABLE public.replacement_orders(
  id uuid PRIMARY KEY,
  original_piece_id uuid,
  replacement_piece_id uuid,
  status text,
  created_at timestamptz,
  updated_at timestamptz,
  sector_id uuid,
  visible boolean NOT NULL DEFAULT true
);
CREATE INDEX idx_production_pieces_batch_lot ON public.production_pieces(pcp_import_batch_id,lot_id);
CREATE INDEX idx_replacement_orders_original_status ON public.replacement_orders(original_piece_id,status);

-- A synthetic sector/RLS fixture shared by both exact business-query versions.
-- It tests invoker execution and changing access; it is not a replica of every
-- production policy. The migration never modifies these views or policies.
CREATE FUNCTION public.accounting_test_active() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS(SELECT 1 FROM public.accounting_test_profiles profile
    WHERE profile.id=nullif(current_setting('test.actor_id',true),'')::uuid AND profile.active)
$$;
CREATE FUNCTION public.accounting_test_selected() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('test.sector_id',true),'')::uuid
$$;
ALTER TABLE public.production_pieces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.replacement_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY accounting_pieces_read ON public.production_pieces FOR SELECT TO authenticated
  USING(visible AND sector_id=public.accounting_test_selected() AND public.accounting_test_active());
CREATE POLICY accounting_replacements_read ON public.replacement_orders FOR SELECT TO authenticated
  USING(visible AND sector_id=public.accounting_test_selected() AND public.accounting_test_active());
CREATE VIEW sector_workspace.production_pieces WITH(security_barrier=true,security_invoker=true) AS
  SELECT * FROM public.production_pieces WHERE current_user<>'authenticated'
    OR (sector_id=public.accounting_test_selected() AND public.accounting_test_active());
CREATE VIEW sector_workspace.replacement_orders WITH(security_barrier=true,security_invoker=true) AS
  SELECT * FROM public.replacement_orders WHERE current_user<>'authenticated'
    OR (sector_id=public.accounting_test_selected() AND public.accounting_test_active());
GRANT USAGE ON SCHEMA sector_workspace TO authenticated,service_role;
GRANT SELECT ON public.accounting_test_profiles,public.production_pieces,public.replacement_orders,
  sector_workspace.production_pieces,sector_workspace.replacement_orders TO authenticated,service_role;
