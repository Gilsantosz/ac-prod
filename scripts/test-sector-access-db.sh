#!/usr/bin/env bash
# Reproducible, isolated PG17 test. Reads a schema-only baseline; never connects
# to the source database and never modifies an existing Docker container.
set -Eeuo pipefail
sector_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
sector_schema=${1:?Usage: test-sector-access-db.sh /path/to/baseline-schema.sql [artifact-directory]}
sector_artifacts=${2:-"$sector_root/test-results/sector-access-db/$(date -u +%Y%m%dT%H%M%SZ)"}
sector_image=${SECTOR_TEST_IMAGE:-public.ecr.aws/supabase/postgres:17.6.1.167}
sector_container="acprod-sector-test-$(date -u +%Y%m%d%H%M%S)-$$"
sector_started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
sector_phase=bootstrap
mkdir -p "$sector_artifacts"
sector_artifacts=$(cd "$sector_artifacts" && pwd)
sector_finish() {
  sector_result=$?
  trap - EXIT
  docker logs "$sector_container" > "$sector_artifacts/postgres.log" 2>&1 || true
  docker rm -f "$sector_container" > "$sector_artifacts/cleanup.log" 2>&1 || true
  python3 - "$sector_artifacts" "$sector_result" "$sector_phase" "$sector_started" "$sector_image" "$sector_schema" "$sector_root" <<'PY'
import datetime, hashlib, json, pathlib, re, sys
out, code, phase, started, image, schema, root = sys.argv[1:]
root=pathlib.Path(root)
paths=[pathlib.Path(schema),*sorted(root.glob('supabase/migrations/*_sector_*reads.sql')),root/'supabase/migrations/20260927231610_sector_access_dashboard.sql']
report={'status':'passed' if code=='0' else 'failed','exit_code':int(code),'last_phase':phase,'started_at':started,'finished_at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'postgres_image':image,'source_data_copied':False,'release_marker_checks':2 if code=='0' else None,'files':{str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in paths if p.exists()},'assertion_calls':{p.name:len(re.findall(r'(?:SELECT|PERFORM) pg_temp\.(?:assert_true|expect_denied|expect_failure)',p.read_text())) for p in root.glob('supabase/tests/sector*.sql')}}
pathlib.Path(out,'result.json').write_text(json.dumps(report,indent=2)+'\n')
PY
  printf 'Sector database test %s; evidence: %s/result.json\n' "$sector_result" "$sector_artifacts"
  exit "$sector_result"
}
trap sector_finish EXIT
command -v docker >/dev/null
command -v python3 >/dev/null
test -s "$sector_schema"
python3 - "$sector_schema" "$sector_artifacts/schema.sql" <<'PY'
import pathlib,re,sys
source=pathlib.Path(sys.argv[1]).read_text()
# public already exists in every fresh database.
pathlib.Path(sys.argv[2]).write_text(re.sub(r'(?m)^CREATE SCHEMA (?!IF NOT EXISTS )','CREATE SCHEMA IF NOT EXISTS ',source))
PY
docker run --detach --rm --network none --name "$sector_container" \
  --label com.acprod.test=sector-access --env POSTGRES_PASSWORD=local-sector-test-only \
  "$sector_image" > "$sector_artifacts/container.log"
for sector_attempt in $(seq 1 45); do
  if docker exec "$sector_container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$sector_container" pg_isready -h 127.0.0.1 -U postgres >/dev/null
# This database is always created in the new, network-isolated container.
docker exec "$sector_container" createdb -U postgres sector_test
docker exec -i "$sector_container" psql -U postgres -d sector_test -v ON_ERROR_STOP=1 > "$sector_artifacts/bootstrap.log" 2>&1 <<'SQL'
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mes_api') THEN CREATE ROLE mes_api NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION "uuid-ossp" WITH SCHEMA extensions;
SQL
sector_psql() {
  docker exec -i "$sector_container" psql -U postgres -d sector_test -v ON_ERROR_STOP=1 < "$1" > "$sector_artifacts/$2.log" 2>&1
}
sector_phase=restore_schema
sector_psql "$sector_artifacts/schema.sql" source_schema
sector_phase=initial_migration
sector_psql "$sector_root/supabase/migrations/20260927231610_sector_access_dashboard.sql" initial_migration
sector_phase=initial_rls_tests
sector_psql "$sector_root/supabase/tests/sector_access_dashboard.sql" initial_rls_tests
sector_phase=collection_migration
sector_psql "$sector_root/supabase/migrations/20260927231621_sector_collection_scoped_reads.sql" collection_migration
sector_phase=verify_release_marker
docker exec -i "$sector_container" psql -U postgres -d sector_test -v ON_ERROR_STOP=1 > "$sector_artifacts/verify_release_marker.log" 2>&1 <<'SQL'
SET ROLE anon;
DO $$ BEGIN
 IF (public.get_dashboard_sector_release_v1()->>'ready')::boolean IS DISTINCT FROM true
 OR public.get_dashboard_sector_release_v1()->>'release_version' IS DISTINCT FROM '20260927_dashboard_sectors_v1' THEN
  RAISE EXCEPTION 'RELEASE_MARKER_UNAVAILABLE';
 END IF;
END $$;
SQL
sector_phase=collection_rls_tests
sector_psql "$sector_root/supabase/tests/sector_collection_scoped_reads.sql" collection_rls_tests
sector_phase=rollback
sector_psql "$sector_root/supabase/rollbacks/20260927231610_sector_access_dashboard.sql" rollback
sector_phase=verify_rollback
docker exec -i "$sector_container" psql -U postgres -d sector_test -v ON_ERROR_STOP=1 > "$sector_artifacts/verify_rollback.log" 2>&1 <<'SQL'
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM private.sector_access_rollback_functions WHERE pg_get_functiondef(to_regprocedure(signature))<>definition) THEN
  RAISE EXCEPTION 'ROLLBACK_FUNCTION_MISMATCH';
 END IF;
 IF to_regclass('public.sectors') IS NULL OR to_regclass('public.sector_profiles') IS NULL THEN
  RAISE EXCEPTION 'ROLLBACK_DELETED_REGISTRY';
 END IF;
 IF private.sector_access_is_enforced() THEN RAISE EXCEPTION 'ROLLBACK_MODE_MISMATCH'; END IF;
END $$;
SET ROLE anon;
DO $$ BEGIN
 IF (public.get_dashboard_sector_release_v1()->>'ready')::boolean IS DISTINCT FROM false THEN
  RAISE EXCEPTION 'ROLLBACK_RELEASE_MARKER_STILL_READY';
 END IF;
END $$;
SQL
sector_phase=complete
