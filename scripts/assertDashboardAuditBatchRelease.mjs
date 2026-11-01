import {readFile} from 'node:fs/promises';

// Public catalog metadata only; never reads business records or privileged keys.
const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_ANON_KEY;
const project=process.env.EXPECTED_PROJECT_ID;
if(!url||!key||!project)throw new Error('DASHBOARD_BATCH_RELEASE: missing public deployment configuration');
if(new URL(url).hostname!==`${project}.supabase.co`)throw new Error('DASHBOARD_BATCH_RELEASE: unexpected database project');
const contract=JSON.parse(await readFile(new URL('../tests/admin-completion-metrics/batch-contract.json',import.meta.url),'utf8'));
const response=await fetch(`${url}/rest/v1/rpc/get_dashboard_external_completion_release_v2`,{
 method:'POST',headers:{apikey:key,Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:'{}',signal:AbortSignal.timeout(30000),
});
if(!response.ok)throw new Error(`DASHBOARD_BATCH_RELEASE: marker returned HTTP ${response.status}`);
const raw=await response.json(),marker=Array.isArray(raw)?raw[0]:raw;
if(marker?.ready!==true||marker.migration_version!==contract.migrationVersion||marker.release_version!==contract.releaseVersion
 ||marker.contract!==contract.contract||marker.marker_body_md5!==contract.markerBody)throw new Error('DASHBOARD_BATCH_RELEASE: incompatible or changed read contract');
console.log(`DASHBOARD_BATCH_RELEASE_OK migration=${contract.migrationVersion} release=${contract.releaseVersion}`);
