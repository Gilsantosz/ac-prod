import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// A semantic regression for single JSONB evaluation with and without a shape guard. Full metrics,
// authorization and rollback regression remain in tests/external-metrics/database.mjs.
const source = await readFile(new URL('../../supabase/migrations/20261019223327_dashboard_csv_priority_loading.sql', import.meta.url), 'utf8');
const originalProjection = source.match(/jsonb_build_object\('id',decision\.apply_before_state[\s\S]*?\) after_state/)?.[0];
assert.ok(originalProjection, 'the original before/after narrow projection must be present');
const optimizedProjection = originalProjection
  .replaceAll('decision.apply_before_state', 'snapshot_before.value')
  .replaceAll('decision.after_state', 'snapshot_after.value');
const guardedSources = `
 CROSS JOIN LATERAL (
  SELECT CASE WHEN jsonb_typeof(decision.apply_before_state)='object'
   THEN decision.apply_before_state || '{}'::jsonb ELSE '{}'::jsonb END value OFFSET 0
 ) snapshot_before
 CROSS JOIN LATERAL (
  SELECT CASE WHEN jsonb_typeof(decision.after_state)='object'
   THEN decision.after_state || '{}'::jsonb ELSE '{}'::jsonb END value OFFSET 0
 ) snapshot_after`;
const unguardedSources = `
 CROSS JOIN LATERAL (
  SELECT decision.apply_before_state || '{}'::jsonb value OFFSET 0
 ) snapshot_before
 CROSS JOIN LATERAL (
  SELECT decision.after_state || '{}'::jsonb value OFFSET 0
 ) snapshot_after`;
const physicalStart = source.indexOf("nullif(btrim(physical.apply_before_state->>'material')");
const physicalEnd = source.indexOf('origin.origin_count', physicalStart);
assert.ok(physicalStart > 0 && physicalEnd > physicalStart, 'the physical dimensions projection must be present');
const physicalProjection = source.slice(physicalStart, physicalEnd).trim().replace(/,$/, '');
const evaluatedPhysicalProjection = physicalProjection.replaceAll('physical.apply_before_state', 'snapshot_physical.value');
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
  ['{"id":7,"route_steps":"bad","completed_steps":{"bad":true},"width":{"bad":true},"height":[1,2]}', '{"id":8,"route_steps":false,"completed_steps":5}'],
  [JSON.stringify({ id: 'x', route_steps: ['cut'], completed_steps: ['cut', null, 'cut'], unrelated: 'x'.repeat(100000) }),
    JSON.stringify({ id: 'x', route_steps: ['cut'], completed_steps: ['cut', 'edge', null, 'edge', 'packaging'], unrelated: 'y'.repeat(100000) })],
];
const db = new PGlite();
let checks = 0;
let assertions = 0;
try {
  const input = 'WITH decision AS(SELECT $1::jsonb apply_before_state,$2::jsonb after_state) ';
  for (const values of cases) {
    const original = (await db.query(`${input} SELECT ${originalProjection} FROM decision`, values)).rows;
    const guarded = (await db.query(`${input} SELECT ${optimizedProjection} FROM decision ${guardedSources}`, values)).rows;
    const unguarded = (await db.query(`${input} SELECT ${optimizedProjection} FROM decision ${unguardedSources}`, values)).rows;
    assert.deepEqual(guarded, original); assertions++;
    assert.deepEqual(unguarded, original); assertions++;
    const physicalInput = `${input},physical AS(SELECT apply_before_state FROM decision) `;
    const originalPhysical = (await db.query(`${physicalInput} SELECT ${physicalProjection} FROM physical`, values)).rows;
    for (const expression of [
      "CASE WHEN jsonb_typeof(physical.apply_before_state)='object' THEN physical.apply_before_state || '{}'::jsonb ELSE '{}'::jsonb END",
      "physical.apply_before_state || '{}'::jsonb",
    ]) {
      const evaluated = (await db.query(`${physicalInput} SELECT ${evaluatedPhysicalProjection} FROM physical CROSS JOIN LATERAL(SELECT ${expression} value OFFSET 0) snapshot_physical`, values)).rows;
      assert.deepEqual(evaluated, originalPhysical); assertions++;
    }
    checks++;
  }
  // The raw scalar/array type can change, while all object-key extractions stay NULL.
  const types = (await db.query(`SELECT
    jsonb_typeof(NULL::jsonb || '{}'::jsonb) sql_null,
    jsonb_typeof('null'::jsonb || '{}'::jsonb) json_null,
    jsonb_typeof('[]'::jsonb || '{}'::jsonb) empty_array,
    jsonb_typeof('42'::jsonb || '{}'::jsonb) scalar,
    jsonb_typeof('{}'::jsonb || '{}'::jsonb) object,
    ('42'::jsonb || '{}'::jsonb)->>'material' scalar_material`)).rows[0];
  assert.deepEqual(types, { sql_null: null, json_null: 'array', empty_array: 'array', scalar: 'array', object: 'object', scalar_material: null }); assertions++;
  const order = (await db.query(`${input} SELECT ${optimizedProjection} FROM decision ${unguardedSources}`, cases[9])).rows[0];
  assert.deepEqual(order.apply_before_state.completed_steps, ['cut', null, 'cut']); assertions++;
  assert.deepEqual(order.after_state.completed_steps, ['cut', 'edge', null, 'edge', 'packaging']); assertions++;
  console.log(JSON.stringify({ passed: true, equivalenceCases: checks, assertions, variant: 'JSONB concat {} plus LATERAL OFFSET 0, guarded and unguarded', physicalDimensionsEquivalent: true, productionQueries: 0 }));
} finally { await db.close(); }
