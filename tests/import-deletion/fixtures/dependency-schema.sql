-- Columns and foreign keys captured from production on 2026-10-18.
-- Constraints unrelated to the selected dependency graph are intentionally absent.
CREATE TABLE "public"."backup_files"(
 "id" uuid,
 "backup_policy_id" uuid,
 "order_id" uuid,
 "lot_id" uuid,
 "import_batch_id" uuid,
 "file_name" text,
 "file_type" text,
 "storage_path" text,
 "file_size" bigint,
 "checksum" text,
 "revision" integer,
 "generated_by" uuid,
 "generated_at" timestamp with time zone,
 "expires_at" timestamp with time zone,
 "status" text,
 "error_message" text,
 "created_at" timestamp with time zone,
 "external_storage_provider" text,
 "external_storage_path" text,
 "external_file_id" text,
 "external_web_url" text,
 "external_synced_at" timestamp with time zone,
 "external_sync_status" text,
 "external_sync_error" text
);
CREATE TABLE "public"."collection_projection_outbox"(
 "id" uuid,
 "client_event_id" text,
 "projection_revision" integer,
 "projection_kind" text,
 "previous_decision" text,
 "reading_id" uuid,
 "piece_id" uuid,
 "lot_id" uuid,
 "cell_id" uuid,
 "machine_id" uuid,
 "operator_id" uuid,
 "shift_id" uuid,
 "shift_snapshot" text,
 "step_code" text,
 "decision" text,
 "quantity" integer,
 "payload" jsonb,
 "created_at" timestamp with time zone,
 "available_at" timestamp with time zone,
 "attempt_count" integer,
 "projected_at" timestamp with time zone,
 "projection_lag_ms" numeric(14,3),
 "queue_message_id" bigint,
 "last_error_code" text,
 "dead_lettered_at" timestamp with time zone,
 "ui_notified_at" timestamp with time zone
);
CREATE TABLE "public"."manual_production_records"(
 "id" uuid,
 "type" text,
 "general_lot_code" text,
 "cell_name" text,
 "shift" text,
 "operator" text,
 "quantity" integer,
 "unit_of_measure" text,
 "cascade_all_cells" boolean,
 "notes" text,
 "customer_name" text,
 "status" text,
 "created_at" timestamp with time zone,
 "production_date" date,
 "stage_code" text,
 "traceability_type" text,
 "created_by" uuid,
 "client_event_id" text,
 "pcp_import_batch_id" uuid,
 "production_entry_id" uuid,
 "metadata" jsonb
);
CREATE TABLE "public"."occurrences"(
 "id" uuid,
 "date" date,
 "shift" text,
 "cell" text,
 "reason" text,
 "downtime" integer,
 "operator" text,
 "notes" text,
 "created_by" uuid,
 "created_at" timestamp with time zone,
 "order_id" uuid,
 "lot_id" uuid,
 "lot_item_id" uuid,
 "step_code" text,
 "reason_category" text,
 "affects_traceability" boolean,
 "production_order_id" uuid,
 "order_item_id" uuid,
 "stage_reading_id" uuid,
 "tag_value" text,
 "lot_code" text,
 "severity" text,
 "status" text,
 "collection_event_id" uuid,
 "load_number" text,
 "order_number" text,
 "customer_name" text,
 "environment_name" text,
 "piece_code" text,
 "operation_name" text,
 "occurrence_type" text,
 "started_at" timestamp with time zone,
 "ended_at" timestamp with time zone,
 "duration_minutes" numeric,
 "cell_id" uuid,
 "machine_id" uuid,
 "downtime_reason_id" uuid,
 "piece_id" uuid,
 "client_event_id" uuid,
 "operator_id" uuid,
 "downtime_reason_code" text,
 "source" text,
 "updated_at" timestamp with time zone
);
CREATE TABLE "public"."packing_volume_items"(
 "id" uuid,
 "volume_id" uuid,
 "piece_id" uuid,
 "traceability_code" text,
 "scanned_by" uuid,
 "scanned_at" timestamp with time zone
);
CREATE TABLE "public"."pcp_import_logs"(
 "id" uuid,
 "import_file_id" uuid,
 "user_id" uuid,
 "action" text,
 "message" text,
 "severity" text,
 "created_at" timestamp with time zone,
 "metadata_json" jsonb
);
CREATE TABLE "public"."pcp_import_rows"(
 "id" uuid,
 "batch_id" uuid,
 "row_number" integer,
 "raw_cells" jsonb,
 "normalized_payload" jsonb,
 "barcode_raw" text,
 "barcode_normalized" text,
 "validation_status" text,
 "validation_errors" jsonb,
 "mapping_version" integer,
 "row_hash" text,
 "created_at" timestamp with time zone
);
CREATE TABLE "public"."pcp_piece_images"(
 "id" uuid,
 "batch_id" uuid,
 "file_key" text,
 "original_name" text,
 "storage_path" text,
 "content_type" text,
 "byte_size" bigint,
 "sha256" text,
 "uploaded_by" uuid,
 "created_at" timestamp with time zone,
 "diagram_analysis" jsonb
);
CREATE TABLE "private"."external_packaging_decisions"(
 "id" bigint,
 "import_id" uuid,
 "root_piece_id" uuid,
 "piece_id" uuid,
 "source_row" integer,
 "identifier" text,
 "source_machining" text,
 "match_method" text,
 "action" text,
 "reason" text,
 "before_state" jsonb,
 "route_prefix" text[],
 "processed" boolean,
 "replacement_order_id" uuid,
 "result" text,
 "apply_before_state" jsonb,
 "after_state" jsonb,
 "processed_at" timestamp with time zone,
 "source_description" text,
 "source_customer" text,
 "source_quantity" integer,
 "source_unit" integer,
 "match_context" jsonb
);
CREATE TABLE "private"."external_packaging_evidence"(
 "import_id" uuid,
 "piece_id" uuid,
 "step_code" text,
 "proven" boolean,
 "created_at" timestamp with time zone
);
CREATE TABLE "private"."external_packaging_imports"(
 "id" uuid,
 "batch_id" uuid,
 "sector_id" uuid,
 "file_name" text,
 "file_hash" text,
 "file_bytes" bytea,
 "mapping" jsonb,
 "state" text,
 "created_by" uuid,
 "created_at" timestamp with time zone,
 "confirmed_at" timestamp with time zone,
 "completed_at" timestamp with time zone,
 "summary" jsonb,
 "fingerprint" text,
 "is_active" boolean
);
CREATE TABLE "private"."ws_ownership"(
 "relation_name" text,
 "resource_id" text,
 "sector_id" uuid,
 "source" text,
 "created_at" timestamp with time zone
);
CREATE TABLE "public"."production_archive_manifests"(
 "id" uuid,
 "job_id" uuid,
 "lot_id" uuid,
 "storage_bucket" text,
 "storage_path" text,
 "content_type" text,
 "schema_version" integer,
 "sha256" text,
 "object_size_bytes" bigint,
 "row_counts" jsonb,
 "archived_at" timestamp with time zone,
 "verified_at" timestamp with time zone,
 "purged_at" timestamp with time zone,
 "retention_until" timestamp with time zone,
 "deleted_at" timestamp with time zone,
 "deletion_tombstone" jsonb,
 "status" text,
 "legal_hold" boolean,
 "created_at" timestamp with time zone,
 "updated_at" timestamp with time zone
);
CREATE TABLE "public"."production_collection_events"(
 "id" uuid,
 "client_event_id" text,
 "raw_value" text,
 "normalized_value" text,
 "reader_type" text,
 "operator_id" uuid,
 "operator_name" text,
 "cell_name" text,
 "shift" text,
 "date" date,
 "hour" text,
 "status" text,
 "result_status" text,
 "reading_id" uuid,
 "production_entry_id" uuid,
 "lot_id" uuid,
 "production_order_id" uuid,
 "error_message" text,
 "payload" jsonb,
 "created_at_client" timestamp with time zone,
 "created_at" timestamp with time zone,
 "processed_at" timestamp with time zone,
 "registration" text,
 "operation_name" text,
 "order_item_id" uuid,
 "lot_code" text,
 "load_number" text,
 "order_number" text,
 "customer_name" text,
 "environment_name" text,
 "piece_code" text,
 "machine_id" uuid,
 "machine_name" text,
 "station_name" text,
 "enqueue_duration_ms" numeric,
 "sync_started_at" timestamp with time zone,
 "sync_finished_at" timestamp with time zone,
 "sync_duration_ms" numeric,
 "updated_at" timestamp with time zone,
 "piece_id" uuid,
 "device_id" text,
 "pcp_import_batch_id" uuid,
 "result_payload" jsonb,
 "attempt_count" integer,
 "last_attempt_at" timestamp with time zone,
 "operator_session_id" uuid,
 "cell_id" uuid,
 "operator_registration_snapshot" text,
 "machine_name_snapshot" text,
 "station_name_snapshot" text,
 "shift_snapshot" text,
 "server_received_at" timestamp with time zone,
 "operator_name_snapshot" text,
 "entry_type" text,
 "traceability_type" text,
 "is_manual" boolean,
 "unit_of_measure" text,
 "general_lot_code" text,
 "lot_state_version" bigint,
 "broadcasted_at" timestamp with time zone,
 "broadcast_error" text,
 "occurred_at" timestamp with time zone,
 "timestamp_adjusted" boolean,
 "reason_code" text,
 "pipeline_version" smallint,
 "decision_committed_at" timestamp with time zone,
 "projected_at" timestamp with time zone,
 "final_reason_code" text
);
CREATE TABLE "public"."production_entries"(
 "id" uuid,
 "date" date,
 "shift" text,
 "cell" text,
 "hour" text,
 "produced" integer,
 "target" integer,
 "scrap" integer,
 "downtime" integer,
 "operator" text,
 "notes" text,
 "created_by" uuid,
 "created_at" timestamp with time zone,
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
 "entry_mode" text,
 "source" text,
 "occurrence_id" uuid,
 "approval_status" text,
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
 "mirror_quantity" numeric,
 "pallet_number" text,
 "traceability_status" text,
 "client_event_id" text,
 "operator_id" uuid,
 "environment_name" text,
 "operation_name" text,
 "metric_unit" text,
 "metric_unit_label" text,
 "metric_name" text,
 "planned_capacity" numeric,
 "planned_target" numeric,
 "realized_quantity" numeric,
 "difference_quantity" numeric,
 "efficiency_percent" numeric,
 "sheet_count" numeric,
 "edge_meters" numeric,
 "pieces_quantity" numeric,
 "covers_quantity" numeric,
 "machine_id" uuid,
 "machine_name" text,
 "is_rework" boolean,
 "rework_of_reading_id" uuid,
 "rework_reason" text,
 "pcp_import_batch_id" uuid,
 "operator_name_snapshot" text,
 "is_manual" boolean,
 "unit_of_measure" text,
 "updated_at" timestamp with time zone
);
CREATE TABLE "public"."production_events"(
 "id" uuid,
 "piece_id" uuid,
 "traceability_code" text,
 "production_order_id" uuid,
 "lot_id" uuid,
 "event_type" text,
 "from_stage" text,
 "to_stage" text,
 "cell_name" text,
 "machine_id" text,
 "device_id" text,
 "operator_id" uuid,
 "event_status" text,
 "rejection_reason" text,
 "reading_source" text,
 "barcode_raw_value" text,
 "notes" text,
 "metadata" jsonb,
 "legacy_stage_reading_id" uuid,
 "created_at" timestamp with time zone,
 "operator_name_snapshot" text
);
CREATE TABLE "public"."production_lot_items"(
 "id" uuid,
 "lot_id" uuid,
 "source_lot_item_id" uuid,
 "item_code" text,
 "product_code" text,
 "product_name" text,
 "current_step" text,
 "current_cell" text,
 "status" text,
 "created_at" timestamp with time zone,
 "updated_at" timestamp with time zone,
 "lot_code" text,
 "load_number" text,
 "order_number" text,
 "customer_name" text,
 "environment_name" text,
 "sheet_count" numeric,
 "edge_meters" numeric,
 "pieces_quantity" numeric,
 "covers_quantity" numeric,
 "rework_count" integer,
 "last_rejection_reading_id" uuid,
 "last_rejection_reason" text
);
CREATE TABLE "public"."production_lot_stage_counter_shards"(
 "lot_id" uuid,
 "step_code" text,
 "shard_number" smallint,
 "approved_count" bigint,
 "rejected_count" bigint,
 "blocked_count" bigint,
 "duplicated_count" bigint,
 "pending_review_count" bigint,
 "quantity_total" bigint,
 "state_version" bigint,
 "updated_at" timestamp with time zone
);
CREATE TABLE "public"."production_lots"(
 "id" uuid,
 "order_id" uuid,
 "lot_code" text,
 "lot_sequence" integer,
 "current_stage" text,
 "status" text,
 "priority" integer,
 "planned_start" timestamp with time zone,
 "planned_end" timestamp with time zone,
 "actual_start" timestamp with time zone,
 "actual_end" timestamp with time zone,
 "progress_percent" numeric(5,2),
 "missing_count" integer,
 "rework_count" integer,
 "scrap_count" integer,
 "blocked_reason" text,
 "created_at" timestamp with time zone,
 "updated_at" timestamp with time zone,
 "order_number" text,
 "product_code" text,
 "product_name" text,
 "customer_name" text,
 "planned_quantity" integer,
 "current_status" text,
 "production_order_id" uuid,
 "product_description" text,
 "produced_quantity" numeric,
 "approved_quantity" numeric,
 "rejected_quantity" numeric,
 "pending_quantity" numeric,
 "current_step" text,
 "current_cell" text,
 "created_by" uuid,
 "pcp_import_batch_id" uuid,
 "customer_cover_id" uuid,
 "general_lot_code" text,
 "state_version" bigint,
 "closed_at" timestamp with time zone,
 "retention_until" timestamp with time zone,
 "legal_hold" boolean,
 "detail_archived_at" timestamp with time zone,
 "archive_manifest_id" uuid,
 "archive_storage_path" text
);
CREATE TABLE "public"."production_order_items"(
 "id" uuid,
 "production_order_id" uuid,
 "lot_id" uuid,
 "product_code" text,
 "product_name" text,
 "product_description" text,
 "quantity" numeric,
 "mirror_quantity" numeric,
 "pallet_number" text,
 "route_code" text,
 "route_name" text,
 "status" text,
 "created_at" timestamp with time zone,
 "updated_at" timestamp with time zone,
 "sheet_count" numeric,
 "edge_meters" numeric,
 "pieces_quantity" numeric,
 "covers_quantity" numeric
);
CREATE TABLE "public"."production_orders"(
 "id" uuid,
 "order_code" text,
 "customer_name" text,
 "customer_document" text,
 "promob_project_id" text,
 "promob_project_name" text,
 "source" text,
 "delivery_date" date,
 "priority" integer,
 "status" text,
 "notes" text,
 "created_by" uuid,
 "created_at" timestamp with time zone,
 "updated_at" timestamp with time zone,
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
CREATE TABLE "public"."production_pieces"(
 "id" uuid,
 "piece_uid" text,
 "traceability_code" text,
 "production_order_id" uuid,
 "lot_id" uuid,
 "module_name" text,
 "environment" text,
 "piece_name" text,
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
 "requires_cut" boolean,
 "requires_edge" boolean,
 "requires_cnc" boolean,
 "requires_joinery" boolean,
 "requires_separation" boolean,
 "requires_packaging" boolean,
 "current_stage" text,
 "status" text,
 "source_origin" text,
 "cut_plan_id" uuid,
 "cut_plan_item_id" uuid,
 "optimizer_reference" text,
 "original_piece_id" uuid,
 "is_replacement" boolean,
 "is_blocked" boolean,
 "block_reason" text,
 "blocked_at" timestamp with time zone,
 "blocked_by" uuid,
 "legacy_lot_item_id" uuid,
 "legacy_production_lot_item_id" uuid,
 "created_by" uuid,
 "created_at" timestamp with time zone,
 "updated_at" timestamp with time zone,
 "route_template_id" uuid,
 "route_steps" text[],
 "completed_steps" text[],
 "rework_status" text,
 "replacement_status" text,
 "packaging_status" text,
 "volume_id" uuid,
 "quantity" integer,
 "pcp_import_batch_id" uuid,
 "manual_joinery" boolean,
 "manual_joinery_reason" text,
 "is_rework" boolean,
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
 "is_active" boolean,
 "general_lot_code" text
);
CREATE TABLE "public"."production_realtime_counters"(
 "id" uuid,
 "date" date,
 "lot_id" uuid,
 "lot_code" text,
 "load_number" text,
 "order_number" text,
 "customer_name" text,
 "environment_name" text,
 "cell_name" text,
 "machine_id" uuid,
 "machine_name" text,
 "metric_unit" text,
 "metric_unit_label" text,
 "planned_quantity" numeric,
 "approved_quantity" numeric,
 "rejected_quantity" numeric,
 "blocked_quantity" numeric,
 "pending_quantity" numeric,
 "updated_at" timestamp with time zone
);
CREATE TABLE "public"."production_routes"(
 "id" uuid,
 "lot_id" uuid,
 "step_order" integer,
 "step_name" text,
 "cell_name" text,
 "required" boolean,
 "created_at" timestamp with time zone,
 "order_item_id" uuid,
 "status" text,
 "started_at" timestamp with time zone,
 "finished_at" timestamp with time zone,
 "updated_at" timestamp with time zone
);
CREATE TABLE "public"."production_search_index"(
 "id" uuid,
 "entity_type" text,
 "entity_id" uuid,
 "search_text" text,
 "keywords_json" jsonb,
 "status" text,
 "updated_at" timestamp with time zone
);
CREATE TABLE "public"."production_stage_readings"(
 "id" uuid,
 "lot_id" uuid,
 "item_id" uuid,
 "tag_id" uuid,
 "tag_value" text,
 "reader_type" text,
 "reader_id" uuid,
 "reader_name" text,
 "station_id" text,
 "station_name" text,
 "step_name" text,
 "cell_name" text,
 "operator" text,
 "user_id" uuid,
 "shift" text,
 "date" date,
 "hour" text,
 "status" text,
 "event_type" text,
 "quantity" integer,
 "occurrence_id" uuid,
 "notes" text,
 "rssi" numeric,
 "antenna_port" integer,
 "read_count" integer,
 "first_seen_at" timestamp with time zone,
 "last_seen_at" timestamp with time zone,
 "created_at" timestamp with time zone,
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
 "is_rework" boolean,
 "rework_of_reading_id" uuid,
 "rework_reason" text,
 "piece_id" uuid,
 "production_cycle" integer,
 "tag_type" text,
 "operator_name_snapshot" text,
 "entry_type" text,
 "traceability_type" text,
 "is_manual" boolean,
 "unit_of_measure" text,
 "general_lot_code" text,
 "lot_state_version" bigint,
 "raw_value" text,
 "traceability_code" text,
 "pipeline_version" smallint
);
CREATE TABLE "public"."production_tags"(
 "id" uuid,
 "lot_id" uuid,
 "item_id" uuid,
 "tag_value" text,
 "tag_type" text,
 "tag_format" text,
 "epc_code" text,
 "tid_code" text,
 "barcode_value" text,
 "qr_value" text,
 "active" boolean,
 "created_at" timestamp with time zone,
 "updated_at" timestamp with time zone,
 "piece_id" uuid
);
CREATE TABLE "public"."profiles"(
 "id" uuid,
 "name" text,
 "email" text,
 "role" text,
 "cell" text,
 "permissions" jsonb,
 "dashboard_layout" jsonb,
 "created_at" timestamp with time zone,
 "updated_at" timestamp with time zone,
 "active" boolean,
 "receives_alerts" boolean,
 "receives_daily_report" boolean,
 "receives_trace_report" boolean,
 "receives_shipping_report" boolean,
 "report_send_time" time without time zone,
 "report_frequency" text,
 "extra_emails" text[],
 "managed_cells" text[],
 "report_delivery_enabled" boolean,
 "permission_version" integer,
 "access_scope" jsonb,
 "report_email" text,
 "report_phone" text
);
CREATE TABLE "public"."promob_import_batches"(
 "id" uuid,
 "integration_id" uuid,
 "source_type" text,
 "file_name" text,
 "file_hash" text,
 "promob_project_code" text,
 "promob_project_name" text,
 "customer_name" text,
 "order_code" text,
 "raw_xml_storage_path" text,
 "raw_json_storage_path" text,
 "status" text,
 "error_message" text,
 "imported_by" uuid,
 "imported_at" timestamp with time zone,
 "created_at" timestamp with time zone,
 "file_size" bigint,
 "total_parts" integer,
 "total_errors" integer,
 "total_warnings" integer,
 "validated_at" timestamp with time zone,
 "generated_op_id" uuid,
 "retention_until" timestamp with time zone,
 "backup_status" text,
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
 "completed_parts" integer,
 "pending_parts" integer,
 "progress_percent" numeric(5,2),
 "total_operations" bigint,
 "completed_operations" bigint,
 "client_lots_count" integer,
 "customers_count" integer,
 "original_storage_path" text,
 "normalized_storage_prefix" text,
 "manifest_storage_path" text,
 "parser_version" text,
 "backup_verified_at" timestamp with time zone,
 "collection_snapshot_updated_at" timestamp with time zone
);
CREATE TABLE "public"."quality_nonconformities"(
 "id" uuid,
 "nc_code" text,
 "piece_id" uuid,
 "reading_id" uuid,
 "occurrence_id" uuid,
 "defect_id" uuid,
 "defect_code" text,
 "defect_name" text,
 "quantity" integer,
 "severity" text,
 "disposition" text,
 "status" text,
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
 "created_at" timestamp with time zone,
 "updated_at" timestamp with time zone,
 "six_m_category" text,
 "detected_at" timestamp with time zone,
 "opened_at" timestamp with time zone,
 "owner_id" uuid,
 "deadline" timestamp with time zone,
 "related_rework_id" uuid
);
CREATE TABLE "public"."rastreabilidade_pecas"(
 "id" uuid,
 "codigo_serial_rfid" character varying(255),
 "produto_id" uuid,
 "ordem_producao_id" uuid,
 "status" text
);
CREATE TABLE "public"."replacement_orders"(
 "id" uuid,
 "original_piece_id" uuid,
 "replacement_piece_id" uuid,
 "reason" text,
 "priority" text,
 "lot_id" uuid,
 "production_order_id" uuid,
 "status" text,
 "created_by" uuid,
 "created_at" timestamp with time zone,
 "updated_at" timestamp with time zone,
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
 "approved_cells" jsonb,
 "approval_entry_count" integer,
 "route_steps" text[]
);
CREATE TABLE "public"."rework_orders"(
 "id" uuid,
 "original_piece_id" uuid,
 "replacement_piece_id" uuid,
 "reason_id" uuid,
 "reported_by" uuid,
 "reported_at" timestamp with time zone,
 "stage_at_damage" text,
 "status" text,
 "notes" text
);
CREATE TABLE "public"."shipment_items"(
 "id" uuid,
 "shipment_id" uuid,
 "expected_type" text,
 "piece_id" uuid,
 "volume_id" uuid,
 "traceability_code" text,
 "status" text,
 "scanned_at" timestamp with time zone,
 "scanned_by" uuid
);
CREATE TABLE "storage"."objects"(
 "id" uuid,
 "bucket_id" text,
 "name" text,
 "owner" uuid,
 "created_at" timestamp with time zone,
 "updated_at" timestamp with time zone,
 "last_accessed_at" timestamp with time zone,
 "metadata" jsonb,
 "path_tokens" text[],
 "version" text,
 "owner_id" text,
 "user_metadata" jsonb,
 "archived_at" timestamp with time zone,
 "is_delete_marker" boolean,
 "is_versioned" boolean
);
ALTER TABLE storage.objects ADD CONSTRAINT "objects_pkey" PRIMARY KEY (id);
ALTER TABLE public.profiles ADD CONSTRAINT "profiles_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_entries ADD CONSTRAINT "production_entries_pkey" PRIMARY KEY (id);
ALTER TABLE public.occurrences ADD CONSTRAINT "occurrences_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_orders ADD CONSTRAINT "production_orders_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_lots ADD CONSTRAINT "production_lots_pkey" PRIMARY KEY (id);
ALTER TABLE public.promob_import_batches ADD CONSTRAINT "promob_import_batches_pkey" PRIMARY KEY (id);
ALTER TABLE public.backup_files ADD CONSTRAINT "backup_files_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_lot_items ADD CONSTRAINT "production_lot_items_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_routes ADD CONSTRAINT "production_routes_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_tags ADD CONSTRAINT "production_tags_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_stage_readings ADD CONSTRAINT "production_stage_readings_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_order_items ADD CONSTRAINT "production_order_items_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_search_index ADD CONSTRAINT "production_search_index_pkey" PRIMARY KEY (id);
ALTER TABLE public.pcp_import_logs ADD CONSTRAINT "pcp_import_logs_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_collection_events ADD CONSTRAINT "production_collection_events_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_realtime_counters ADD CONSTRAINT "production_realtime_counters_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_pieces ADD CONSTRAINT "production_pieces_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_events ADD CONSTRAINT "production_events_pkey" PRIMARY KEY (id);
ALTER TABLE public.packing_volume_items ADD CONSTRAINT "packing_volume_items_pkey" PRIMARY KEY (id);
ALTER TABLE public.shipment_items ADD CONSTRAINT "shipment_items_pkey" PRIMARY KEY (id);
ALTER TABLE public.rework_orders ADD CONSTRAINT "rework_orders_pkey" PRIMARY KEY (id);
ALTER TABLE public.replacement_orders ADD CONSTRAINT "replacement_orders_pkey" PRIMARY KEY (id);
ALTER TABLE public.pcp_import_rows ADD CONSTRAINT "pcp_import_rows_pkey" PRIMARY KEY (id);
ALTER TABLE public.manual_production_records ADD CONSTRAINT "manual_production_records_pkey" PRIMARY KEY (id);
ALTER TABLE public.quality_nonconformities ADD CONSTRAINT "quality_nonconformities_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_archive_manifests ADD CONSTRAINT "production_archive_manifests_pkey" PRIMARY KEY (id);
ALTER TABLE public.collection_projection_outbox ADD CONSTRAINT "collection_projection_outbox_pkey" PRIMARY KEY (id);
ALTER TABLE public.production_lot_stage_counter_shards ADD CONSTRAINT "production_lot_stage_counter_shards_pkey" PRIMARY KEY (lot_id, step_code, shard_number);
ALTER TABLE public.rastreabilidade_pecas ADD CONSTRAINT "rastreabilidade_pecas_pkey" PRIMARY KEY (id);
ALTER TABLE private.ws_ownership ADD CONSTRAINT "ws_ownership_pkey" PRIMARY KEY (relation_name, resource_id);
ALTER TABLE public.pcp_piece_images ADD CONSTRAINT "pcp_piece_images_pkey" PRIMARY KEY (id);
ALTER TABLE private.external_packaging_imports ADD CONSTRAINT "external_packaging_imports_pkey" PRIMARY KEY (id);
ALTER TABLE private.external_packaging_decisions ADD CONSTRAINT "external_packaging_decisions_pkey" PRIMARY KEY (id);
ALTER TABLE private.external_packaging_evidence ADD CONSTRAINT "external_packaging_evidence_pkey" PRIMARY KEY (import_id, piece_id, step_code);
ALTER TABLE public.production_entries ADD CONSTRAINT "production_entries_correction_of_fkey" FOREIGN KEY (correction_of) REFERENCES production_entries(id) ON DELETE SET NULL;
ALTER TABLE public.production_entries ADD CONSTRAINT "production_entries_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE SET NULL;
ALTER TABLE public.production_entries ADD CONSTRAINT "production_entries_occurrence_id_fkey" FOREIGN KEY (occurrence_id) REFERENCES occurrences(id) ON DELETE SET NULL;
ALTER TABLE public.production_entries ADD CONSTRAINT "production_entries_order_id_fkey" FOREIGN KEY (order_id) REFERENCES production_orders(id) ON DELETE SET NULL;
ALTER TABLE public.production_entries ADD CONSTRAINT "production_entries_order_item_id_fkey" FOREIGN KEY (order_item_id) REFERENCES production_order_items(id) ON DELETE SET NULL;
ALTER TABLE public.production_entries ADD CONSTRAINT "production_entries_pcp_import_batch_id_fkey" FOREIGN KEY (pcp_import_batch_id) REFERENCES promob_import_batches(id) ON DELETE SET NULL;
ALTER TABLE public.production_entries ADD CONSTRAINT "production_entries_production_order_id_fkey" FOREIGN KEY (production_order_id) REFERENCES production_orders(id) ON DELETE SET NULL;
ALTER TABLE public.production_entries ADD CONSTRAINT "production_entries_rework_of_reading_id_fkey" FOREIGN KEY (rework_of_reading_id) REFERENCES production_stage_readings(id) ON DELETE SET NULL;
ALTER TABLE public.occurrences ADD CONSTRAINT "occurrences_collection_event_id_fkey" FOREIGN KEY (collection_event_id) REFERENCES production_collection_events(id) ON DELETE SET NULL;
ALTER TABLE public.occurrences ADD CONSTRAINT "occurrences_order_item_id_fkey" FOREIGN KEY (order_item_id) REFERENCES production_order_items(id) ON DELETE SET NULL;
ALTER TABLE public.occurrences ADD CONSTRAINT "occurrences_piece_id_fkey" FOREIGN KEY (piece_id) REFERENCES production_pieces(id) ON DELETE SET NULL;
ALTER TABLE public.occurrences ADD CONSTRAINT "occurrences_production_order_id_fkey" FOREIGN KEY (production_order_id) REFERENCES production_orders(id) ON DELETE SET NULL;
ALTER TABLE public.occurrences ADD CONSTRAINT "occurrences_stage_reading_id_fkey" FOREIGN KEY (stage_reading_id) REFERENCES production_stage_readings(id) ON DELETE SET NULL;
ALTER TABLE public.production_lots ADD CONSTRAINT "production_lots_order_id_fkey" FOREIGN KEY (order_id) REFERENCES production_orders(id) ON DELETE CASCADE;
ALTER TABLE public.production_lots ADD CONSTRAINT "production_lots_pcp_import_batch_id_fkey" FOREIGN KEY (pcp_import_batch_id) REFERENCES promob_import_batches(id) ON DELETE SET NULL;
ALTER TABLE public.production_lots ADD CONSTRAINT "production_lots_production_order_id_fkey" FOREIGN KEY (production_order_id) REFERENCES production_orders(id) ON DELETE CASCADE;
ALTER TABLE public.promob_import_batches ADD CONSTRAINT "promob_import_batches_generated_op_id_fkey" FOREIGN KEY (generated_op_id) REFERENCES production_orders(id) ON DELETE SET NULL;
ALTER TABLE public.backup_files ADD CONSTRAINT "backup_files_import_batch_id_fkey" FOREIGN KEY (import_batch_id) REFERENCES promob_import_batches(id) ON DELETE SET NULL;
ALTER TABLE public.backup_files ADD CONSTRAINT "backup_files_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE SET NULL;
ALTER TABLE public.backup_files ADD CONSTRAINT "backup_files_order_id_fkey" FOREIGN KEY (order_id) REFERENCES production_orders(id) ON DELETE SET NULL;
ALTER TABLE public.production_lot_items ADD CONSTRAINT "production_lot_items_last_rejection_reading_id_fkey" FOREIGN KEY (last_rejection_reading_id) REFERENCES production_stage_readings(id) ON DELETE SET NULL;
ALTER TABLE public.production_lot_items ADD CONSTRAINT "production_lot_items_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE CASCADE;
ALTER TABLE public.production_routes ADD CONSTRAINT "production_routes_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE CASCADE;
ALTER TABLE public.production_routes ADD CONSTRAINT "production_routes_order_item_id_fkey" FOREIGN KEY (order_item_id) REFERENCES production_order_items(id) ON DELETE SET NULL;
ALTER TABLE public.production_tags ADD CONSTRAINT "production_tags_item_id_fkey" FOREIGN KEY (item_id) REFERENCES production_lot_items(id) ON DELETE CASCADE;
ALTER TABLE public.production_tags ADD CONSTRAINT "production_tags_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE CASCADE;
ALTER TABLE public.production_tags ADD CONSTRAINT "production_tags_piece_id_fkey" FOREIGN KEY (piece_id) REFERENCES production_pieces(id) ON DELETE CASCADE;
ALTER TABLE public.production_stage_readings ADD CONSTRAINT "production_stage_readings_item_id_fkey" FOREIGN KEY (item_id) REFERENCES production_lot_items(id) ON DELETE RESTRICT;
ALTER TABLE public.production_stage_readings ADD CONSTRAINT "production_stage_readings_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE RESTRICT;
ALTER TABLE public.production_stage_readings ADD CONSTRAINT "production_stage_readings_occurrence_id_fkey" FOREIGN KEY (occurrence_id) REFERENCES occurrences(id) ON DELETE SET NULL;
ALTER TABLE public.production_stage_readings ADD CONSTRAINT "production_stage_readings_order_item_id_fkey" FOREIGN KEY (order_item_id) REFERENCES production_order_items(id) ON DELETE SET NULL;
ALTER TABLE public.production_stage_readings ADD CONSTRAINT "production_stage_readings_piece_id_fkey" FOREIGN KEY (piece_id) REFERENCES production_pieces(id) ON DELETE SET NULL;
ALTER TABLE public.production_stage_readings ADD CONSTRAINT "production_stage_readings_production_entry_id_fkey" FOREIGN KEY (production_entry_id) REFERENCES production_entries(id) ON DELETE SET NULL;
ALTER TABLE public.production_stage_readings ADD CONSTRAINT "production_stage_readings_production_order_id_fkey" FOREIGN KEY (production_order_id) REFERENCES production_orders(id) ON DELETE SET NULL;
ALTER TABLE public.production_stage_readings ADD CONSTRAINT "production_stage_readings_rework_of_reading_id_fkey" FOREIGN KEY (rework_of_reading_id) REFERENCES production_stage_readings(id) ON DELETE SET NULL;
ALTER TABLE public.production_stage_readings ADD CONSTRAINT "production_stage_readings_tag_id_fkey" FOREIGN KEY (tag_id) REFERENCES production_tags(id) ON DELETE RESTRICT;
ALTER TABLE public.production_order_items ADD CONSTRAINT "production_order_items_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE SET NULL;
ALTER TABLE public.production_order_items ADD CONSTRAINT "production_order_items_production_order_id_fkey" FOREIGN KEY (production_order_id) REFERENCES production_orders(id) ON DELETE CASCADE;
ALTER TABLE public.pcp_import_logs ADD CONSTRAINT "pcp_import_logs_import_file_id_fkey" FOREIGN KEY (import_file_id) REFERENCES promob_import_batches(id) ON DELETE CASCADE;
ALTER TABLE public.production_collection_events ADD CONSTRAINT "production_collection_events_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE SET NULL;
ALTER TABLE public.production_collection_events ADD CONSTRAINT "production_collection_events_order_item_id_fkey" FOREIGN KEY (order_item_id) REFERENCES production_order_items(id) ON DELETE SET NULL;
ALTER TABLE public.production_collection_events ADD CONSTRAINT "production_collection_events_pcp_import_batch_id_fkey" FOREIGN KEY (pcp_import_batch_id) REFERENCES promob_import_batches(id) ON DELETE SET NULL;
ALTER TABLE public.production_collection_events ADD CONSTRAINT "production_collection_events_piece_id_fkey" FOREIGN KEY (piece_id) REFERENCES production_pieces(id) ON DELETE SET NULL;
ALTER TABLE public.production_collection_events ADD CONSTRAINT "production_collection_events_production_entry_id_fkey" FOREIGN KEY (production_entry_id) REFERENCES production_entries(id) ON DELETE SET NULL;
ALTER TABLE public.production_collection_events ADD CONSTRAINT "production_collection_events_production_order_id_fkey" FOREIGN KEY (production_order_id) REFERENCES production_orders(id) ON DELETE SET NULL;
ALTER TABLE public.production_collection_events ADD CONSTRAINT "production_collection_events_reading_id_fkey" FOREIGN KEY (reading_id) REFERENCES production_stage_readings(id) ON DELETE SET NULL;
ALTER TABLE public.production_realtime_counters ADD CONSTRAINT "production_realtime_counters_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE CASCADE;
ALTER TABLE public.production_pieces ADD CONSTRAINT "production_pieces_legacy_production_lot_item_id_fkey" FOREIGN KEY (legacy_production_lot_item_id) REFERENCES production_lot_items(id) ON DELETE SET NULL;
ALTER TABLE public.production_pieces ADD CONSTRAINT "production_pieces_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE SET NULL;
ALTER TABLE public.production_pieces ADD CONSTRAINT "production_pieces_original_piece_id_fkey" FOREIGN KEY (original_piece_id) REFERENCES production_pieces(id) ON DELETE SET NULL;
ALTER TABLE public.production_pieces ADD CONSTRAINT "production_pieces_pcp_import_batch_id_fkey" FOREIGN KEY (pcp_import_batch_id) REFERENCES promob_import_batches(id) ON DELETE SET NULL;
ALTER TABLE public.production_pieces ADD CONSTRAINT "production_pieces_production_order_id_fkey" FOREIGN KEY (production_order_id) REFERENCES production_orders(id) ON DELETE SET NULL;
ALTER TABLE public.production_events ADD CONSTRAINT "production_events_legacy_stage_reading_id_fkey" FOREIGN KEY (legacy_stage_reading_id) REFERENCES production_stage_readings(id) ON DELETE SET NULL;
ALTER TABLE public.production_events ADD CONSTRAINT "production_events_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE SET NULL;
ALTER TABLE public.production_events ADD CONSTRAINT "production_events_piece_id_fkey" FOREIGN KEY (piece_id) REFERENCES production_pieces(id) ON DELETE SET NULL;
ALTER TABLE public.production_events ADD CONSTRAINT "production_events_production_order_id_fkey" FOREIGN KEY (production_order_id) REFERENCES production_orders(id) ON DELETE SET NULL;
ALTER TABLE public.packing_volume_items ADD CONSTRAINT "packing_volume_items_piece_id_fkey" FOREIGN KEY (piece_id) REFERENCES production_pieces(id) ON DELETE CASCADE;
ALTER TABLE public.shipment_items ADD CONSTRAINT "shipment_items_piece_id_fkey" FOREIGN KEY (piece_id) REFERENCES production_pieces(id) ON DELETE SET NULL;
ALTER TABLE public.rework_orders ADD CONSTRAINT "rework_orders_original_piece_id_fkey" FOREIGN KEY (original_piece_id) REFERENCES production_pieces(id) ON DELETE CASCADE;
ALTER TABLE public.rework_orders ADD CONSTRAINT "rework_orders_replacement_piece_id_fkey" FOREIGN KEY (replacement_piece_id) REFERENCES production_pieces(id) ON DELETE SET NULL;
ALTER TABLE public.replacement_orders ADD CONSTRAINT "replacement_orders_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE CASCADE;
ALTER TABLE public.replacement_orders ADD CONSTRAINT "replacement_orders_original_piece_id_fkey" FOREIGN KEY (original_piece_id) REFERENCES production_pieces(id) ON DELETE CASCADE;
ALTER TABLE public.replacement_orders ADD CONSTRAINT "replacement_orders_production_order_id_fkey" FOREIGN KEY (production_order_id) REFERENCES production_orders(id) ON DELETE CASCADE;
ALTER TABLE public.replacement_orders ADD CONSTRAINT "replacement_orders_replacement_piece_id_fkey" FOREIGN KEY (replacement_piece_id) REFERENCES production_pieces(id) ON DELETE SET NULL;
ALTER TABLE public.pcp_import_rows ADD CONSTRAINT "pcp_import_rows_batch_id_fkey" FOREIGN KEY (batch_id) REFERENCES promob_import_batches(id) ON DELETE CASCADE;
ALTER TABLE public.manual_production_records ADD CONSTRAINT "manual_production_records_pcp_import_batch_id_fkey" FOREIGN KEY (pcp_import_batch_id) REFERENCES promob_import_batches(id) ON DELETE SET NULL;
ALTER TABLE public.manual_production_records ADD CONSTRAINT "manual_production_records_production_entry_id_fkey" FOREIGN KEY (production_entry_id) REFERENCES production_entries(id) ON DELETE SET NULL;
ALTER TABLE public.quality_nonconformities ADD CONSTRAINT "quality_nonconformities_piece_id_fkey" FOREIGN KEY (piece_id) REFERENCES production_pieces(id) ON DELETE SET NULL;
ALTER TABLE public.quality_nonconformities ADD CONSTRAINT "quality_nonconformities_related_rework_id_fkey" FOREIGN KEY (related_rework_id) REFERENCES rework_orders(id) ON DELETE SET NULL;
ALTER TABLE public.production_archive_manifests ADD CONSTRAINT "production_archive_manifests_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE RESTRICT;
ALTER TABLE public.collection_projection_outbox ADD CONSTRAINT "collection_projection_outbox_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE RESTRICT;
ALTER TABLE public.collection_projection_outbox ADD CONSTRAINT "collection_projection_outbox_piece_id_fkey" FOREIGN KEY (piece_id) REFERENCES production_pieces(id) ON DELETE RESTRICT;
ALTER TABLE public.collection_projection_outbox ADD CONSTRAINT "collection_projection_outbox_reading_id_fkey" FOREIGN KEY (reading_id) REFERENCES production_stage_readings(id) ON DELETE RESTRICT;
ALTER TABLE public.production_lot_stage_counter_shards ADD CONSTRAINT "production_lot_stage_counter_shards_lot_id_fkey" FOREIGN KEY (lot_id) REFERENCES production_lots(id) ON DELETE RESTRICT;
ALTER TABLE public.rastreabilidade_pecas ADD CONSTRAINT "rastreabilidade_pecas_ordem_producao_id_fkey" FOREIGN KEY (ordem_producao_id) REFERENCES production_orders(id) ON DELETE RESTRICT;
ALTER TABLE public.pcp_piece_images ADD CONSTRAINT "pcp_piece_images_batch_id_fkey" FOREIGN KEY (batch_id) REFERENCES promob_import_batches(id) ON DELETE CASCADE;
ALTER TABLE private.external_packaging_imports ADD CONSTRAINT "external_packaging_imports_batch_id_fkey" FOREIGN KEY (batch_id) REFERENCES promob_import_batches(id) ON DELETE CASCADE;
ALTER TABLE private.external_packaging_decisions ADD CONSTRAINT "external_packaging_decisions_import_id_fkey" FOREIGN KEY (import_id) REFERENCES private.external_packaging_imports(id) ON DELETE CASCADE;
ALTER TABLE private.external_packaging_evidence ADD CONSTRAINT "external_packaging_evidence_import_id_fkey" FOREIGN KEY (import_id) REFERENCES private.external_packaging_imports(id) ON DELETE CASCADE;
ALTER TABLE private.external_packaging_evidence ADD CONSTRAINT "external_packaging_evidence_piece_id_fkey" FOREIGN KEY (piece_id) REFERENCES production_pieces(id) ON DELETE CASCADE;
