// Public metadata only: this gate does not read people, grants or HR records.
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_ANON_KEY;
if (!url || !key) throw new Error('PEOPLE_RELEASE: missing public database configuration');
if (!process.env.EXPECTED_API_HOST || new URL(url).hostname !== process.env.EXPECTED_API_HOST) {
  throw new Error('PEOPLE_RELEASE: database project does not match deployment');
}
const response = await fetch(`${url}/rest/v1/rpc/get_people_capacity_release_state`, {
  method: 'POST',
  headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
  body: '{}',
  signal: AbortSignal.timeout(30000),
});
if (!response.ok) throw new Error(`PEOPLE_RELEASE: marker returned HTTP ${response.status}`);
const raw = await response.json();
const marker = Array.isArray(raw) ? raw[0] : raw;
if (!marker || marker.schema_ready !== true ||
  marker.migration_version !== process.env.REQUIRED_PEOPLE_MIGRATION_VERSION ||
  marker.release_version !== process.env.REQUIRED_PEOPLE_RELEASE_VERSION) {
  throw new Error('PEOPLE_RELEASE: protected schema or version is incompatible');
}
console.log(`PEOPLE_CAPACITY_RELEASE_OK migration=${marker.migration_version} release=${marker.release_version}`);
