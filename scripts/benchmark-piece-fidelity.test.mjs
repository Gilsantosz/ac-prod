import test from 'node:test';
import assert from 'node:assert/strict';
import { runBenchmark, validateGuide } from './benchmark-piece-fidelity.mjs';

function guide() {
  const parts = Array.from({ length: 8 }, (_, i) => ({ piece: { id: `part-${i}` } }));
  const technical_by_piece = Object.fromEntries(parts.map(({ piece }) => [piece.id, {
    validation: { validated: true }, frame: { confirmed: true }, material: { state: 'validated' },
    grain: { state: 'validated' }, operations: [{ type: 'hole', state: 'validated', face: 'A', diameter: 5, depth: 10,
      confirmed: { face: true, position: true, diameter: true, depth: true } }],
  }]));
  return { validated: true, parts, technical_by_piece };
}
const config = { url: 'http://synthetic.invalid', anonKey: 'SENSITIVE_TEST_KEY', token: 'e'.repeat(64),
  runId: '00000000-0000-4000-8000-000000000001', expectedParts: 8, warmDelayMs: 0 };

test('two waves start exactly 100 simultaneous requests, redact credentials, and require observed indexing', async () => {
  let pending = 0, maximum = 0, calls = 0;
  const result = await runBenchmark(config, { allowLocalFixture: true, delay: async () => {}, fetch: async (_url, options) => {
    pending++;maximum = Math.max(maximum, pending);calls++;
    assert.equal(options.cache, 'no-store');
    await new Promise(resolve => setImmediate(resolve));pending--;
    return new Response(JSON.stringify(guide()), { status: 200 });
  } });
  assert.equal(calls, 200);assert.equal(maximum, 100);assert.equal(result.guide_http_gate_passed, true);
  assert.equal(result.guide_during_metadata_index_gate_passed, false);
  assert.ok(!JSON.stringify(result).includes(config.anonKey));assert.ok(!JSON.stringify(result).includes(config.token));
});

test('a valid HTTP body cannot hide missing technical confirmations or transport errors', async () => {
  const invalid = guide();invalid.technical_by_piece['part-7'].operations[0].depth = null;
  assert.equal(validateGuide(invalid), 'invalid_confirmed_hole');
  let calls = 0;
  const result = await runBenchmark(config, { allowLocalFixture: true, delay: async () => {}, fetch: async () => {
    calls++;
    if (calls === 1) return new Response('sensitive raw server message', { status: 503 });
    if (calls === 2) return new Response(JSON.stringify(invalid));
    return new Response(JSON.stringify(guide()));
  } });
  assert.equal(result.guide_http_gate_passed, false);assert.equal(result.waves[0].failed, 2);
  assert.deepEqual(result.waves[0].errors, { http_503: 1, invalid_confirmed_hole: 1 });
  assert.ok(!JSON.stringify(result).includes('sensitive raw server message'));
});

test('production URL is rejected and only a matching timed metadata-index receipt passes overlap', async () => {
  await assert.rejects(runBenchmark({ ...config, url: 'https://production.supabase.co' }), /capacity-test/);
  const timestamps = ['2026-11-05T19:00:00Z','2026-11-05T19:00:01Z','2026-11-05T19:00:10Z','2026-11-05T19:00:11Z'];
  const result = await runBenchmark(config, { allowLocalFixture: true, date: () => timestamps.shift(), delay: async () => {},
    indexingReceipt: { environment: 'capacity-test', phase: 'synthetic_metadata_index', run_id: config.runId,
      processing_started_at: '2026-11-05T19:00:02Z', processing_completed_at: '2026-11-05T19:00:08Z',
      queued_jobs_before: 24, processed_jobs: 12, queued_jobs_after: 12 },
    fetch: async () => new Response(JSON.stringify(guide())),
  });
  assert.equal(result.guide_during_metadata_index_gate_passed, true);
});
