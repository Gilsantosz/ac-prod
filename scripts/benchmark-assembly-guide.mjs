import { readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
const { apiKey, token } = JSON.parse(await readFile(process.argv[2], 'utf8'));
const endpoint = 'https://smnsihksrhzbkhcbdjfu.supabase.co/rest/v1/rpc/assembly_guide_v1';
const started = performance.now();
const outcomes = await Promise.all(Array.from({ length: 100 }, async () => {
 const begin = performance.now();
 try {
  const response = await fetch(endpoint, { method: 'POST', headers: { apikey: apiKey, 'Content-Type': 'application/json' },
   body: JSON.stringify({ p_token: token, p_code: '99001122' }), signal: AbortSignal.timeout(20000) });
  const result = await response.json();
  return { ms: performance.now() - begin, http: response.status, valid: response.ok && result.validated === true && result.parts?.length === 1 };
 } catch { return { ms: performance.now() - begin, http: 0, valid: false }; }
}));
const times = outcomes.map(row => row.ms).sort((a,b) => a-b);
const receipt = { environment: 'capacity-test', requests: 100, simultaneous_arrivals: true, module_parts: 1,
 production_writes: 0, errors: outcomes.filter(row => !row.valid).length, elapsed_ms: Math.round(performance.now()-started),
 median_ms: Math.round(times[49]), p95_ms: Math.round(times[94]), max_ms: Math.round(times[99]),
 limitation: 'Bounded HTTP microbenchmark of the new guide reader with one synthetic module. This does not certify 100 browsers, production uploads, or a sustained workload.' };
await writeFile('docs/assembly/capacity-test-100.json',JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
if(receipt.errors)process.exitCode=1;
