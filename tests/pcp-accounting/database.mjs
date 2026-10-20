import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const root = fileURLToPath(new URL('../../', import.meta.url));
const fixture = name => fs.readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const contract = JSON.parse(await fixture('accounting-contract.json'));
const migration = await fs.readFile(`${root}supabase/migrations/${contract.migration}`, 'utf8');
const rollback = await fs.readFile(`${root}supabase/rollbacks/${contract.migration}`, 'utf8');
const baseline = await fixture('accounting-before.sql');
const db = new PGlite();
let checks = 0;
const same = (a, b, label) => { assert.deepEqual(a, b, label); checks++; };
const ok = (a, label) => { assert.ok(a, label); checks++; };
const scalar = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0];
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = uuid(80001), B = uuid(80002), actor = uuid(81001), revoked = uuid(81002);
const batchA = uuid(82001), batchB = uuid(82002), lotA = uuid(83001), lotB = uuid(83002);
const signature = 'public.production_piece_accounting_for_scope(uuid,uuid)';
const metadataSql = `SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid='${signature}'::regprocedure`;
const relationSql = `SELECT jsonb_agg(jsonb_build_object('name',c.oid::regclass::text,'owner',c.relowner,
  'acl',c.relacl,'options',c.reloptions,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,
  'policies',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid))
  ORDER BY c.oid) FROM pg_class c WHERE c.oid IN ('public.production_pieces'::regclass,
  'public.replacement_orders'::regclass,'sector_workspace.production_pieces'::regclass,
  'sector_workspace.replacement_orders'::regclass)`;
const factSql = `SELECT jsonb_build_object('pieces',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM production_pieces p),
  'orders',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM replacement_orders r))`;
const transaction = async sql => {
  // Apply the shipped envelope intact. Mutation/error tests below strip only
  // these outer transaction statements to keep their fixture changes atomic.
  if (sql.startsWith('-- Bound') && sql.includes('\nBEGIN;\n')) return db.exec(sql);
  await db.exec('BEGIN');
  try { await db.exec(sql); await db.exec('COMMIT'); }
  catch (error) { await db.exec('ROLLBACK'); throw error; }
};
const innerScript = sql => sql.replace(/\nBEGIN;\n/, '\n').replace(/\nCOMMIT;\n$/, '\n');
const context = async ({ role = 'authenticated', sector = A, uid = actor } = {}) => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('test.sector_id',$1,false),set_config('test.actor_id',$2,false)", [sector ?? '', uid ?? '']);
  await db.exec(`SET ROLE ${role}`);
};
const invoke = async (fn, batch, lot) => {
  try {
    return { rows: (await db.query(`SELECT * FROM public.${fn}($1::uuid,$2::uuid) ORDER BY root_piece_id,leaf_piece_id`, [batch, lot])).rows };
  } catch (error) { return { error: error.code }; }
};
const compare = async (name, batch, lot, ctx) => {
  await context(ctx);
  const expected = await invoke('fixture_accounting_baseline', batch, lot);
  const result = await invoke('production_piece_accounting_for_scope', batch, lot);
  same(result, expected, name);
  await db.exec('RESET ROLE');
  return result;
};
const piece = async (id, options = {}) => {
  await db.query(`INSERT INTO public.production_pieces(id,pcp_import_batch_id,lot_id,is_replacement,sector_id,visible)
    VALUES($1,$2,$3,$4,$5,$6)`, [uuid(id), options.batch === undefined ? batchA : options.batch,
    options.lot === undefined ? lotA : options.lot, options.replacement === undefined ? false : options.replacement,
    options.sector ?? A, options.visible ?? true]);
};
let nextOrder = 20000;
const order = async (original, replacement, status = 'completed', options = {}) => {
  const id = uuid(options.id ?? nextOrder++);
  await db.query(`INSERT INTO public.replacement_orders(id,original_piece_id,replacement_piece_id,status,
    created_at,updated_at,sector_id,visible) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
  [id, original === null ? null : uuid(original), replacement === null ? null : uuid(replacement), status,
    Object.hasOwn(options, 'created') ? options.created : '2026-01-01T00:00:00Z',
    options.updated ?? null, options.sector ?? A, options.visible ?? true]);
  return id;
};
const expectedRow = (rootId, leafId = rootId, pendingId = null, status = null, pending = false, depth = 0) => ({
  root_piece_id: uuid(rootId), leaf_piece_id: uuid(leafId), effective_piece_id: pendingId ? null : uuid(leafId),
  open_replacement_id: pendingId, open_replacement_status: status, replacement_pending: pending, replacement_depth: depth,
});

try {
  same(crypto.createHash('sha256').update(migration).digest('hex'), contract.migrations_sha256, 'frozen migration SHA');
  same(crypto.createHash('sha256').update(rollback).digest('hex'), contract.rollbacks_sha256, 'frozen rollback SHA');
  await db.exec(await fixture('schema.sql'));
  await db.exec(baseline);
  await db.exec(baseline.replace('public.production_piece_accounting_for_scope(', 'public.fixture_accounting_baseline('));
  for (const fn of ['production_piece_accounting_for_scope', 'fixture_accounting_baseline']) {
    await db.exec(`REVOKE ALL ON FUNCTION public.${fn}(uuid,uuid) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.${fn}(uuid,uuid) TO service_role;
      GRANT EXECUTE ON FUNCTION public.${fn}(uuid,uuid) TO authenticated;`);
  }
  await db.query('INSERT INTO accounting_test_profiles VALUES($1,true),($2,false)', [actor, revoked]);
  // Ordinary, NULL is_replacement, foreign batch/lot/sector and hidden roots.
  await piece(1); await piece(2, { replacement: null }); await piece(3, { batch: batchB, lot: lotB });
  await piece(4, { batch: batchA, lot: lotB }); await piece(5, { replacement: true });
  await piece(6, { batch: null, lot: null }); await piece(7, { sector: B }); await piece(8, { visible: false });
  await order(null, 100, 'completed');
  // Cancelled and NULL statuses cannot advance the chain.
  await piece(10); await order(10, 110, 'cancelled'); await piece(11); await order(11, 111, null);
  const pendingStatuses = ['requested', 'under_review', 'approved', 'released', 'in_production'];
  const pendingIds = new Map();
  for (const [i, status] of pendingStatuses.entries()) { await piece(20 + i); pendingIds.set(20 + i, await order(20 + i, null, status)); }
  await piece(25); await order(25, null, 'completed'); await piece(26); await order(26, null, 'cancelled');
  await piece(27); await order(27, null, null);
  // Latest pending uses created_at (ignores updated_at), then UUID.
  await piece(30); await order(30, null, 'requested', { updated: '2030-01-01T00:00:00Z' });
  await order(30, null, 'approved', { created: '2026-01-02T00:00:00Z', id: 30000 });
  const pendingTie = await order(30, null, 'released', { created: '2026-01-02T00:00:00Z', id: 30001 });
  // Completed two-link chain followed by pending; in-production incoming status.
  await piece(40); await order(40, 140, 'completed'); await order(140, 240, 'completed');
  const chainPending = await order(240, null, 'under_review');
  await piece(41); await order(41, 141, 'in_production');
  // Latest chain uses COALESCE(updated_at,created_at), then UUID.
  await piece(42); await order(42, 142, 'completed', { created: '2026-01-02T00:00:00Z', id: 30100 });
  await order(42, 242, 'completed', { updated: '2026-01-03T00:00:00Z', id: 30101 });
  await order(42, 342, 'approved', { updated: '2026-01-03T00:00:00Z', id: 30102 });
  // NULL timestamps retain PostgreSQL DESC/NULLS FIRST behavior.
  await piece(43); await order(43, 143, 'completed'); await order(43, 243, 'released', { created: null });
  // Self-cycle, two-cycle and hard depth cap retain visited-array rules.
  await piece(50); await order(50, 50, 'completed'); await piece(51); await order(51, 151, 'completed'); await order(151, 51, 'completed');
  await piece(52); for (let i = 0; i < 19; i++) await order(i === 0 ? 52 : 1000 + i - 1, 1000 + i, 'completed');
  // An order invisible to the actor is not exceptional in that actor's view.
  await piece(60); await order(60, 160, 'in_production', { sector: B });
  await piece(61); await order(61, 161, 'approved', { visible: false });
  // Missing replacement-piece rows are intentionally allowed by this query.
  await piece(62); await order(62, 99999, 'completed');

  const facts = await scalar(factSql), relationMetadata = await scalar(relationSql), metadata = await scalar(metadataSql);
  same(await scalar(`SELECT md5(prosrc) FROM pg_proc WHERE oid='${signature}'::regprocedure`), contract.before_body_md5, 'actual production body is the fixture baseline');
  await transaction(migration);
  same(await scalar(metadataSql), metadata, 'all pg_proc metadata except body preserved');
  same(await scalar(relationSql), relationMetadata, 'all relation/view/policy/RLS/ACL metadata unchanged');
  same(await scalar(factSql), facts, 'migration does not touch pieces or replacement facts');
  same(await scalar(`SELECT md5(prosrc) FROM pg_proc WHERE oid='${signature}'::regprocedure`), contract.after_body_md5, 'exact installed body hash');

  const originalSql = baseline.match(/\$bound_scope\$([\s\S]*?)\$bound_scope\$/)[1];
  const installedBody = await scalar(`SELECT prosrc FROM pg_proc WHERE oid='${signature}'::regprocedure`);
  same(installedBody.match(/\$bound_scope\$([\s\S]*?)\$bound_scope\$/)[1], originalSql, 'global NULL,NULL path retains original SQL byte for byte');
  ok(installedBody.includes('IF p_batch_id IS NOT NULL OR p_lot_id IS NOT NULL THEN'), 'only scoped requests receive the point-plan barrier');
  const beforePoint = installedBody.match(/\$point_before\$([\s\S]*?)\$point_before\$/)[1];
  const afterPoint = installedBody.match(/\$point_after\$([\s\S]*?)\$point_after\$/)[1];
  same(originalSql.split(beforePoint).length, 2, 'exactly one query anchor');
  same(afterPoint, `${beforePoint}    OFFSET 0\n`, 'bounded query changes only the EXISTS planning barrier');
  const filterCases = [[null, null], [batchA, null], [null, lotA], [batchA, lotA], [batchB, lotB],
    [batchA, lotB], [batchB, lotA], [uuid(999), null], [null, uuid(999)]];
  const actorCases = [{}, { sector: B }, { sector: null }, { uid: revoked }, { uid: uuid(999) },
    { role: 'service_role' }, { role: 'postgres' }, { role: 'anon' }, { role: 'outsider' },
    { sector: 'malformed', uid: actor }, { sector: A, uid: 'malformed' }];
  for (const [ci, ctx] of actorCases.entries()) for (const [fi, [batch, lot]] of filterCases.entries()) {
    await compare(`all seven fields / actor ${ci} / filters ${fi}`, batch, lot, ctx);
  }
  const result = await compare('explicit ordinary and exceptional accounting', batchA, lotA, {});
  const byRoot = new Map(result.rows.map(row => [row.root_piece_id, row]));
  for (const id of [1, 2, 10, 11, 25, 26, 27, 50, 60, 61]) same(byRoot.get(uuid(id)), expectedRow(id), `root ${id} identity outcome`);
  for (const [id, pendingId] of pendingIds) same(byRoot.get(uuid(id)), expectedRow(id, id, pendingId, pendingStatuses[id - 20], true), `pending ${id} exact status`);
  same(byRoot.get(uuid(30)), expectedRow(30, 30, pendingTie, 'released', true), 'pending created/tie order');
  same(byRoot.get(uuid(40)), expectedRow(40, 240, chainPending, 'under_review', true, 2), 'two-link pending leaf');
  same(byRoot.get(uuid(41)), expectedRow(41, 141, null, 'in_production', true, 1), 'incoming status retained');
  same(byRoot.get(uuid(42)), expectedRow(42, 342, null, 'approved', true, 1), 'latest chain updated/tie order');
  same(byRoot.get(uuid(43)), expectedRow(43, 243, null, 'released', true, 1), 'NULL timestamp ordering retained');
  same(byRoot.get(uuid(51)), expectedRow(51, 151, null, 'completed', false, 1), 'two-cycle stops before visited root');
  same(byRoot.get(uuid(52)), expectedRow(52, 1015, null, 'completed', false, 16), 'chain depth capped at sixteen');
  same(byRoot.get(uuid(62)), expectedRow(62, 99999, null, 'completed', false, 1), 'missing leaf row is not silently removed');
  ok(!byRoot.has(uuid(5)) && !byRoot.has(uuid(7)) && !byRoot.has(uuid(8)), 'replacement, foreign-sector and hidden roots excluded');
  same((await compare('incompatible lot/batch intersection', batchB, lotA, {})).rows, [], 'filters intersect; they do not union');

  await db.query('UPDATE accounting_test_profiles SET active=false WHERE id=$1', [actor]);
  same((await compare('profile revocation visible on same connection', batchA, lotA, {})).rows, [], 'no authorization state is cached');
  await db.query('UPDATE accounting_test_profiles SET active=true WHERE id=$1', [actor]);
  ok((await compare('profile restoration visible on same connection', batchA, lotA, {})).rows.length > 0, 'restored profile gets original access');
  // Each expected access error uses its own transaction: a failed statement
  // aborts that transaction, so compare the two functions independently.
  for (const table of ['sector_workspace.replacement_orders', 'public.replacement_orders']) {
    const errors = [];
    for (const fn of ['fixture_accounting_baseline', 'production_piece_accounting_for_scope']) {
      await db.exec(`BEGIN; REVOKE SELECT ON ${table} FROM authenticated`);
      await context({});
      errors.push(await invoke(fn, batchA, lotA));
      await db.exec('ROLLBACK; RESET ROLE');
    }
    same(errors[0], { error: '42501' }, `${table}: invoker access denied`);
    same(errors[1], errors[0], `${table}: access error preserved`);
    same(await scalar(relationSql), relationMetadata, `${table}: test leaves exact ACL order unchanged`);
  }
  await db.exec('ALTER TABLE production_pieces FORCE ROW LEVEL SECURITY; ALTER TABLE replacement_orders FORCE ROW LEVEL SECURITY');
  await compare('force RLS', batchA, lotA, {});
  await db.exec('ALTER TABLE production_pieces NO FORCE ROW LEVEL SECURITY; ALTER TABLE replacement_orders NO FORCE ROW LEVEL SECURITY');
  await transaction(migration);
  same(await scalar(metadataSql), metadata, 'idempotent apply preserves metadata');

  // Every failed deployment is rolled back; each check starts from a valid state.
  const rejects = async (mutation, script, code, label) => {
    await db.exec('BEGIN');
    try {
      if (mutation) await db.exec(mutation);
      await assert.rejects(db.exec(innerScript(script)), error => error.code === code, label);
      checks++;
    } finally { await db.exec('ROLLBACK'); }
    same(await scalar(`SELECT md5(prosrc) FROM pg_proc WHERE oid='${signature}'::regprocedure`), contract.after_body_md5, `${label}: original installed body remains`);
    same(await scalar(metadataSql), metadata, `${label}: no metadata side effects`);
  };
  for (const [name, mutation] of [
    ['ACL drift', `GRANT EXECUTE ON FUNCTION ${signature} TO anon`],
    ['configuration drift', `ALTER FUNCTION ${signature} SET statement_timeout='9s'`],
    ['owner drift', `ALTER FUNCTION ${signature} OWNER TO service_role`],
    ['security-definer drift', `ALTER FUNCTION ${signature} SECURITY DEFINER`],
    ['volatility drift', `ALTER FUNCTION ${signature} VOLATILE`],
    ['parallel drift', `ALTER FUNCTION ${signature} PARALLEL SAFE`],
    ['strict drift', `ALTER FUNCTION ${signature} STRICT`],
  ]) {
    await rejects(mutation, migration, 'P0001', `${name} rejects apply`);
    await rejects(mutation, rollback, 'P0001', `${name} rejects rollback`);
  }
  const changed = installedBody.replace('v_scope_sql text :=', 'v_scope_sql text := /* drift */');
  const changedDdl = baseline.replace(baseline.match(/AS \$function\$([\s\S]*)\$function\$/)[1], changed);
  await rejects(changedDdl, migration, 'P0001', 'body drift rejects apply');
  await rejects(changedDdl, rollback, 'P0001', 'body drift rejects rollback');
  await rejects(`DROP FUNCTION ${signature}`, migration, 'P0001', 'missing function rejects apply');
  await rejects(`DROP FUNCTION ${signature}`, rollback, 'P0001', 'missing function rejects rollback');
  await rejects(innerScript(rollback), migration.replace('v_scope_sql text :=', 'v_scope_sql text := /* tampered */'), 'P0001', 'tampered target literal cannot install from baseline');
  await transaction(rollback);
  same(await scalar(`SELECT md5(prosrc) FROM pg_proc WHERE oid='${signature}'::regprocedure`), contract.before_body_md5, 'rollback restores exact original body');
  same(await scalar(metadataSql), metadata, 'rollback preserves exact function metadata');
  same(await scalar(relationSql), relationMetadata, 'final relation ACLs, policies and RLS unchanged');
  same(await scalar(factSql), facts, 'all final domain facts unchanged');
  await transaction(rollback);
  await compare('idempotent rollback business outcome', batchA, lotA, {});
  await transaction(migration);
  await compare('reapply after rollback', batchA, lotA, {});
  console.log(`PASS ${checks} PCP accounting point-scope checks; exact seven-field parity, invoker/RLS, global SQL, guards, idempotency and rollback.`);
} finally { await db.close(); }
