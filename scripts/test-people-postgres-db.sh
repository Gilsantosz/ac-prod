#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# No application connection settings are read. HR_TEST_PGHOST/PORT/USER/
# PASSWORD/DATABASE are allowed only in CI for the empty hr_fixture service.
node tests/hr/postgres.mjs
