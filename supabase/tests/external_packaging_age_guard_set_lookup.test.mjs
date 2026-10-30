import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const root = new URL('../../', import.meta.url);
const migrationPath = 'supabase/migrations/20261030184716_external_packaging_age_guard_set_lookup.sql';
const rollbackPath = migrationPath.replace('/migrations/', '/rollbacks/');
const migration = await readFile(new URL(migrationPath, root), 'utf8');
const rollback = await readFile(new URL(rollbackPath, root), 'utf8');
const original = rollback.match(/EXECUTE \$replacement\$([\s\S]*?)\$replacement\$/)?.[1];
assert.ok(original, 'rollback includes the exact affected production helper');
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const IMPORT = id(1), OTHER = id(2), PIECE = id(101), SNAPSHOT = id(102), UNRELATED = id(103);
const CREATED = '2026-10-30T12:00:00Z', NEW = '2026-10-30T12:01:00Z', OLD = '2026-10-30T11:59:00Z';
let checks = 0;
const same = (a, b, message) => { assert.deepEqual(a, b, message); checks += 1; };
const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.value;
const definitionHash = () => scalar("SELECT md5(pg_get_functiondef('private.external_packaging_validate_request_age_v1(uuid)'::regprocedure)) AS value");
const metadata = () => scalar("SELECT to_jsonb(p)-'prosrc' AS value FROM pg_proc p WHERE oid='private.external_packaging_validate_request_age_v1(uuid)'::regprocedure");
const state = () => scalar(`SELECT jsonb_build_object(
 'imports',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM private.external_packaging_imports i),
 'decisions',(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM private.external_packaging_decisions d),
 'replacements',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.replacement_orders r)) AS value`);
const decision = (patch = {}) => ({ import_id: IMPORT, piece_id: PIECE, action: 'complete', processed: false, match_context: {}, ...patch });
const replacement = (patch = {}) => ({ original_piece_id: PIECE, replacement_piece_id: null, status: 'requested', created_at: NEW, ...patch });
const scenarios = [
 { name: 'no newer requests', replacements: [] },
 { name: 'new request for original decision piece', replacements: [replacement()], code: '40001' },
 { name: 'new request for replacement decision piece', replacements: [replacement({ original_piece_id: UNRELATED, replacement_piece_id: PIECE })], code: '40001' },
 { name: 'new request for snapshot original', decisions: [decision({ match_context: { replacement_completion: { piece_ids: [SNAPSHOT] } } })], replacements: [replacement({ original_piece_id: SNAPSHOT })], code: '40001' },
 { name: 'snapshot reference never broadens replacement-side matching', decisions: [decision({ match_context: { replacement_completion: { piece_ids: [SNAPSHOT] } } })], replacements: [replacement({ original_piece_id: UNRELATED, replacement_piece_id: SNAPSHOT })] },
 ...['completed', 'cancelled', 'Finalizada', 'Cancelada'].map(status => ({ name: `closed status ${status}`, replacements: [replacement({ status })] })),
 { name: 'null status is not an open request', replacements: [replacement({ status: null })] },
 { name: 'older request is permitted', replacements: [replacement({ created_at: OLD })] },
 { name: 'equal timestamps are permitted', replacements: [replacement({ created_at: CREATED })] },
 { name: 'null request time is ignored', replacements: [replacement({ created_at: null })] },
 { name: 'processed decision is excluded', decisions: [decision({ processed: true })], replacements: [replacement()] },
 { name: 'null processed decision is excluded', decisions: [decision({ processed: null })], replacements: [replacement()] },
 ...['missing', 'external', 'conflict', 'invalid'].map(action => ({ name: `action ${action} is excluded`, decisions: [decision({ action })], replacements: [replacement()] })),
 { name: 'other import decisions are excluded', decisions: [decision({ import_id: OTHER })], replacements: [replacement()] },
 { name: 'unknown import is permitted', target: id(999), replacements: [replacement()] },
 { name: 'empty snapshot array is permitted', decisions: [decision({ match_context: { replacement_completion: { piece_ids: [] } } })], replacements: [replacement({ original_piece_id: UNRELATED })] },
 { name: 'missing snapshot object is permitted', decisions: [decision({ match_context: {} })], replacements: [replacement({ original_piece_id: UNRELATED })] },
 { name: 'SQL null context is permitted', decisions: [decision({ match_context: null })], replacements: [replacement({ original_piece_id: UNRELATED })] },
 { name: 'null piece uses snapshot identity', decisions: [decision({ piece_id: null, match_context: { replacement_completion: { piece_ids: [SNAPSHOT] } } })], replacements: [replacement({ original_piece_id: SNAPSHOT })], code: '40001' },
 { name: 'duplicate references preserve rejection', decisions: [decision({ match_context: { replacement_completion: { piece_ids: [PIECE, PIECE] } } }), decision()], replacements: [replacement(), replacement()], code: '40001' },
 { name: 'unrelated new requests are permitted', replacements: [replacement({ original_piece_id: UNRELATED })] },
 { name: 'closed direct request does not hide newer snapshot request', decisions: [decision({ match_context: { replacement_completion: { piece_ids: [SNAPSHOT] } } })], replacements: [replacement({ status: 'completed' }), replacement({ original_piece_id: SNAPSHOT })], code: '40001' },
 { name: 'JSON null snapshot keeps its malformed-input error', decisions: [decision({ match_context: { replacement_completion: { piece_ids: null } } })], replacements: [replacement({ original_piece_id: UNRELATED })], code: '22023' },
 { name: 'invalid UUID snapshot keeps its malformed-input error', decisions: [decision({ match_context: { replacement_completion: { piece_ids: ['invalid-uuid'] } } })], replacements: [replacement({ original_piece_id: UNRELATED })], code: '22P02' },
 { name: 'many historical requests do not affect request age', historical: true, replacements: [] },
];

async function seed(scenario) {
 await db.exec('TRUNCATE private.external_packaging_decisions,public.replacement_orders;');
 for (const row of scenario.decisions || [decision()]) await db.query('INSERT INTO private.external_packaging_decisions(import_id,piece_id,action,processed,match_context) VALUES($1,$2,$3,$4,$5)', [row.import_id,row.piece_id,row.action,row.processed,row.match_context === null ? null : JSON.stringify(row.match_context)]);
 for (const [n, row] of (scenario.replacements || []).entries()) await db.query('INSERT INTO public.replacement_orders(id,original_piece_id,replacement_piece_id,status,created_at) VALUES($1,$2,$3,$4,$5)', [id(1000+n),row.original_piece_id,row.replacement_piece_id,row.status,row.created_at]);
 if (scenario.historical) await db.query("INSERT INTO public.replacement_orders(id,original_piece_id,status,created_at) SELECT ('00000000-0000-4000-8001-'||lpad(n::text,12,'0'))::uuid,$1,'requested',$2::timestamptz FROM generate_series(1,759) n", [PIECE,OLD]);
}
async function outcome(target = IMPORT) {
 try { await db.query('SELECT private.external_packaging_validate_request_age_v1($1)', [target]); return { ok: true }; }
 catch (error) { return { code: error.code, message: error.message }; }
}
async function runScenarios() {
 const results = [];
 for (const scenario of scenarios) {
  await seed(scenario);
  const before = await state();
  const result = await outcome(scenario.target);
  same(result.code, scenario.code, scenario.name);
  same(await state(), before, `${scenario.name}: guard never mutates business rows`);
  results.push(result);
 }
 return results;
}

try {
 await db.exec(`CREATE SCHEMA private;
 CREATE TABLE private.external_packaging_imports(id uuid PRIMARY KEY,created_at timestamptz);
 CREATE TABLE private.external_packaging_decisions(id bigserial PRIMARY KEY,import_id uuid,piece_id uuid,action text,processed boolean,match_context jsonb);
 CREATE TABLE public.replacement_orders(id uuid PRIMARY KEY,original_piece_id uuid,replacement_piece_id uuid,status text,created_at timestamptz);
 CREATE INDEX ON private.external_packaging_decisions(import_id);
 CREATE INDEX ON public.replacement_orders(original_piece_id,status);
 CREATE INDEX ON public.replacement_orders(replacement_piece_id);
 ${original};
 REVOKE ALL ON FUNCTION private.external_packaging_validate_request_age_v1(uuid) FROM PUBLIC;`);
 await db.query('INSERT INTO private.external_packaging_imports VALUES($1,$3),($2,$3)', [IMPORT,OTHER,CREATED]);
 same(await definitionHash(), '0041e717089afb5912bf85c5644dabe4', 'baseline reproduces exact live helper');
 const before = await metadata();
 const baseline = await runScenarios();
 await db.exec(migration);
 same(await metadata(), before, 'function identity, owner, ACL, volatility, invoker status and search path are preserved');
 same(await definitionHash(), '0f3ebc29f1616773e40c4137d095a03d', 'actual migration installs reviewed function');
 same(await runScenarios(), baseline, 'all outcomes and error messages match baseline');
 await db.exec(rollback);
 same(await definitionHash(), '0041e717089afb5912bf85c5644dabe4', 'rollback restores exact live function');
 same(await metadata(), before, 'rollback preserves metadata');
 await db.exec('GRANT EXECUTE ON FUNCTION private.external_packaging_validate_request_age_v1(uuid) TO PUBLIC;');
 await assert.rejects(db.exec(migration), /EXTERNAL_PACKAGING_AGE_GUARD_METADATA_DRIFT/); checks += 1;
 await db.exec('ROLLBACK; REVOKE ALL ON FUNCTION private.external_packaging_validate_request_age_v1(uuid) FROM PUBLIC;');
 same(await definitionHash(), '0041e717089afb5912bf85c5644dabe4', 'rejected ACL drift makes no function change');
 await db.exec(original.replace('END $function$', 'END\n $function$'));
 await assert.rejects(db.exec(migration), /EXTERNAL_PACKAGING_AGE_GUARD_SOURCE_DRIFT/); checks += 1;
 await db.exec('ROLLBACK;');
 console.log(JSON.stringify({ passed: true, checks, scenarios: scenarios.length, isolatedPostgreSQL: true, productionMutations: 0, migrationPath }));
} finally { await db.close(); }
