-- Test-only schema derived from external-reconciliation/fixtures/schema.sql.
-- Original table column names/types/defaults captured 2026-10-17; current admin dependencies appended below.
-- Auth, sector ownership and batch refresh are isolated boundary fixtures.
CREATE ROLE authenticated;
CREATE ROLE anon;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA private;
CREATE SCHEMA sector_workspace;
CREATE SCHEMA extensions;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'authenticated') $$;

CREATE TABLE public.production_entries (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  "date" date NOT NULL,
  "shift" text NOT NULL,
  "cell" text NOT NULL,
  "hour" text NOT NULL,
  "produced" integer DEFAULT 0 NOT NULL,
  "target" integer DEFAULT 0 NOT NULL,
  "scrap" integer DEFAULT 0 NOT NULL,
  "downtime" integer DEFAULT 0 NOT NULL,
  "operator" text DEFAULT ''::text NOT NULL,
  "notes" text DEFAULT ''::text NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "order_id" uuid,
  "lot_id" uuid,
  "lot_item_id" uuid,
  "step_code" text,
  "route_step_id" uuid,
  "work_center_id" uuid,
  "order_number" text,
  "lot_code" text,
  "product_code" text,
  "product_name" text,
  "customer_name" text,
  "process_step" text,
  "station_name" text,
  "entry_mode" text DEFAULT 'manual'::text,
  "source" text DEFAULT 'manual_entry'::text,
  "occurrence_id" uuid,
  "approval_status" text DEFAULT 'valid'::text,
  "correction_of" uuid,
  "correction_reason" text,
  "corrected_by" text,
  "corrected_at" timestamp with time zone,
  "production_order_id" uuid,
  "order_item_id" uuid,
  "system_order_number" text,
  "customer_order_number" text,
  "load_number" text,
  "customer_code" text,
  "customer_legal_name" text,
  "customer_trade_name" text,
  "cnpj" text,
  "product_description" text,
  "route_code" text,
  "route_name" text,
  "finalization_date" date,
  "city" text,
  "state" text,
  "delivery_region" text,
  "mirror_quantity" numeric DEFAULT 0 NOT NULL,
  "pallet_number" text,
  "traceability_status" text DEFAULT 'limited'::text NOT NULL,
  "client_event_id" text,
  "operator_id" uuid,
  "environment_name" text,
  "operation_name" text,
  "metric_unit" text,
  "metric_unit_label" text,
  "metric_name" text,
  "planned_capacity" numeric DEFAULT 0 NOT NULL,
  "planned_target" numeric DEFAULT 0 NOT NULL,
  "realized_quantity" numeric DEFAULT 0 NOT NULL,
  "difference_quantity" numeric DEFAULT 0 NOT NULL,
  "efficiency_percent" numeric DEFAULT 0 NOT NULL,
  "sheet_count" numeric DEFAULT 0 NOT NULL,
  "edge_meters" numeric DEFAULT 0 NOT NULL,
  "pieces_quantity" numeric DEFAULT 0 NOT NULL,
  "covers_quantity" numeric DEFAULT 0 NOT NULL,
  "machine_id" uuid,
  "machine_name" text,
  "is_rework" boolean DEFAULT false NOT NULL,
  "rework_of_reading_id" uuid,
  "rework_reason" text,
  "pcp_import_batch_id" uuid,
  "operator_name_snapshot" text,
  "is_manual" boolean DEFAULT false,
  "unit_of_measure" text DEFAULT 'pecas'::text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.production_lots (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  "order_id" uuid NOT NULL,
  "lot_code" text NOT NULL,
  "lot_sequence" integer DEFAULT 1,
  "current_stage" text DEFAULT 'imported'::text,
  "status" text DEFAULT 'planned'::text NOT NULL,
  "priority" integer DEFAULT 5,
  "planned_start" timestamp with time zone,
  "planned_end" timestamp with time zone,
  "actual_start" timestamp with time zone,
  "actual_end" timestamp with time zone,
  "progress_percent" numeric(5,2) DEFAULT 0,
  "missing_count" integer DEFAULT 0,
  "rework_count" integer DEFAULT 0,
  "scrap_count" integer DEFAULT 0,
  "blocked_reason" text,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "order_number" text,
  "product_code" text,
  "product_name" text,
  "customer_name" text,
  "planned_quantity" integer DEFAULT 0,
  "current_status" text,
  "production_order_id" uuid,
  "product_description" text,
  "produced_quantity" numeric DEFAULT 0 NOT NULL,
  "approved_quantity" numeric DEFAULT 0 NOT NULL,
  "rejected_quantity" numeric DEFAULT 0 NOT NULL,
  "pending_quantity" numeric DEFAULT 0 NOT NULL,
  "current_step" text,
  "current_cell" text,
  "created_by" uuid,
  "pcp_import_batch_id" uuid,
  "customer_cover_id" uuid,
  "general_lot_code" text,
  "state_version" bigint DEFAULT 0 NOT NULL,
  "closed_at" timestamp with time zone,
  "retention_until" timestamp with time zone,
  "legal_hold" boolean DEFAULT false NOT NULL,
  "detail_archived_at" timestamp with time zone,
  "archive_manifest_id" uuid,
  "archive_storage_path" text
);

CREATE TABLE public.production_orders (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  "order_code" text NOT NULL,
  "customer_name" text DEFAULT ''::text NOT NULL,
  "customer_document" text,
  "promob_project_id" text,
  "promob_project_name" text,
  "source" text DEFAULT 'manual'::text NOT NULL,
  "delivery_date" date,
  "priority" integer DEFAULT 5,
  "status" text DEFAULT 'imported'::text NOT NULL,
  "notes" text,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "system_order_number" text,
  "customer_order_number" text,
  "order_number" text,
  "load_number" text,
  "customer_code" text,
  "customer_legal_name" text,
  "customer_trade_name" text,
  "cnpj" text,
  "city" text,
  "state" text,
  "delivery_region" text,
  "finalization_date" date
);

CREATE TABLE public.production_pieces (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  "piece_uid" text NOT NULL,
  "traceability_code" text NOT NULL,
  "production_order_id" uuid,
  "lot_id" uuid,
  "module_name" text,
  "environment" text,
  "piece_name" text DEFAULT ''::text NOT NULL,
  "description" text,
  "material" text,
  "color" text,
  "thickness" numeric(8,2),
  "width" numeric(8,2),
  "height" numeric(8,2),
  "length" numeric(8,2),
  "grain_direction" text,
  "edge_front" text,
  "edge_back" text,
  "edge_left" text,
  "edge_right" text,
  "requires_cut" boolean DEFAULT true,
  "requires_edge" boolean DEFAULT false,
  "requires_cnc" boolean DEFAULT false,
  "requires_joinery" boolean DEFAULT false,
  "requires_separation" boolean DEFAULT true,
  "requires_packaging" boolean DEFAULT true,
  "current_stage" text DEFAULT 'created'::text NOT NULL,
  "status" text DEFAULT 'created'::text NOT NULL,
  "source_origin" text DEFAULT 'manual'::text NOT NULL,
  "cut_plan_id" uuid,
  "cut_plan_item_id" uuid,
  "optimizer_reference" text,
  "original_piece_id" uuid,
  "is_replacement" boolean DEFAULT false,
  "is_blocked" boolean DEFAULT false,
  "block_reason" text,
  "blocked_at" timestamp with time zone,
  "blocked_by" uuid,
  "legacy_lot_item_id" uuid,
  "legacy_production_lot_item_id" uuid,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "route_template_id" uuid,
  "route_steps" text[],
  "completed_steps" text[] DEFAULT '{}'::text[] NOT NULL,
  "rework_status" text DEFAULT 'none'::text NOT NULL,
  "replacement_status" text DEFAULT 'none'::text NOT NULL,
  "packaging_status" text DEFAULT 'pending'::text NOT NULL,
  "volume_id" uuid,
  "quantity" integer DEFAULT 1 NOT NULL,
  "pcp_import_batch_id" uuid,
  "manual_joinery" boolean DEFAULT false NOT NULL,
  "manual_joinery_reason" text,
  "is_rework" boolean DEFAULT false,
  "lot_code" text,
  "order_number" text,
  "customer_name" text,
  "environment_name" text,
  "production_status" text,
  "lot_item_id" uuid,
  "item_id" uuid,
  "piece_code" text,
  "sequence_number" integer,
  "total_in_lot" integer,
  "is_active" boolean DEFAULT true,
  "general_lot_code" text
);

CREATE TABLE public.production_stage_readings (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  "lot_id" uuid NOT NULL,
  "item_id" uuid,
  "tag_id" uuid,
  "tag_value" text NOT NULL,
  "reader_type" text DEFAULT 'keyboard_barcode'::text NOT NULL,
  "reader_id" uuid,
  "reader_name" text,
  "station_id" text,
  "station_name" text,
  "step_name" text,
  "cell_name" text,
  "operator" text,
  "user_id" uuid,
  "shift" text,
  "date" date DEFAULT CURRENT_DATE NOT NULL,
  "hour" text DEFAULT to_char(now(), 'HH24:MI'::text) NOT NULL,
  "status" text NOT NULL,
  "event_type" text DEFAULT 'approved_scan'::text NOT NULL,
  "quantity" integer DEFAULT 1 NOT NULL,
  "occurrence_id" uuid,
  "notes" text,
  "rssi" numeric,
  "antenna_port" integer,
  "read_count" integer DEFAULT 1 NOT NULL,
  "first_seen_at" timestamp with time zone,
  "last_seen_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "production_order_id" uuid,
  "order_item_id" uuid,
  "client_event_id" text,
  "production_entry_id" uuid,
  "operator_id" uuid,
  "lot_code" text,
  "load_number" text,
  "order_number" text,
  "customer_name" text,
  "environment_name" text,
  "operation_name" text,
  "piece_code" text,
  "machine_id" uuid,
  "machine_name" text,
  "is_rework" boolean DEFAULT false NOT NULL,
  "rework_of_reading_id" uuid,
  "rework_reason" text,
  "piece_id" uuid,
  "production_cycle" integer DEFAULT 1 NOT NULL,
  "tag_type" text,
  "operator_name_snapshot" text,
  "entry_type" text DEFAULT 'coleta_fisica'::text,
  "traceability_type" text DEFAULT 'unitaria'::text,
  "is_manual" boolean DEFAULT false,
  "unit_of_measure" text DEFAULT 'pecas'::text,
  "general_lot_code" text,
  "lot_state_version" bigint,
  "raw_value" text GENERATED ALWAYS AS (tag_value) STORED,
  "traceability_code" text GENERATED ALWAYS AS (COALESCE(piece_code, tag_value)) STORED,
  "pipeline_version" smallint DEFAULT 2 NOT NULL
);

CREATE TABLE public.production_tags (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  "lot_id" uuid NOT NULL,
  "item_id" uuid,
  "tag_value" text NOT NULL,
  "tag_type" text DEFAULT 'barcode'::text NOT NULL,
  "tag_format" text DEFAULT 'custom'::text NOT NULL,
  "epc_code" text,
  "tid_code" text,
  "barcode_value" text,
  "qr_value" text,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "piece_id" uuid
);

CREATE TABLE public.profiles (
  "id" uuid NOT NULL PRIMARY KEY,
  "name" text DEFAULT ''::text NOT NULL,
  "email" text DEFAULT ''::text NOT NULL,
  "role" text DEFAULT 'operator'::text NOT NULL,
  "cell" text DEFAULT ''::text NOT NULL,
  "permissions" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "dashboard_layout" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "active" boolean DEFAULT true,
  "receives_alerts" boolean DEFAULT true,
  "receives_daily_report" boolean DEFAULT false,
  "receives_trace_report" boolean DEFAULT false,
  "receives_shipping_report" boolean DEFAULT false,
  "report_send_time" time without time zone,
  "report_frequency" text DEFAULT 'daily'::text,
  "extra_emails" text[] DEFAULT '{}'::text[],
  "managed_cells" text[] DEFAULT '{}'::text[],
  "report_delivery_enabled" boolean DEFAULT false NOT NULL,
  "permission_version" integer DEFAULT 1 NOT NULL,
  "access_scope" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "report_email" text,
  "report_phone" text
);

CREATE TABLE public.promob_import_batches (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  "integration_id" uuid,
  "source_type" text DEFAULT 'xml_upload'::text NOT NULL,
  "file_name" text,
  "file_hash" text,
  "promob_project_code" text,
  "promob_project_name" text,
  "customer_name" text,
  "order_code" text,
  "raw_xml_storage_path" text,
  "raw_json_storage_path" text,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "error_message" text,
  "imported_by" uuid,
  "imported_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now(),
  "file_size" bigint,
  "total_parts" integer DEFAULT 0,
  "total_errors" integer DEFAULT 0,
  "total_warnings" integer DEFAULT 0,
  "validated_at" timestamp with time zone,
  "generated_op_id" uuid,
  "retention_until" timestamp with time zone,
  "backup_status" text DEFAULT 'pending'::text,
  "notes" text,
  "source_format" text,
  "mapping_profile" text,
  "mapping_version" integer,
  "total_lines" integer,
  "valid_lines" integer,
  "empty_lines" integer,
  "duplicate_lines" integer,
  "error_details" jsonb,
  "general_lot_code" text,
  "completed_parts" integer DEFAULT 0 NOT NULL,
  "pending_parts" integer DEFAULT 0 NOT NULL,
  "progress_percent" numeric(5,2) DEFAULT 0 NOT NULL,
  "total_operations" bigint DEFAULT 0 NOT NULL,
  "completed_operations" bigint DEFAULT 0 NOT NULL,
  "client_lots_count" integer DEFAULT 0 NOT NULL,
  "customers_count" integer DEFAULT 0 NOT NULL,
  "original_storage_path" text,
  "normalized_storage_prefix" text,
  "manifest_storage_path" text,
  "parser_version" text,
  "backup_verified_at" timestamp with time zone,
  "collection_snapshot_updated_at" timestamp with time zone
);

CREATE TABLE public.quality_nonconformities (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  "nc_code" text,
  "piece_id" uuid,
  "reading_id" uuid,
  "occurrence_id" uuid,
  "defect_id" uuid,
  "defect_code" text,
  "defect_name" text,
  "quantity" integer DEFAULT 1,
  "severity" text DEFAULT 'medium'::text,
  "disposition" text DEFAULT 'scrap'::text,
  "status" text DEFAULT 'open'::text,
  "lot_id" uuid,
  "lot_code" text,
  "production_order_id" uuid,
  "order_number" text,
  "customer_name" text,
  "environment_name" text,
  "cell_id" uuid,
  "cell_name" text,
  "stage_name" text,
  "machine_id" uuid,
  "operator_id" uuid,
  "operator_name" text,
  "notes" text,
  "client_event_id" uuid,
  "related_replacement_id" uuid,
  "closed_at" timestamp with time zone,
  "closed_by" uuid,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now(),
  "six_m_category" text DEFAULT 'Método'::text,
  "detected_at" timestamp with time zone DEFAULT now() NOT NULL,
  "opened_at" timestamp with time zone DEFAULT now() NOT NULL,
  "owner_id" uuid,
  "deadline" timestamp with time zone,
  "related_rework_id" uuid
);

CREATE TABLE public.replacement_orders (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  "original_piece_id" uuid NOT NULL,
  "replacement_piece_id" uuid,
  "reason" text NOT NULL,
  "priority" text DEFAULT 'high'::text NOT NULL,
  "lot_id" uuid,
  "production_order_id" uuid,
  "status" text DEFAULT 'Reposição em produção'::text NOT NULL,
  "created_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "replacement_code" text,
  "lot_code" text,
  "order_number" text,
  "customer_name" text,
  "environment_name" text,
  "operator_id" uuid,
  "operator_name" text,
  "requester_id" uuid,
  "notes" text,
  "defect_id" uuid,
  "defect_name" text,
  "origin_cell_id" uuid,
  "origin_cell_name" text,
  "rejection_stage" text,
  "approver_id" uuid,
  "approved_at" timestamp with time zone,
  "released_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "cancelled_at" timestamp with time zone,
  "general_lot_code" text,
  "replacement_barcode" text,
  "approved_cells" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "approval_entry_count" integer DEFAULT 0 NOT NULL,
  "route_steps" text[]
);

CREATE TABLE public.rework_orders (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  "original_piece_id" uuid NOT NULL,
  "replacement_piece_id" uuid,
  "reason_id" uuid NOT NULL,
  "reported_by" uuid,
  "reported_at" timestamp with time zone DEFAULT now() NOT NULL,
  "stage_at_damage" text NOT NULL,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "notes" text
);

CREATE TABLE public.routing_steps (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "sequence" integer NOT NULL,
  "cell_id" uuid,
  "active" boolean DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now(),
  "updated_at" timestamp with time zone DEFAULT now()
);

CREATE TABLE public.sectors (
  "id" uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  "name" text NOT NULL,
  "description" text DEFAULT ''::text NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_by" uuid
);

CREATE TABLE private.ws_ownership(relation_name text NOT NULL,resource_id uuid NOT NULL,sector_id uuid NOT NULL REFERENCES public.sectors(id),source text DEFAULT 'fixture',PRIMARY KEY(relation_name,resource_id));
-- The relevant production indexes are part of the real-shaped scale fixture.
CREATE INDEX idx_production_lots_batch_code ON public.production_lots(pcp_import_batch_id,lot_code);
CREATE INDEX idx_production_pieces_batch_lot ON public.production_pieces(pcp_import_batch_id,lot_id);
CREATE INDEX idx_stage_readings_piece_status ON public.production_stage_readings(piece_id,status) INCLUDE(step_name) WHERE piece_id IS NOT NULL;
CREATE UNIQUE INDEX uq_stage_readings_piece_step_cycle_approved ON public.production_stage_readings(piece_id,step_name,production_cycle) WHERE status='approved' AND piece_id IS NOT NULL AND step_name IS NOT NULL;
CREATE INDEX idx_replacement_orders_original_status ON public.replacement_orders(original_piece_id,status);
CREATE INDEX idx_replacement_orders_active_piece ON public.replacement_orders(replacement_piece_id,status,created_at DESC) WHERE replacement_piece_id IS NOT NULL AND status IN('approved','released','in_production');
CREATE TABLE private.test_sector_grants(profile_id uuid REFERENCES public.profiles(id),sector_id uuid REFERENCES public.sectors(id),PRIMARY KEY(profile_id,sector_id));
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$
 SELECT nullif(current_setting('test.sector',true),'')::uuid
$$;
CREATE FUNCTION private.sector_can_read(p_sector uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT auth.role()='service_role' OR EXISTS(SELECT 1 FROM private.test_sector_grants g JOIN public.profiles p ON p.id=g.profile_id WHERE g.profile_id=auth.uid() AND p.active AND g.sector_id=p_sector)
$$;
CREATE FUNCTION private.ws_matches(p_relation text,p_row jsonb) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM private.ws_ownership o WHERE o.relation_name=p_relation AND o.resource_id=(p_row->>'id')::uuid AND o.sector_id=private.ws_requested_sector() AND private.sector_can_read(o.sector_id))
$$;
CREATE FUNCTION private.ws_matches_in_sector(p_sector uuid,p_relation text,p_row jsonb) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM private.ws_ownership o WHERE o.relation_name=p_relation AND o.resource_id=(p_row->>'id')::uuid AND o.sector_id=p_sector AND private.sector_can_read(o.sector_id))
$$;
CREATE FUNCTION private.ws_infer_sector(p_relation text,p_row jsonb) RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT o.sector_id FROM private.ws_ownership o WHERE o.relation_name=p_relation AND o.resource_id=(p_row->>'id')::uuid),
 (SELECT o.sector_id FROM private.ws_ownership o WHERE o.relation_name='production_pieces' AND o.resource_id=coalesce(p_row->>'original_piece_id',p_row->>'piece_id')::uuid),
 (SELECT o.sector_id FROM private.ws_ownership o WHERE o.relation_name='promob_import_batches' AND o.resource_id=(p_row->>'pcp_import_batch_id')::uuid),
 (SELECT o.sector_id FROM private.ws_ownership o WHERE o.relation_name='production_lots' AND o.resource_id=(p_row->>'lot_id')::uuid))
$$;
CREATE FUNCTION private.ws_guard_write() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE row_data jsonb; sector uuid;
BEGIN
 row_data:=CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
 sector:=private.ws_infer_sector(TG_TABLE_NAME,row_data);
 IF sector IS NULL OR sector IS DISTINCT FROM private.ws_requested_sector() OR NOT private.sector_can_read(sector) THEN RAISE EXCEPTION 'WORKSPACE_SECTOR_FORBIDDEN' USING ERRCODE='42501'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES(TG_TABLE_NAME,(row_data->>'id')::uuid,sector) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
CREATE FUNCTION private.assert_sector_global_read() RETURNS void LANGUAGE plpgsql STABLE AS $$
BEGIN IF NOT coalesce(private.sector_can_read(private.ws_requested_sector()),false) THEN RAISE EXCEPTION 'SECTOR_ACCESS_DENIED' USING ERRCODE='42501'; END IF; END $$;
CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT role FROM public.profiles WHERE id=auth.uid() AND active $$;
CREATE FUNCTION public.has_permission(p_key text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$ SELECT coalesce(permissions->p_key='true'::jsonb,false) FROM public.profiles WHERE id=auth.uid() AND active $$;
CREATE FUNCTION public.can_view_order_consultation() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT public.has_permission('view_order_consultation') $$;
CREATE FUNCTION private.collection_immediate_context_active_v3() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE private.test_refresh_calls(batch_id uuid,created_at timestamptz DEFAULT clock_timestamp());
CREATE TABLE public.system_audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid,action text,entity text,entity_id text,metadata jsonb,success boolean,created_at timestamptz DEFAULT now());
-- The harness installs the current real JSONB refresh function; no refresh stub is defined.
CREATE FUNCTION public.current_profile_page_action_not_denied(p_view text,p_action text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(public.get_my_role()='admin',false) OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid() AND ((p.permissions ? p_view AND p.permissions->p_view<>'true'::jsonb) OR (p.permissions ? p_action AND p.permissions->p_action<>'true'::jsonb))) $$;
GRANT USAGE ON SCHEMA public,auth,private,sector_workspace,extensions TO authenticated,anon,service_role;
GRANT SELECT ON public.profiles,public.sectors TO authenticated;

ALTER TABLE public.production_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_sector_scope ON public.production_entries TO authenticated USING(private.ws_matches('production_entries',to_jsonb(production_entries))) WITH CHECK(private.ws_matches('production_entries',to_jsonb(production_entries)));
CREATE VIEW sector_workspace.production_entries WITH(security_barrier=true) AS SELECT * FROM public.production_entries WHERE private.ws_matches('production_entries',to_jsonb(production_entries));
GRANT SELECT ON sector_workspace.production_entries TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.production_entries TO authenticated;

ALTER TABLE public.production_lots ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_sector_scope ON public.production_lots TO authenticated USING(private.ws_matches('production_lots',to_jsonb(production_lots))) WITH CHECK(private.ws_matches('production_lots',to_jsonb(production_lots)));
CREATE VIEW sector_workspace.production_lots WITH(security_barrier=true) AS SELECT * FROM public.production_lots WHERE private.ws_matches('production_lots',to_jsonb(production_lots));
GRANT SELECT ON sector_workspace.production_lots TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.production_lots TO authenticated;

ALTER TABLE public.production_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_sector_scope ON public.production_orders TO authenticated USING(private.ws_matches('production_orders',to_jsonb(production_orders))) WITH CHECK(private.ws_matches('production_orders',to_jsonb(production_orders)));
CREATE VIEW sector_workspace.production_orders WITH(security_barrier=true) AS SELECT * FROM public.production_orders WHERE private.ws_matches('production_orders',to_jsonb(production_orders));
GRANT SELECT ON sector_workspace.production_orders TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.production_orders TO authenticated;

ALTER TABLE public.production_pieces ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_sector_scope ON public.production_pieces TO authenticated USING(private.ws_matches('production_pieces',to_jsonb(production_pieces))) WITH CHECK(private.ws_matches('production_pieces',to_jsonb(production_pieces)));
CREATE VIEW sector_workspace.production_pieces WITH(security_barrier=true) AS SELECT * FROM public.production_pieces WHERE private.ws_matches('production_pieces',to_jsonb(production_pieces));
GRANT SELECT ON sector_workspace.production_pieces TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.production_pieces TO authenticated;

ALTER TABLE public.production_stage_readings ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_sector_scope ON public.production_stage_readings TO authenticated USING(private.ws_matches('production_stage_readings',to_jsonb(production_stage_readings))) WITH CHECK(private.ws_matches('production_stage_readings',to_jsonb(production_stage_readings)));
CREATE VIEW sector_workspace.production_stage_readings WITH(security_barrier=true) AS SELECT * FROM public.production_stage_readings WHERE private.ws_matches('production_stage_readings',to_jsonb(production_stage_readings));
GRANT SELECT ON sector_workspace.production_stage_readings TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.production_stage_readings TO authenticated;

ALTER TABLE public.production_tags ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_sector_scope ON public.production_tags TO authenticated USING(private.ws_matches('production_tags',to_jsonb(production_tags))) WITH CHECK(private.ws_matches('production_tags',to_jsonb(production_tags)));
CREATE VIEW sector_workspace.production_tags WITH(security_barrier=true) AS SELECT * FROM public.production_tags WHERE private.ws_matches('production_tags',to_jsonb(production_tags));
GRANT SELECT ON sector_workspace.production_tags TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.production_tags TO authenticated;

ALTER TABLE public.promob_import_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_sector_scope ON public.promob_import_batches TO authenticated USING(private.ws_matches('promob_import_batches',to_jsonb(promob_import_batches))) WITH CHECK(private.ws_matches('promob_import_batches',to_jsonb(promob_import_batches)));
CREATE VIEW sector_workspace.promob_import_batches WITH(security_barrier=true) AS SELECT * FROM public.promob_import_batches WHERE private.ws_matches('promob_import_batches',to_jsonb(promob_import_batches));
GRANT SELECT ON sector_workspace.promob_import_batches TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.promob_import_batches TO authenticated;

ALTER TABLE public.quality_nonconformities ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_sector_scope ON public.quality_nonconformities TO authenticated USING(private.ws_matches('quality_nonconformities',to_jsonb(quality_nonconformities))) WITH CHECK(private.ws_matches('quality_nonconformities',to_jsonb(quality_nonconformities)));
CREATE VIEW sector_workspace.quality_nonconformities WITH(security_barrier=true) AS SELECT * FROM public.quality_nonconformities WHERE private.ws_matches('quality_nonconformities',to_jsonb(quality_nonconformities));
GRANT SELECT ON sector_workspace.quality_nonconformities TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.quality_nonconformities TO authenticated;

ALTER TABLE public.replacement_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_sector_scope ON public.replacement_orders TO authenticated USING(private.ws_matches('replacement_orders',to_jsonb(replacement_orders))) WITH CHECK(private.ws_matches('replacement_orders',to_jsonb(replacement_orders)));
CREATE VIEW sector_workspace.replacement_orders WITH(security_barrier=true) AS SELECT * FROM public.replacement_orders WHERE private.ws_matches('replacement_orders',to_jsonb(replacement_orders));
GRANT SELECT ON sector_workspace.replacement_orders TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.replacement_orders TO authenticated;

ALTER TABLE public.rework_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_sector_scope ON public.rework_orders TO authenticated USING(private.ws_matches('rework_orders',to_jsonb(rework_orders))) WITH CHECK(private.ws_matches('rework_orders',to_jsonb(rework_orders)));
CREATE VIEW sector_workspace.rework_orders WITH(security_barrier=true) AS SELECT * FROM public.rework_orders WHERE private.ws_matches('rework_orders',to_jsonb(rework_orders));
GRANT SELECT ON sector_workspace.rework_orders TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.rework_orders TO authenticated;
CREATE VIEW sector_workspace.profiles AS SELECT * FROM public.profiles WHERE id=auth.uid();
GRANT SELECT ON sector_workspace.profiles TO authenticated;
-- Retained PCP origins and private image metadata used by equivalence checks.
CREATE TABLE public.pcp_import_rows (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  batch_id uuid NOT NULL,
  row_number integer NOT NULL,
  raw_cells jsonb NOT NULL DEFAULT '[]',
  normalized_payload jsonb NOT NULL DEFAULT '{}',
  barcode_normalized text,
  UNIQUE(batch_id,row_number)
);
CREATE TABLE public.pcp_piece_images (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  batch_id uuid NOT NULL,
  file_key text NOT NULL,
  sha256 text,
  UNIQUE(batch_id,file_key)
);

-- Current read-side dependencies. Only fields consumed by the real route and metrics
-- functions are modeled here; this is not a copy of every production policy.
CREATE TABLE public.cells(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,active boolean DEFAULT true);
CREATE TABLE public.production_lot_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),lot_id uuid,edge_meters numeric);
CREATE TABLE public.lot_step_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),lot_id uuid,event_type text,quantity numeric,step_code text);
CREATE TABLE public.manual_production_records(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),pcp_import_batch_id uuid,lot_id uuid,production_order_id uuid,
 stage_code text,quantity numeric,traceability_type text,status text DEFAULT 'approved');
CREATE TABLE public.production_stage_policies(stage_code text PRIMARY KEY,
 traceable_collection_required boolean,manual_quantity_allowed boolean);
INSERT INTO public.production_stage_policies VALUES
 ('cut',true,true),('edge',true,true),('drill',true,true),('cnc',true,true),('joinery',true,true),
 ('separation',true,true),('packaging',true,true),('shipping',true,false),('canal',true,false);
CREATE FUNCTION public.normalize_production_name(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT regexp_replace(lower(translate($1,'áàâãéêíóôõúç','aaaaeeiooouc')),'[^a-z0-9]','','g') $$;
ALTER TABLE public.pcp_piece_images ADD COLUMN diagram_analysis jsonb;
CREATE TABLE IF NOT EXISTS public.quality_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nonconformity_id uuid NOT NULL REFERENCES public.quality_nonconformities(id) ON DELETE CASCADE,
  action_type text NOT NULL DEFAULT 'corrective'
    CHECK (action_type IN ('containment', 'corrective', 'preventive')),
  what text NOT NULL,
  why text,
  where_location text,
  when_deadline timestamptz,
  who_owner_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  who_owner_name text,
  how text,
  how_much numeric DEFAULT 0,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'in_progress', 'completed', 'verified', 'cancelled')),
  evidence_url text,
  result_notes text,
  efficacy_verified boolean NOT NULL DEFAULT false,
  efficacy_verified_at timestamptz,
  efficacy_verified_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);


-- Synthetic authorization mirrors the explicit sector boundary of this fixture.
ALTER TABLE public.quality_actions ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_sector_scope ON public.quality_actions TO authenticated
 USING(private.ws_matches('quality_actions',to_jsonb(quality_actions)))
 WITH CHECK(private.ws_matches('quality_actions',to_jsonb(quality_actions)));
CREATE VIEW sector_workspace.quality_actions WITH(security_barrier=true) AS
 SELECT * FROM public.quality_actions WHERE private.ws_matches('quality_actions',to_jsonb(quality_actions));
GRANT SELECT ON sector_workspace.quality_actions TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.quality_actions TO authenticated;
ALTER TABLE public.manual_production_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY fixture_sector_scope ON public.manual_production_records TO authenticated
 USING(private.ws_matches('manual_production_records',to_jsonb(manual_production_records)))
 WITH CHECK(private.ws_matches('manual_production_records',to_jsonb(manual_production_records)));
CREATE VIEW sector_workspace.manual_production_records WITH(security_barrier=true) AS
 SELECT * FROM public.manual_production_records WHERE private.ws_matches('manual_production_records',to_jsonb(manual_production_records));
GRANT SELECT ON sector_workspace.manual_production_records TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.manual_production_records TO authenticated;
CREATE TABLE private.test_hidden_lots(profile_id uuid,lot_id uuid);
GRANT SELECT ON private.test_hidden_lots TO authenticated;
CREATE FUNCTION public.current_profile_readable_lot_ids() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
 SELECT id FROM sector_workspace.production_lots
 WHERE NOT EXISTS(SELECT 1 FROM private.test_hidden_lots hidden
  WHERE hidden.profile_id=auth.uid() AND hidden.lot_id=production_lots.id)
$$;

-- Verbatim production quality business guards from 20261001150724; no bypass.
create or replace function public.validate_quality_action_cycle_v1()
returns trigger language plpgsql security invoker set search_path = public, pg_temp as $$
declare nc_status text;
begin
 select status into nc_status from public.quality_nonconformities where id=new.nonconformity_id for update;
 if nc_status is null or nc_status='closed' then raise exception 'NC indisponível ou encerrada: não é possível alterar ações.'; end if;
 if nullif(btrim(new.what),'') is null or nullif(btrim(new.who_owner_name),'') is null or new.when_deadline is null then raise exception 'Informe ação, responsável e prazo.'; end if;
 if new.status in ('completed','verified','cancelled') and nullif(btrim(new.result_notes),'') is null then raise exception 'Registre a evidência/resultado ou a justificativa de cancelamento.'; end if;
 if new.status='verified' then
   if not new.efficacy_verified then raise exception 'Confirme a eficácia após a execução.'; end if;
   new.efficacy_verified_at := now(); new.efficacy_verified_by := auth.uid();
 else
   new.efficacy_verified := false; new.efficacy_verified_at := null; new.efficacy_verified_by := null;
 end if;
 return new;
end $$;
revoke all on function public.validate_quality_action_cycle_v1() from public,anon,authenticated;
create trigger quality_action_cycle_v1 before insert or update on public.quality_actions for each row execute function public.validate_quality_action_cycle_v1();
create or replace function public.validate_quality_nc_closure_v1()
returns trigger language plpgsql security invoker set search_path = public, pg_temp as $$
begin
 if new.status='closed' and old.status is distinct from 'closed' then
   if nullif(btrim(new.notes),'') is null or new.notes is not distinct from old.notes then raise exception 'Informe a justificativa e o resultado do encerramento.'; end if;
   if exists(select 1 from public.quality_actions a where a.nonconformity_id=new.id and a.status<>'cancelled' and (a.status<>'verified' or not a.efficacy_verified)) then raise exception 'Conclua e verifique a eficácia das ações antes de encerrar a NC.'; end if;
   new.closed_at:=now(); new.closed_by:=auth.uid();
 end if;
 return new;
end $$;
revoke all on function public.validate_quality_nc_closure_v1() from public,anon,authenticated;
create trigger quality_nc_closure_v1 before update on public.quality_nonconformities for each row execute function public.validate_quality_nc_closure_v1();
