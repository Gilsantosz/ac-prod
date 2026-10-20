import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// A semantic regression for the guarded JSONB identity operation. Full metrics,
// authorization and rollback regression remain in tests/external-metrics/database.mjs.
const source = await readFile(new URL('../../supabase/migrations/20261019223327_dashboard_csv_priority_loading.sql', import.meta.url), 'utf8');
const originalProjection = source.match(/jsonb_build_object\('id',decision\.apply_before_state[\s\S]*?\) after_state/)?.[0];
assert.ok(originalProjection, 'the original before/after narrow projection must be present');
const optimizedProjection = originalProjection
  .replaceAll('decision.apply_before_state', 'snapshot_before.value')
  .replaceAll('decision.after_state', 'snapshot_after.value');
const materializedSources = `
 CROSS JOIN LATERAL (
  SELECT CASE WHEN jsonb_typeof(decision.apply_before_state)='object'
   THEN decision.apply_before_state || '{}'::jsonb ELSE '{}'::jsonb END value OFFSET 0
 ) snapshot_before
 CROSS JOIN LATERAL (
  SELECT CASE WHEN jsonb_typeof(decision.after_state)='object'
   THEN decision.after_state || '{}'::jsonb ELSE '{}'::jsonb END value OFFSET 0
 ) snapshot_after`;
const cases = [
  [null, null],
  ['null', 'null'],
  ['[]', '[1,2]'],
  ['"string"', '"other"'],
  ['42', 'false'],
  ['{}', '{}'],
  ['{"id":null,"route_steps":null,"completed_steps":[]}', '{"id":null,"route_steps":[],"completed_steps":null}'],
  [JSON.stringify({ id: 'abc', lot_id: 'lot', pcp_import_batch_id: 'batch', route_steps: ['cut', 'edge'], completed_steps: ['cut'], width: '123,5', material: 'MDF', height: 320, length: 10, thickness: 18 }),
    JSON.stringify({ id: 'abc', lot_id: 'lot', pcp_import_batch_id: 'batch', route_steps: ['cut', 'edge'], completed_steps: ['cut', 'edge'] })],
  ['{"id":7,"route_steps":"bad","completed_steps":{"bad":true},"width":null}', '{"id":8,"route_steps":false,"completed_steps":5}'],
  [JSON.stringify({ id: 'x', route_steps: ['cut'], completed_steps: [], unrelated: 'x'.repeat(100000) }),
    JSON.stringify({ id: 'x', route_steps: ['cut'], completed_steps: ['cut'], unrelated: 'y'.repeat(100000) })],
];
const db = new PGlite();
let checks = 0;
try {
  const input = 'WITH decision AS(SELECT $1::jsonb apply_before_state,$2::jsonb after_state) ';
  for (const values of cases) {
    const original = (await db.query(`${input} SELECT ${originalProjection} FROM decision`, values)).rows;
    const optimized = (await db.query(`${input} SELECT ${optimizedProjection} FROM decision ${materializedSources}`, values)).rows;
    assert.deepEqual(optimized, original);
    checks++;
  }
  console.log(JSON.stringify({ passed: true, equivalenceChecks: checks, variant: 'guarded JSONB concat {} plus LATERAL OFFSET 0', productionQueries: 0 }));
} finally { await db.close(); }
