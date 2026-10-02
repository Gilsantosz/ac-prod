#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
image="postgres:17.6"
name="acprod-teams-${GITHUB_RUN_ID:-local}-$$"
out="test-results/collection-teams-db"
mkdir -p "$out"
docker pull "$image" >/dev/null
docker run --name "$name" --network none -e POSTGRES_HOST_AUTH_METHOD=trust -d "$image" >/dev/null
trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
# The image first starts a temporary socket-only server for initialization.
# Wait for TCP so its shutdown cannot race the first test query.
for i in $(seq 1 45); do docker exec "$name" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 1; done
docker exec "$name" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 || { docker logs "$name"; exit 1; }
sql() { docker exec -i "$name" psql -h 127.0.0.1 -U postgres -X -v ON_ERROR_STOP=1 "$@"; }
python3 tests/collection-teams/build_dependencies.py > "$out/dependencies.sql"
for file in tests/collection-teams/schema.sql "$out/dependencies.sql" supabase/migrations/20260928035150_collection_work_teams.sql tests/collection-teams/acceptance.sql; do
  echo "SQL_PHASE $file"
  sql < "$file" > "$out/$(basename "$file").log" 2>&1 || { tail -60 "$out/$(basename "$file").log"; exit 1; }
done
# Distinct transactions, same teammate, different leaders/devices: only one wins.
for spec in 'alice fixture-a device-race-a' 'carol fixture-c device-race-c'; do
  read -r lead credential device <<< "$spec"
  sql -Atc "SET ROLE authenticated; SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false); SELECT test.concurrent_login('$lead','$credential','$device');" > "$out/race-$lead.log" 2>&1 &
done
wait
wins=$(cat "$out"/race-*.log | grep -cx 't' || true)
[[ "$wins" == 1 ]] || { cat "$out"/race-*.log; exit 1; }
echo "SELECT test.ok((SELECT count(*)=1 FROM public.collection_work_teams WHERE ended_at IS NULL AND expires_at>now()),'concurrent shared-member logins permit only one crew');" | sql >/dev/null
sql < supabase/rollbacks/20260928030000_collection_work_teams.sql > "$out/rollback.log" 2>&1
sql < tests/collection-teams/rollback-check.sql >> "$out/rollback.log" 2>&1 || { cat "$out/rollback.log"; exit 1; }
checks=$(sql -Atc 'SELECT count(*) FROM test.checks')
sha256sum supabase/migrations/20260928035150_collection_work_teams.sql supabase/rollbacks/20260928030000_collection_work_teams.sql tests/collection-teams/*.sql > "$out/hashes.txt"
printf '{"passed":true,"assertions":%s,"concurrent_winners":%s,"postgres_image":"%s","network":"none"}\n' "$checks" "$wins" "$image" > "$out/results.json"
echo "COLLECTION_TEAMS_SQL_PASS $checks assertions"
