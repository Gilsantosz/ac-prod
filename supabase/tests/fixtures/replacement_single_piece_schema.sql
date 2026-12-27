-- Esquema mínimo para supabase/tests/replacement_single_piece_accounting.test.mjs.
-- Tabelas e restrições seguem produção nas colunas que o teste usa; as funções
-- marcadas como "stub" substituem dependências que não fazem parte do que é
-- testado (autorização, fila de arquivos, resumo do arquivo).
CREATE SCHEMA private;
CREATE SCHEMA sector_workspace;
CREATE SCHEMA auth;

CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
$$;

CREATE TABLE public.promob_import_batches (
  id uuid PRIMARY KEY, general_lot_code text, production_closed_at timestamptz,
  total_parts integer, completed_parts integer, pending_parts integer, refresh_count integer NOT NULL DEFAULT 0);
CREATE TABLE public.production_orders (id uuid PRIMARY KEY, order_number text, order_code text, status text);
CREATE TABLE public.production_lots (
  id uuid PRIMARY KEY, lot_code text, pcp_import_batch_id uuid, order_number text, status text,
  production_order_id uuid, order_id uuid);
CREATE TABLE public.production_pieces (
  id uuid PRIMARY KEY, lot_id uuid, pcp_import_batch_id uuid, production_order_id uuid,
  traceability_code text, piece_uid text, piece_name text,
  status text NOT NULL DEFAULT 'planned' CONSTRAINT production_pieces_status_check CHECK (status = ANY (ARRAY['created','planned','in_progress','in_production','completed','blocked','rejected','rework','rework_pending','rework_in_progress','rework_approved','replacement_requested','replacement_in_production','replaced','packed','inspected','ready_for_shipping','shipped','cancelled'])),
  replacement_status text NOT NULL DEFAULT 'none' CONSTRAINT production_pieces_replacement_status_check CHECK (replacement_status = ANY (ARRAY['none','requested','in_production','replaced'])),
  rework_status text NOT NULL DEFAULT 'none' CONSTRAINT production_pieces_rework_status_check CHECK (rework_status = ANY (ARRAY['none','pending','in_progress','completed','cancelled'])),
  packaging_status text NOT NULL DEFAULT 'pending' CONSTRAINT production_pieces_packaging_status_check CHECK (packaging_status = ANY (ARRAY['pending','packed'])),
  current_stage text, route_steps text[], completed_steps text[] NOT NULL DEFAULT '{}',
  is_blocked boolean NOT NULL DEFAULT false, is_active boolean NOT NULL DEFAULT true,
  is_replacement boolean NOT NULL DEFAULT false, original_piece_id uuid,
  updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX idx_production_pieces_lot_id ON public.production_pieces (lot_id);
CREATE INDEX idx_pcp_delete_piece_original ON public.production_pieces (original_piece_id) WHERE original_piece_id IS NOT NULL;
CREATE TABLE public.replacement_orders (
  id uuid PRIMARY KEY, original_piece_id uuid, replacement_piece_id uuid, lot_id uuid, status text,
  replacement_code text, notes text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz, completed_at timestamptz);
CREATE INDEX idx_replacement_orders_original_status ON public.replacement_orders (original_piece_id, status);
CREATE INDEX idx_replacement_orders_completion_piece ON public.replacement_orders (replacement_piece_id) WHERE replacement_piece_id IS NOT NULL;
CREATE TABLE public.rework_orders (id uuid PRIMARY KEY, original_piece_id uuid, status text);
CREATE TABLE public.production_stage_readings (id uuid PRIMARY KEY, piece_id uuid, step_name text, status text);
CREATE TABLE public.production_stage_policies (stage_code text PRIMARY KEY, traceable_collection_required boolean);
CREATE TABLE public.routing_steps (code text PRIMARY KEY, name text, active boolean, sequence integer, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.quality_nonconformities (id uuid PRIMARY KEY, piece_id uuid, status text);
CREATE TABLE public.pcp_order_load_assignments (batch_id uuid, order_number text, load_code text);
CREATE TABLE public.system_audit_logs (
  id bigserial PRIMARY KEY, user_id uuid, action text, entity text, entity_id text, metadata jsonb, success boolean,
  created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE private.external_packaging_imports (
  id uuid PRIMARY KEY, batch_id uuid, sector_id uuid, file_name text, file_hash text, file_bytes bytea, mapping jsonb,
  state text, created_by uuid, created_at timestamptz NOT NULL DEFAULT now(), confirmed_at timestamptz, completed_at timestamptz,
  summary jsonb NOT NULL DEFAULT '{}', fingerprint text, is_active boolean NOT NULL DEFAULT false,
  source_kind text, admin_reason text, admin_declaration jsonb);
CREATE TABLE private.external_packaging_decisions (
  id bigserial PRIMARY KEY, import_id uuid, root_piece_id uuid, piece_id uuid, source_row integer, identifier text,
  source_machining text, match_method text, action text, reason text, before_state jsonb, route_prefix text[],
  processed boolean NOT NULL DEFAULT false, replacement_order_id uuid, result text, apply_before_state jsonb,
  after_state jsonb, processed_at timestamptz, source_description text, source_customer text,
  source_quantity integer, source_unit integer, match_context jsonb);
CREATE TABLE private.external_packaging_evidence (
  import_id uuid, piece_id uuid, step_code text, proven boolean, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (piece_id, step_code));
CREATE TABLE private.external_packaging_context (txid bigint, actor_id uuid, batch_id uuid);
CREATE TABLE private.admin_batch_completion_context (txid bigint, action text);
CREATE TABLE private.pcp_batch_deletion_progress_context_v1 (txid bigint, actor_id uuid, batch_id uuid, sector_id uuid);

CREATE VIEW sector_workspace.production_lots AS SELECT * FROM public.production_lots;
CREATE VIEW sector_workspace.production_pieces AS SELECT * FROM public.production_pieces;
CREATE VIEW sector_workspace.replacement_orders AS SELECT * FROM public.replacement_orders;
CREATE VIEW sector_workspace.rework_orders AS SELECT * FROM public.rework_orders;
CREATE VIEW sector_workspace.production_stage_readings AS SELECT * FROM public.production_stage_readings;

-- Stubs: autorização, fila de arquivos e contexto de coleta ficam fora do que é testado.
CREATE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('test.actor', true), '')::uuid
$$;
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('test.sector', true), '')::uuid
$$;
CREATE FUNCTION public.can_view_order_consultation() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION private.collection_immediate_context_active_v3() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION private.file_job_require_owner_v1(p_resource uuid, p_kind text) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION private.external_packaging_authorize(p_batch_id uuid, p_mutate boolean) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT private.ws_requested_sector()
$$;
CREATE FUNCTION private.external_packaging_validate_request_age_v1(p_import_id uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION private.admin_reopen_batch_for_import_v1(p_import_id uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;
CREATE FUNCTION private.ws_matches_in_sector(selected uuid, p_relation text, p_row jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION private.external_packaging_summary(p_id uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT i.summary || jsonb_build_object('id', i.id, 'state', i.state, 'is_active', i.is_active,
    'processed', (SELECT count(*) FROM private.external_packaging_decisions d WHERE d.import_id = i.id AND d.processed AND d.action <> 'external'))
  FROM private.external_packaging_imports i WHERE i.id = p_id
$$;
-- Stub do recálculo oficial: mesma regra de população da produção (uma unidade
-- por peça original não cancelada, medida na folha da cadeia de reposição).
CREATE FUNCTION public.refresh_pcp_batch_progress(p_batch_id uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.promob_import_batches b
  SET total_parts = t.total, completed_parts = t.completed, pending_parts = t.total - t.completed,
      refresh_count = b.refresh_count + 1
  FROM (
    SELECT count(*)::integer AS total,
      (count(*) FILTER (WHERE NOT a.replacement_pending AND leaf.completed_steps @> leaf.route_steps))::integer AS completed
    FROM public.production_piece_accounting_for_scope(p_batch_id, NULL::uuid) a
    JOIN public.production_pieces root ON root.id = a.root_piece_id
    JOIN public.production_pieces leaf ON leaf.id = a.leaf_piece_id
    WHERE root.status <> 'cancelled'
  ) t
  WHERE b.id = p_batch_id;
END
$$;
