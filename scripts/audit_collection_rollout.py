#!/usr/bin/env python3
"""Fail-closed static audit for the AC.Prod2 collection and replacement rollout."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

REQUIRED_LEDGER = [
    "20260831041525", "20260831041630", "20260831041816", "20260831042218",
    "20260831042800", "20260831042844", "20260831042917", "20260831043042",
    "20260831043203", "20260831043317", "20260831043350", "20260831043450",
    "20260831043640", "20260831043708", "20260831044147", "20260831044348",
    "20260831044443", "20260831044738", "20260831044828", "20260831044939",
    "20260831045000", "20260831045123", "20260831045242", "20260831045514",
    "20260831050652", "20260831051513", "20260831052152", "20260831052721",
    "20260831052809", "20260831134504", "20260831134819", "20260831134912",
    "20260831134944", "20260831135344", "20260831135630", "20260831142929",
    "20260831143323", "20260831143850", "20260831150725", "20260831170836",
    "20260831221753", "20260831223614", "20260831224529", "20260831224808",
    "20260831224837", "20260831225000", "20260831225902", "20260831230439",
    "20260831232032", "20260831234332", "20260901025000", "20260901032000",
]
UNSAFE = {
    "20260831100000_concurrency_batch_lifecycle_operator_shifts.sql",
    "20260831120000_fix_collection_lifecycle_realtime_shifts_v2.sql",
}


def fail(message: str) -> None:
    print(f"AUDIT_FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def read(path: Path) -> str:
    if not path.exists():
        fail(f"arquivo ausente: {path}")
    return path.read_text(encoding="utf-8")


def require_all(content: str, markers: tuple[str, ...], label: str) -> None:
    for marker in markers:
        if marker not in content:
            fail(f"{label} sem requisito: {marker}")


def require_none(content: str, markers: tuple[str, ...], label: str) -> None:
    lowered = content.lower()
    for marker in markers:
        if marker.lower() in lowered:
            fail(f"{label} contém marcador proibido: {marker}")


def audit_collection_queue_lock(queue_hook: str) -> None:
    """Verify the current shared, project-scoped lock rather than a retired ref."""
    require_all(
        queue_hook,
        (
            "const fallbackQueueLocks = new Set();",
            "export async function withCollectionQueueLock(",
            "await withCollectionQueueLock(async () => {",
            "const result = await withCollectionQueueLock(() => (",
        ),
        "proprietário único do envio da fila",
    )
    start = queue_hook.index("export async function withCollectionQueueLock(")
    end = queue_hook.find("\nfunction ", start)
    lock = queue_hook[start:end if end != -1 else len(queue_hook)]
    require_all(
        lock,
        (
            "operation = 'sync'",
            "projectRef = runtimeEnvironment.projectRef",
            "`acprod-collection-${operation}:${projectRef}`",
            "navigator.locks.request(lockName, { ifAvailable: true }",
            "lock ? task() : null",
            "if (fallbackQueueLocks.has(lockName)) return null;",
            "fallbackQueueLocks.add(lockName);",
        ),
        "lock limitado por projeto e operação",
    )
    require_all(
        "".join(lock.split()),
        ("try{returnawaittask();}finally{fallbackQueueLocks.delete(lockName);}",),
        "liberação garantida do lock após sucesso ou falha",
    )


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", type=Path, default=Path("."))
    repo = parser.parse_args().repo.resolve()
    migrations = repo / "supabase" / "migrations"
    migration_names = {path.name for path in migrations.glob("*.sql")}

    for version in REQUIRED_LEDGER:
        matches = [name for name in migration_names if name.startswith(f"{version}_")]
        if len(matches) != 1:
            fail(f"ledger local exige exatamente uma migração {version}; encontrado={matches}")

    present_unsafe = sorted(UNSAFE & migration_names)
    if present_unsafe:
        fail(f"migrações substituídas ainda ativas: {present_unsafe}")

    history_sql = read(migrations / "20260831052152_stage_reading_history_compatibility_v6.sql")
    require_all(
        history_sql,
        (
            "ADD COLUMN IF NOT EXISTS raw_value",
            "GENERATED ALWAYS AS (tag_value) STORED",
            "ADD COLUMN IF NOT EXISTS traceability_code",
            "idx_stage_readings_traceability_code_compat",
        ),
        "compatibilidade do Histórico",
    )

    collection_sql = read(migrations / "20260831052721_finalize_collection_rollout_v6.sql")
    require_all(
        collection_sql,
        (
            "process_production_reading_v2(jsonb)",
            "resolve_operator_shift_window(uuid,timestamptz)",
            "recalculate_cell_lot_state(uuid,text,text,uuid,uuid)",
            "refresh_collection_lot_state(uuid,uuid)",
            "production_cell_lot_states",
            "production_cell_active_contexts",
            "ACPROD_COLLECTION_V6_DUPLICATES",
            "ACPROD_COLLECTION_V6_LOT_DRIFT",
        ),
        "contrato SQL da coleta",
    )

    fast8_sql = read(migrations / "20260831150725_collection_exact_8_digit_fast_capture_v8_5.sql")
    require_all(
        fast8_sql,
        (
            "collection_exact_8_digit_fast_capture_v8_5",
            "20260831_acprod_collection_fast8_v8_5",
            "normalize_collection_scan_code",
            "^[0-9]{8}$",
            "INVALID_CODE_LENGTH",
            "expected_code_length",
            "collection_exact_8_digit_scan",
            "collection_active_tags_8_digits",
            "keyboard_barcode",
            "camera_qrcode",
            "camera_barcode",
            "manual",
        ),
        "contrato SQL da coleta rápida de 8 dígitos",
    )

    async_worker_sql = read(migrations / "20260831221753_collection_async_inbox_worker_v8_7.sql")
    require_all(
        async_worker_sql,
        (
            "ADD COLUMN IF NOT EXISTS lease_expires_at",
            "CREATE OR REPLACE FUNCTION public.claim_collection_inbox",
            "CREATE OR REPLACE FUNCTION public.process_collection_inbox_item",
            "FOR UPDATE SKIP LOCKED",
            "private.coleta_producao_credentials",
            "private.wake_collection_inbox_worker",
        ),
        "baseline SQL do worker assíncrono",
    )

    async_probe_sql = read(migrations / "20260831223614_collection_async_release_probe_v8_7_1.sql")
    require_all(
        async_probe_sql,
        (
            "CREATE OR REPLACE FUNCTION public.get_public_collection_async_release",
            "collection_async_worker_rpcs",
            "collection_async_realtime",
            "collection_async_wakeup_trigger",
        ),
        "marcador SQL da coleta assíncrona",
    )

    async_payload_sql = read(migrations / "20260831224808_collection_async_payload_dashboard_v8_8.sql")
    require_all(
        async_payload_sql,
        (
            "private.sanitize_collection_event_payload",
            "get_collection_dashboard_snapshot_v3",
            "production_cell_lot_states",
        ),
        "sanitização e cache do dashboard assíncrono",
    )

    async_kpis_sql = read(migrations / "20260831224837_collection_async_kpis_worker_v8_8.sql")
    require_all(
        async_kpis_sql,
        (
            "get_operator_shift_kpis_v2",
            "idx_stage_readings_operator_created_status",
            "private.wake_collection_inbox_worker",
            "'concurrency', 4",
        ),
        "KPIs e contenção do worker assíncrono",
    )

    async_release_sql = read(migrations / "20260831225000_collection_async_sync_v8_8.sql")
    require_all(
        async_release_sql,
        (
            "20260831_acprod_collection_async_sync_v8_8",
            "migration_version",
            "collection_async_ingress_is_lightweight",
            "collection_async_worker_concurrency_bounded",
        ),
        "release SQL da coleta assíncrona v8.8",
    )

    sync_release_sql = read(migrations / "20260831234332_collection_sync_release_v9_2_1.sql")
    require_all(
        sync_release_sql,
        (
            "CREATE OR REPLACE FUNCTION public.get_public_collection_sync_release",
            "20260831_acprod_collection_sync_v9_2_1",
            "collection_sync_operator_kpis_event_ledger",
            "collection_sync_idle_wakeup_guard",
            "collection_sync_fallback_fifteen_seconds",
            "collection_sync_shift_window_constant_time",
        ),
        "release SQL consolidado v9.2.1",
    )

    runtime_health_sql = read(
        migrations / "20260901025000_collection_runtime_health_v9_2_2.sql"
    )
    require_all(
        runtime_health_sql,
        (
            "CREATE OR REPLACE FUNCTION private.wake_collection_inbox_worker",
            "CREATE OR REPLACE FUNCTION public.get_public_collection_runtime_health",
            "20260901_acprod_collection_runtime_health_v9_2_2",
            "timeout_milliseconds := 30000",
            "health_source', 'runtime_catalog'",
            "'snapshot_used', false",
            "pg_get_functiondef",
            "pg_get_triggerdef",
            "has_function_privilege",
            "has_table_privilege",
            "pg_publication_tables",
            "vault.decrypted_secrets",
            "cron.job",
            "pg_index",
            "collection_runtime_snapshot_independent",
            "collection_runtime_inbox_rls",
            "collection_runtime_ingress_trigger",
            "collection_runtime_worker_secret_verifier",
            "collection_runtime_worker_timeout_30s",
            "REVOKE ALL ON FUNCTION private.wake_collection_inbox_worker(text, integer)",
            "GRANT EXECUTE ON FUNCTION private.wake_collection_inbox_worker(text, integer)",
            "TO postgres, service_role",
        ),
        "probe dinâmico de saúde v9.2.2",
    )
    runtime_probe_definition = runtime_health_sql.split(
        "CREATE OR REPLACE FUNCTION public.get_public_collection_runtime_health", 1
    )[1].split("$runtime_health$;", 1)[0]
    require_none(
        runtime_probe_definition,
        (
            "from public.app_schema_releases",
            "select public.get_public_collection_async_release",
        ),
        "definição dinâmica do probe v9.2.2",
    )
    require_none(
        runtime_health_sql,
        (
            "TRUNCATE ",
            "DROP TABLE ",
            "DELETE FROM public.production_",
            "timeout_milliseconds := 2000",
        ),
        "migração de saúde v9.2.2",
    )
    require_none(
        runtime_health_sql,
        (
            "CREATE OR REPLACE FUNCTION public.get_public_collection_async_release",
            "CREATE OR REPLACE FUNCTION public.get_public_collection_sync_release",
        ),
        "compatibilidade dos probes legados",
    )

    runtime_security_sql = read(
        migrations / "20260901032000_collection_runtime_health_security_v9_2_3.sql"
    )
    require_all(
        runtime_security_sql,
        (
            "CREATE OR REPLACE FUNCTION public.get_public_collection_runtime_health",
            "20260901_acprod_collection_runtime_health_security_v9_2_3",
            "'migration_version', 'v9.2.3'",
            "policy.policyname = 'coletas_producao_insert_own'",
            "policy.policyname = 'coletas_producao_select_own'",
            "SELECT count(*) = 2",
            "policy.permissive = 'PERMISSIVE'",
            "policy.cmd = 'INSERT'",
            "policy.cmd = 'SELECT'",
            "policy.roles = ARRAY['authenticated'::name]",
            "policy.qual IS NULL",
            "policy.with_check IS NULL",
            "lower(coalesce(policy.with_check, ''))",
            "lower(coalesce(policy.qual, ''))",
            "= '(auth_user_id=auth.uid())'",
            "lower(function_row.prosrc)",
            "AS verify_secret_source",
            "function_row.prosecdef IS TRUE",
            "function_row.provolatile = 's'",
            "definitions.verify_secret_source =",
            "fromvault.decrypted_secrets",
            "acprod_collection_worker_secret",
            "extensions.digest(secret.decrypted_secret,''sha256'')",
            "extensions.digest(coalesce(p_secret,''''),''sha256'')",
            "has_function_privilege",
            "'service_role'",
            "'authenticated'",
            "'anon'",
        ),
        "endurecimento dinâmico de saúde v9.2.3",
    )
    if runtime_security_sql.count("CREATE OR REPLACE FUNCTION") != 1:
        fail("migração v9.2.3 deve redefinir somente o probe runtime")
    runtime_security_probe = runtime_security_sql.split(
        "CREATE OR REPLACE FUNCTION public.get_public_collection_runtime_health", 1
    )[1].split("$runtime_health$;", 1)[0]
    require_none(
        runtime_security_probe,
        (
            "from public.app_schema_releases",
            "select public.get_public_collection_async_release",
            "select true",
            "return true",
        ),
        "definição endurecida do probe v9.2.3",
    )
    require_none(
        runtime_security_sql,
        (
            "CREATE OR REPLACE FUNCTION private.wake_collection_inbox_worker",
            "CREATE OR REPLACE FUNCTION public.get_public_collection_async_release",
            "CREATE OR REPLACE FUNCTION public.get_public_collection_sync_release",
            "TRUNCATE ",
            "DROP TABLE ",
            "DELETE FROM public.production_",
        ),
        "migração incremental de segurança v9.2.3",
    )

    replacement_v82_sql = read(migrations / "20260831135630_finalize_replacement_workflow_v8_2.sql")
    require_all(
        replacement_v82_sql,
        (
            "20260831_acprod_replacement_v8_2",
            "quality_manager",
            "can_approve_replacements()",
            "can_force_complete_replacements()",
            "approval_entry_count = 0",
            "replacement_station_only_approval",
        ),
        "baseline SQL da reposição v8.2",
    )

    replacement_v83_sql = read(migrations / "20260831143323_reconcile_replacement_workflow_v8_3.sql")
    require_all(
        replacement_v83_sql,
        (
            "reconcile_replacement_workflow_v8_3",
            "current_profile_can_decide_replacement",
            "replacement_origin_classification",
            "replacement_audit_mirror",
            "manual_adjustment",
            "conclusao_forcada_reposicao",
        ),
        "reconciliação SQL da reposição v8.3",
    )

    replacement_v84_sql = read(migrations / "20260831143850_fix_force_completion_conflict_v8_4.sql")
    require_all(
        replacement_v84_sql,
        (
            "fix_force_completion_conflict_v8_4",
            "ON CONFLICT DO NOTHING",
            "replacement_force_conflict_safe",
        ),
        "correção do conflito parcial v8.4",
    )

    concurrent_marker = read(migrations / "20260831142929_replacement_roles_flow_and_audit_v1.sql")
    require_all(
        concurrent_marker,
        ("migration-ledger alignment", "v8.3", "SELECT 1"),
        "marcador da migração concorrente",
    )

    combined_sql = "\n".join(read(path) for path in migrations.glob("20260831*.sql"))
    for marker in ("TRUNCATE ", "DROP TABLE ", "DELETE FROM public.production_"):
        if marker.upper() in combined_sql.upper():
            fail(f"operação destrutiva proibida encontrada: {marker}")

    workflow = read(repo / ".github" / "workflows" / "deploy.yml")
    immediate_release_gate = read(
        migrations / "20260913041141_collection_immediate_public_release_gate.sql"
    )
    require_all(
        immediate_release_gate,
        (
            "get_public_collection_immediate_release",
            "ingest_collection_batch_immediate_v3(uuid,uuid,jsonb)",
            "collection_immediate_rpc_security",
            "collection_immediate_definition_approved",
            "collection_immediate_context_private",
            "collection_immediate_batch_limit_5",
            "collection_immediate_decision_committed",
            "collection_immediate_projection_async",
            "collection_immediate_rollout_all",
            "REVOKE ALL ON FUNCTION public.get_public_collection_immediate_release()",
        ),
        "gate público da decisão imediata V3",
    )
    require_none(
        immediate_release_gate,
        ("DROP TABLE", "TRUNCATE", "DELETE FROM public."),
        "gate público da decisão imediata V3",
    )
    immediate_owner_gate = read(
        migrations / "20260913043419_harden_collection_immediate_release_owner.sql"
    )
    require_all(
        immediate_owner_gate,
        (
            "get_public_collection_immediate_release",
            "2744ece1f4841eae43fc88ea8bf7bf0f",
            "42a7a011b423cd0b624c3133326452da",
            "90ffa0ee5c0f4b6b82c3a92a7d056bcf",
            "collection_immediate_rpc_owner",
            "pg_get_userbyid(function_row.proowner) = 'postgres'",
            "COLLECTION_IMMEDIATE_RELEASE_GATE_METADATA_CHANGED",
            "COLLECTION_IMMEDIATE_RELEASE_GATE_BASELINE_CHANGED",
            "COLLECTION_IMMEDIATE_RELEASE_GATE_POSTCONDITION_FAILED",
            "gate_migration_version",
            "20260913042100",
            "gate_release_version",
            "20260913_acprod_collection_immediate_owner_gate_v1",
        ),
        "hardening de proprietário do gate imediato V3",
    )
    require_none(
        immediate_owner_gate,
        ("DROP TABLE", "TRUNCATE", "DELETE FROM public."),
        "hardening de proprietário do gate imediato V3",
    )
    immediate_owner_gate_ledger = read(
        migrations / "20260913043729_normalize_collection_immediate_gate_ledger.sql"
    )
    require_all(
        immediate_owner_gate_ledger,
        (
            "42a7a011b423cd0b624c3133326452da",
            "6ff7ea833013958a8e54636969ec7d12",
            "20260913043419",
            "20260913_acprod_collection_immediate_owner_gate_v1_1",
            "COLLECTION_IMMEDIATE_RELEASE_GATE_METADATA_CHANGED",
            "COLLECTION_IMMEDIATE_RELEASE_GATE_LEDGER_PATCH_POINT_CHANGED",
            "COLLECTION_IMMEDIATE_RELEASE_GATE_LEDGER_POSTCONDITION_FAILED",
        ),
        "alinhamento do gate imediato V3 ao ledger Supabase",
    )
    require_none(
        immediate_owner_gate_ledger,
        ("DROP TABLE", "TRUNCATE", "DELETE FROM public."),
        "alinhamento do gate imediato V3 ao ledger Supabase",
    )
    require_all(
        workflow,
        (
            "pull_request:",
            'REQUIRED_MIGRATION_VERSION: "20260831150725"',
            'REQUIRED_RELEASE_VERSION: "20260831_acprod_collection_fast8_v8_5"',
            'REQUIRED_ASYNC_COLLECTION_MIGRATION_VERSION: "v8.8"',
            'REQUIRED_ASYNC_COLLECTION_RELEASE_VERSION: "20260831_acprod_collection_async_sync_v8_8"',
            'REQUIRED_RUNTIME_COLLECTION_MIGRATION_VERSION: "v9.2.3"',
            'REQUIRED_RUNTIME_COLLECTION_RELEASE_VERSION: "20260901_acprod_collection_runtime_health_security_v9_2_3"',
            'REQUIRED_IMMEDIATE_COLLECTION_MIGRATION_VERSION: "20260908154004"',
            'REQUIRED_IMMEDIATE_COLLECTION_RELEASE_VERSION: "20260908_acprod_collection_immediate_decision_v3"',
            'REQUIRED_IMMEDIATE_GATE_MIGRATION_VERSION: "20260913043419"',
            'REQUIRED_IMMEDIATE_GATE_RELEASE_VERSION: "20260913_acprod_collection_immediate_owner_gate_v1_1"',
            '"collection_immediate_gate_migration_version": "${REQUIRED_IMMEDIATE_GATE_MIGRATION_VERSION}"',
            '"collection_immediate_gate_release_version": "${REQUIRED_IMMEDIATE_GATE_RELEASE_VERSION}"',
            "collection_exact_8_digit_scan",
            "collection_active_tags_8_digits",
            "replacement_quality_role",
            "replacement_decision_rbac",
            "replacement_strict_role_hierarchy",
            "replacement_station_only_approval",
            "replacement_force_conflict_safe",
            "get_public_collection_release",
            "DATABASE_RELEASE_OK",
            "get_public_collection_async_release",
            "ASYNC_COLLECTION_RELEASE_OK",
            "collection_async_ingress_is_lightweight",
            "collection_async_private_credentials",
            "collection_async_vault_secrets",
            "collection_async_worker_rpcs",
            "collection_async_realtime",
            "collection_async_wakeup_trigger",
            "collection_async_fallback_cron",
            "collection_async_inbox_columns",
            "collection_async_session_lock_removed",
            "collection_event_payload_sanitizer",
            "collection_dashboard_state_cache",
            "collection_shift_kpis_direct_stage_index",
            "collection_async_worker_concurrency_bounded",
            "get_public_collection_runtime_health",
            "RUNTIME_COLLECTION_HEALTH_OK",
            "health_source",
            "runtime_catalog",
            "snapshot_used",
            "collection_sync_async_base_ready",
            "collection_runtime_snapshot_independent",
            "collection_runtime_inbox_rls",
            "collection_runtime_ingress_trigger",
            "collection_runtime_worker_secret_verifier",
            "collection_runtime_worker_timeout_30s",
            "get_public_collection_immediate_release",
            "IMMEDIATE_COLLECTION_RELEASE_OK",
            "collection_immediate_rpc_owner",
            "collection_immediate_rpc_security",
            "gate_migration_version",
            "gate_release_version",
            "collection_immediate_definition_approved",
            "collection_immediate_context_private",
            "collection_immediate_batch_limit_5",
            "collection_immediate_decision_committed",
            "collection_immediate_projection_async",
            "collection_immediate_rollout_all",
            "collection_sync_operator_kpis_event_ledger",
            "collection_sync_operator_covering_index",
            "collection_sync_manual_stage_index",
            "collection_sync_worker_claim_index",
            "collection_sync_worker_five_rounds",
            "collection_sync_idle_wakeup_guard",
            "collection_sync_fallback_fifteen_seconds",
            "collection_sync_shift_window_constant_time",
            '"collection_transport": "immediate_v3"',
            '"collection_ingress_rpc": "ingest_collection_batch_immediate_v3"',
            '"collection_max_events_per_request": 5',
            '"collection_projection": "async_v3_outbox"',
            '"collection_immediate_migration_version"',
            '"collection_immediate_release_version"',
            '"collection_async_migration_version"',
            '"collection_async_release_version"',
            '"collection_runtime_migration_version"',
            '"collection_runtime_release_version"',
            '"collection_health_probe": "runtime_catalog_snapshot"',
            "needs: [database-release]",
            "actions/checkout@v6",
            "actions/setup-node@v6",
            "actions/upload-pages-artifact@v5",
            "actions/deploy-pages@v5",
        ),
        "workflow",
    )
    for unsafe_marker in ("Pulando migracao", "Skipping database migrations"):
        if unsafe_marker in workflow:
            fail(f"workflow permite falso positivo: {unsafe_marker}")
    require_none(
        workflow,
        (
            "REQUIRED_MICRO_BATCH_MIGRATION_VERSION",
            "REQUIRED_MICRO_BATCH_RELEASE_VERSION",
            "REQUIRED_SYNC_COLLECTION_MIGRATION_VERSION",
            "REQUIRED_SYNC_COLLECTION_RELEASE_VERSION",
            '"collection_sync_migration_version"',
            '"collection_sync_release_version"',
            "get_public_collection_micro_batch_release",
            "MICRO_BATCH_RELEASE_OK",
            "collection_micro_batch_explicit_grants",
            '"collection_transport": "async"',
        ),
        "workflow",
    )

    collection_service = read(repo / "src" / "lib" / "collectionService.js")
    require_all(
        collection_service,
        ("get_collection_dashboard_snapshot_v2", "get_operator_shift_kpis_v2"),
        "serviço de coleta",
    )

    traceability_page = read(repo / "src" / "pages" / "TraceabilityCollection.jsx")
    if "modalOpen={isAnyModalOpen}" not in traceability_page:
        fail("página não suspende scanner durante modais")

    collection_item = read(repo / "src" / "components" / "collection" / "CollectionReadItem.jsx")
    action_start = collection_item.find("{/* Ações rápidas no card */}")
    if action_start < 0:
        fail("bloco de ações do Histórico não localizado")
    action_block = collection_item[action_start:]
    if action_block.count("<Button") < 3 or action_block.count('type="button"') < 3:
        fail("Ocorrência/Reprovar/Histórico não estão protegidos com type=button")

    scanner = read(repo / "src" / "components" / "traceability" / "TraceabilityScannerPanel.jsx")
    require_all(
        scanner,
        (
            "modalOpen = false",
            "isSuspended",
            "hasOpenDialog",
            "DUPLICATE_TRIGGER_GUARD_MS",
            "parseProductionScanCode",
            "if (mode === 'scanner' && parsed.valid)",
            "setValue('')",
            "Promise.resolve(onRead",
            "fastPath: true",
            "exactDigitCapture: parsed.kind === 'digits'",
            "expectedCodeLength: parsed.kind === 'digits' ? PRODUCTION_SCAN_LENGTH : null",
            "GENERATED_SCAN_SETTLE_MS",
            "GENERATED_SCAN_MAX_KEY_INTERVAL_MS",
        ),
        "captura imediata do scanner",
    )
    require_none(
        scanner,
        ("autoSubmitTimer", "value.trim().length < 3", "setTimeout(() => submitInput(), 160)"),
        "captura imediata do scanner",
    )

    tag_input = read(repo / "src" / "components" / "traceability" / "ProductionTagInput.jsx")
    require_all(
        tag_input,
        (
            "inputMode={manual ? 'text' : 'numeric'}",
            "09950001",
            "disparada automaticamente",
            "digitCount}/{PRODUCTION_SCAN_LENGTH}",
        ),
        "entrada visual de 8 dígitos",
    )
    require_none(tag_input, ('pattern="[0-9]*"',), "entrada aceita o código gerado da etiqueta")

    scan_rules = read(repo / "src" / "lib" / "productionScanCode.js")
    require_all(
        scan_rules,
        (
            "PRODUCTION_SCAN_LENGTH = 8",
            "PRODUCTION_SCAN_PATTERN = /^\\d{8}$/",
            "overflow",
            "hasUnsupportedCharacters",
            "preservando zeros à esquerda",
            "GENERATED_SCAN_PREFIXES = Object.freeze(['MARCENARIA-', 'PCP-SEM-ETIQUETA-'])",
            "GENERATED_SCAN_MAX_LENGTH = 64",
            "GENERATED_SCAN_PATTERN = /^(?:MARCENARIA|PCP-SEM-ETIQUETA)(?:-[A-Z0-9]+){3,}$/",
        ),
        "regra de código produtivo",
    )

    fast_service = read(repo / "src" / "lib" / "fastProductionReadingService.js")
    require_all(
        fast_service,
        (
            "processFastProductionReading",
            "normalizeProductionScanCode",
            "supabase.rpc('process_production_reading'",
            "fastPath: true",
            "expectedCodeLength: isGeneratedScanCode(code) ? null : PRODUCTION_SCAN_LENGTH",
        ),
        "serviço rápido de coleta",
    )
    require_none(
        fast_service,
        ("resolveProductionContext", "productionContextToEntryFields"),
        "serviço rápido de coleta",
    )

    dispatcher = read(repo / "src" / "lib" / "collectionEventDispatcher.js")
    require_all(
        dispatcher,
        (
            "processFastProductionReading",
            "event.fastPath === true",
            "event.exactDigitCapture === true",
        ),
        "roteamento do caminho rápido",
    )

    queue_hook = read(repo / "src" / "hooks" / "useCollectionQueue.js")
    require_all(
        queue_hook,
        (
            "refreshStatsSafely",
            "const id = await enqueueCollectionEvent(payload)",
            "não bloqueia o próximo código",
        ),
        "fila rápida e FIFO",
    )
    audit_collection_queue_lock(queue_hook)

    realtime = read(repo / "src" / "hooks" / "useProductionRealtimeSync.js")
    realtime_policy = read(repo / "src" / "lib" / "productionRealtimePolicy.js")
    require_all(
        realtime,
        ("PRODUCTION_TABLE_QUERY_KEYS as TABLE_TO_QUERY_KEYS",
         "PRODUCTION_REALTIME_TABLES as REALTIME_TABLES",
         "from '@/lib/productionRealtimePolicy'", "tables: REALTIME_TABLES",
         "subscribeProductionRefresh(supabase",
         "TABLE_TO_QUERY_KEYS[payload.table]", "startProductionRealtimeRecovery(revisionRecovery.check)",
         "onFallback: recoverAllActive", "get_production_refresh_revision_v1", "revisionRecovery.stop()"),
        "uso do mapa Realtime importado",
    )
    revision_recovery = read(repo / "src" / "lib" / "productionRevisionRecovery.mjs")
    require_all(
        revision_recovery,
        ("FULL_PRODUCTION_RECOVERY_MS=5*60_000", "data.sector_id!==scope.id",
         "data.enabled!==true", "if(stopped||inFlight)", "controller?.abort()",
         "onFallback({untrackedOnly:true})", "onFallback()"),
        "recuperação por revisão com escopo, cancelamento e fallback preservados",
    )
    refresh_transport = read(repo / "src" / "lib" / "productionRefreshTransport.js")
    require_all(
        refresh_transport,
        ("tables.forEach(table => legacy.on('postgres_changes'",
         "payload.tables.filter(table => tables.includes(table))",
         "data.topic !== `production:sector:${sectorId}`",
         "config: { private: true",
         "broadcastActive = true", "close(legacy)"),
        "transporte Realtime com mapa restrito, fallback e canal privado do setor",
    )
    require_all(
        realtime_policy,
        ("production_cell_lot_states", "production_cell_active_contexts",
         "gamification-production-teams", "dashboard-quality",
         "PRODUCTION_REALTIME_TABLES = Object.keys(roots)",
         "PRODUCTION_RECOVERY_INTERVAL_MS = 30_000",
         "PRODUCTION_DISCONNECTED_INTERVAL_MS = 15_000", "'CLOSED'"),
        "mapa Realtime e recuperação de KPIs",
    )

    app = read(repo / "src" / "App.jsx")
    app_layout = read(repo / "src" / "components" / "layout" / "AppLayout.jsx")
    daily_summary = read(repo / "src" / "pages" / "DailySummary.jsx")
    workspace = read(repo / "src" / "components" / "sectors" / "SectorWorkspace.jsx")
    realtime_mounts = sum(
        content.count("useProductionRealtimeSync(") + content.count("useRealtimeSync(")
        for content in (app, app_layout, daily_summary, workspace)
    )
    if realtime_mounts != 1 or "useProductionRealtimeSync(" not in workspace:
        fail(f"Realtime setorial deve ter exatamente um proprietário; encontrado={realtime_mounts}")
    require_all(
        workspace,
        (
            "const { user } = useAuth();",
            "shouldEnableGlobalProductionRealtime(location.pathname, location.search)",
            "useProductionRealtimeSync({ enabled: shouldEnableGlobalProductionRealtime(location.pathname, location.search) });",
            "state.context && <ScopedRealtime />",
            "user?.id}:${state.context?.generation || 'setup'}",
        ),
        "Realtime condicionado à sessão, ao setor validado e à rota",
    )
    realtime_route_policy = read(repo / "src" / "lib" / "realtimeRoutePolicy.js")
    require_all(
        realtime_route_policy,
        (
            "const normalizedPath = normalizePathname(pathname);",
            "normalizedPath === '/coleta'",
            "normalizedPath === '/coleta-rastreabilidade'",
            "normalizedPath === '/coleta-codigo-rfid'",
            "if (normalizedPath !== '/entrada') return true;",
            "new URLSearchParams(search || inlineSearch).get('modo')",
            "return Boolean(mode) && mode !== 'coleta' && mode !== 'collection';",
        ),
        "isolamento do Realtime global na coleta e no modo efetivo da entrada",
    )
    collection_recent_reads = read(
        repo / "src" / "components" / "collection" / "CollectionRecentReadsPanel.jsx"
    )
    require_all(
        collection_recent_reads,
        (
            "subscribeToCollectionHistory({",
            "{ queryKey: ['collection-kpis', cellName] }",
            "{ queryKey: ['operator-shift-kpis', operatorId] }",
            "COLLECTION_HISTORY_FALLBACK_MIN_MS = 60_000",
            "COLLECTION_HISTORY_FALLBACK_MAX_MS = 90_000",
            "if (!cellName || !periodicReconciliationEnabled) return undefined;",
            "getCollectionHistoryFallbackDelay()",
        ),
        "fallback filtrado de histórico, KPIs e lotes na coleta",
    )
    require_all(
        traceability_page,
        ("COLLECTION_SAFETY_RECONCILIATION_MIN_MS = 60_000",
         "COLLECTION_SAFETY_RECONCILIATION_JITTER_MS = 30_000",
         "realtimeEnabled={false}", "periodicReconciliationEnabled={false}"),
        "reconciliação centralizada sem canais e timers duplicados na coleta",
    )

    approval_modal = read(repo / "src" / "components" / "replacement" / "ReplacementApproveModal.jsx")
    # A aprovação continua sem formulário, mas pede uma confirmação curta antes de gravar
    # (teste de usabilidade de 20/12/2026, P-14): o clique sozinho não chama o banco.
    require_all(
        approval_modal,
        ("approveReplacement(orderId)", "A aprovação é uma autorização de produção", "<AlertDialog", "AlertDialogCancel"),
        "aprovação da reposição com confirmação curta",
    )
    require_none(
        approval_modal,
        ("<Dialog", "selected_cells", "selectedCells", 'type="password"', "Justificativa", "<Input", "<Textarea", "useEffect"),
        "aprovação da reposição com confirmação curta",
    )

    approval_service = read(repo / "src" / "lib" / "replacementApprovalService.js")
    require_all(
        approval_service,
        (
            "automaticEntriesSupported: false",
            "approvalMode: 'station_queue'",
            "automatic_entries || 0",
            "baixa automática indevida",
        ),
        "serviço de aprovação da reposição",
    )
    require_none(approval_service, ("selected_cells:", "notes: notes.trim()"), "serviço de aprovação da reposição")

    force_modal = read(repo / "src" / "components" / "replacement" / "ReplacementForceCompleteModal.jsx")
    require_all(
        force_modal,
        ("Justificativa obrigatória", "Nenhuma senha adicional é solicitada", "reason.trim()"),
        "conclusão forçada",
    )
    require_none(force_modal, ('type="password"', "adminPassword", "Senha do Administrador"), "conclusão forçada")

    replacement_card = read(repo / "src" / "components" / "replacement" / "ReplacementOrderCard.jsx")
    require_all(
        replacement_card,
        ("force_complete_replacements", "Aprovar Reposição", "Concluir Forçada"),
        "cartão de reposição",
    )

    station = read(repo / "src" / "pages" / "ReplacementStationPage.jsx")
    require_all(
        station + read(repo / "src" / "components" / "replacement" / "ReplacementPieceDetails.jsx")
        + read(repo / "src" / "components" / "consultation" / "PieceDrawingPreview.jsx"),
        (
            "<ReplacementQueueWorkspace",
            "<PieceDrawingPreview",
            "<PieceIdentificationCodes",
            "Cor / padrão",
            "Espessura",
            "DESENHO NÃO OFICIAL",
        ),
        "posto de reposição",
    )

    roles = read(repo / "src" / "lib" / "roleProfiles.js")
    require_all(
        roles,
        (
            "quality_manager",
            "force_complete_replacements: true",
            "['quality_manager', 'supervisor', 'manager', 'admin']",
        ),
        "hierarquia de papéis",
    )

    generated_label_sql = read(migrations / "20261115060000_collection_generated_label_code_v1.sql")
    require_all(
        generated_label_sql,
        (
            "normalize_collection_scan_code",
            "^(MARCENARIA|PCP-SEM-ETIQUETA)(-[A-Z0-9]+){3,}$",
            "length(label) <= 64",
            "WHEN digits ~ '^[0-9]{8}$' THEN digits",
        ),
        "contrato SQL do código gerado na etiqueta (MARCENARIA-/PCP-SEM-ETIQUETA-)",
    )

    edge = read(repo / "supabase" / "functions" / "admin-users" / "index.ts")
    require_all(
        edge,
        ("'quality_manager'", "quality_manager: 25", "canonicalManagedCells"),
        "Edge Function de usuários",
    )

    print("AUDIT_ACPROD_ROLLOUT_OK")
    print(f"ledger_versions={len(REQUIRED_LEDGER)}")
    print("database_gate=collection_fast8_v8_5+async_v8_8+runtime_v9_2_3+immediate_v3_fail_closed")
    print("scanner_trigger=immediate_on_eighth_digit")
    print("scanner_input=exactly_8_numeric_digits_or_pcp_generated_label")
    print("scanner_throughput=non_blocking_capture_fifo_sync")
    print("collection_rpc=single_round_trip_fast_path")
    print("history_modal=protected")
    print("replacement_flow=v8_4_preserved")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
