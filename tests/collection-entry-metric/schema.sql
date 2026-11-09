-- Fixture mínima do gatilho enrich_production_entry_metric: mesmas colunas,
-- índices e visões security_barrier com checagem de setor por linha (plpgsql).
CREATE SCHEMA IF NOT EXISTS private;
CREATE SCHEMA IF NOT EXISTS sector_workspace;
CREATE TABLE private.hidden_rows(relation_name text, resource_id uuid, PRIMARY KEY(relation_name, resource_id));
CREATE TABLE private.ws_check_calls(n bigint NOT NULL);
INSERT INTO private.ws_check_calls VALUES (0);
-- Igual à produção em custo: função plpgsql STABLE avaliada para cada linha da visão.
CREATE FUNCTION private.ws_matches_in_sector(selected uuid, p_relation text, p_row jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog AS $$
BEGIN
  RETURN NOT EXISTS (SELECT 1 FROM private.hidden_rows h WHERE h.relation_name = p_relation AND h.resource_id::text = p_row->>'id');
END $$;
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT NULL::uuid$$;

CREATE TABLE public.production_lot_items(id uuid PRIMARY KEY, sheet_count numeric, edge_meters numeric, pieces_quantity numeric, covers_quantity numeric, product_name text);
CREATE TABLE public.production_order_items(id uuid PRIMARY KEY, sheet_count numeric, edge_meters numeric, pieces_quantity numeric, covers_quantity numeric);
CREATE TABLE public.production_stage_readings(id uuid PRIMARY KEY, item_id uuid, created_at timestamptz NOT NULL DEFAULT now(), client_event_id text);
CREATE UNIQUE INDEX uq_stage_readings_client_event ON public.production_stage_readings(client_event_id) WHERE client_event_id IS NOT NULL;
CREATE TABLE public.production_pieces(id uuid PRIMARY KEY, traceability_code text, legacy_production_lot_item_id uuid, pcp_import_batch_id uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX idx_production_pieces_legacy_item_order ON public.production_pieces(legacy_production_lot_item_id, created_at, id) WHERE legacy_production_lot_item_id IS NOT NULL;
CREATE TABLE public.pcp_import_rows(id uuid PRIMARY KEY, batch_id uuid, raw_cells jsonb, normalized_payload jsonb, barcode_normalized text);
CREATE INDEX external_packaging_origin_barcode_idx ON public.pcp_import_rows(batch_id, barcode_normalized);
CREATE TABLE public.pcp_piece_images(id uuid PRIMARY KEY, batch_id uuid, file_key text, diagram_analysis jsonb, UNIQUE(batch_id, file_key));

CREATE VIEW sector_workspace.production_lot_items WITH (security_barrier=true, security_invoker=true) AS
  SELECT * FROM public.production_lot_items r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()), 'production_lot_items', to_jsonb(r.*));
CREATE VIEW sector_workspace.production_order_items WITH (security_barrier=true, security_invoker=true) AS
  SELECT * FROM public.production_order_items r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()), 'production_order_items', to_jsonb(r.*));
CREATE VIEW sector_workspace.production_stage_readings WITH (security_barrier=true, security_invoker=true) AS
  SELECT * FROM public.production_stage_readings r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()), 'production_stage_readings', to_jsonb(r.*));
CREATE VIEW sector_workspace.production_pieces WITH (security_barrier=true, security_invoker=true) AS
  SELECT * FROM public.production_pieces r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()), 'production_pieces', to_jsonb(r.*));
CREATE VIEW sector_workspace.pcp_import_rows WITH (security_barrier=true, security_invoker=true) AS
  SELECT * FROM public.pcp_import_rows r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()), 'pcp_import_rows', to_jsonb(r.*));

-- Funções auxiliares copiadas da produção.
CREATE OR REPLACE FUNCTION public.production_metric_name_for_unit(p_unit text, p_cell text DEFAULT NULL::text)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog', 'public' AS $function$
  SELECT CASE p_unit
    WHEN 'sheets' THEN 'Chapas cortadas' WHEN 'meters' THEN 'Metros de bordo' WHEN 'covers' THEN 'Capas expedidas'
    ELSE CASE
      WHEN COALESCE(p_cell, '') ILIKE '%marcen%' THEN 'Peças de marcenaria'
      WHEN COALESCE(p_cell, '') ILIKE '%embalag%' THEN 'Peças embaladas'
      WHEN COALESCE(p_cell, '') ILIKE '%expedi%' THEN 'Peças expedidas'
      WHEN COALESCE(p_cell, '') ILIKE '%fura%' OR COALESCE(p_cell, '') ILIKE '%usin%' THEN 'Peças usinadas'
      ELSE 'Peças produzidas'
    END
  END $function$;
CREATE OR REPLACE FUNCTION public.production_metric_unit_for_cell(p_cell text DEFAULT NULL::text, p_step text DEFAULT NULL::text, p_operation text DEFAULT NULL::text)
 RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog', 'public' AS $function$
DECLARE v_text text := lower(concat_ws(' ', p_cell, p_step, p_operation));
BEGIN
  IF v_text ILIKE '%corte%' OR v_text ILIKE '%seccion%' THEN RETURN 'sheets'; END IF;
  IF v_text ILIKE '%bord%' OR v_text ILIKE '%coladeira%' THEN RETURN 'meters'; END IF;
  RETURN 'pieces';
END $function$;
CREATE OR REPLACE FUNCTION public.production_metric_unit_label(p_unit text)
 RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog', 'public' AS $function$
  SELECT CASE p_unit WHEN 'sheets' THEN 'chapas' WHEN 'meters' THEN 'metros' WHEN 'covers' THEN 'capas' ELSE 'peças' END $function$;

CREATE TABLE public.production_entries(
  id uuid PRIMARY KEY, cell text, produced integer, target integer, notes text, process_step text, order_item_id uuid,
  client_event_id text, operation_name text, metric_unit text, metric_unit_label text, metric_name text,
  planned_capacity numeric, planned_target numeric, realized_quantity numeric, difference_quantity numeric,
  efficiency_percent numeric, sheet_count numeric, edge_meters numeric, pieces_quantity numeric, covers_quantity numeric);
