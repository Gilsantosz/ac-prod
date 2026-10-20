import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const root = new URL('../../', import.meta.url);
const read = path => fs.readFile(new URL(path, root), 'utf8');
const fixture = name => read(`tests/pcp-progress-point/fixtures/${name}`);
const contract = JSON.parse(await fixture('contract.json'));
const migration = await read(`supabase/migrations/${contract.migration}`);
const rollback = await read(`supabase/rollbacks/${contract.migration}`);
const source = await fixture('refresh-before.sql');
const signature = 'public.refresh_pcp_batch_progress(uuid)';
const db = new PGlite();
let checks = 0;
const same = (a, b, label) => { assert.deepEqual(a, b, label); checks++; };
const ok = (a, label) => { assert.ok(a, label); checks++; };
const value = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = id(1), B = id(2), ACTOR = id(900), REVOKED = id(901), BATCH = id(10), OTHER = id(11), LOT = id(20), LOT2 = id(21);
const innerScript = sql => sql.replace(/\nBEGIN;\n/, '\n').replace(/\nCOMMIT;\n$/, '\n');
const metaSql = `SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE oid='${signature}'::regprocedure`;
const bodyHash = () => value(`SELECT md5(prosrc) FROM pg_proc WHERE oid='${signature}'::regprocedure`);
const relationsSql = `SELECT jsonb_agg(jsonb_build_object('name',c.oid::regclass::text,'owner',c.relowner,
  'acl',c.relacl,'options',c.reloptions,'rls',c.relrowsecurity,'force',c.relforcerowsecurity,
  'policies',(SELECT jsonb_agg(to_jsonb(p) ORDER BY polname) FROM pg_policy p WHERE p.polrelid=c.oid)) ORDER BY c.oid)
  FROM pg_class c WHERE c.relnamespace IN ('public'::regnamespace,'sector_workspace'::regnamespace) AND c.relkind IN('r','v')`;
const factsSql = `SELECT jsonb_build_object('pieces',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM production_pieces p),
  'orders',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM replacement_orders p),
  'manual',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM manual_production_records p),
  'lots',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM production_lots p),
  'policies',(SELECT jsonb_agg(to_jsonb(p) ORDER BY stage_code) FROM production_stage_policies p))`;
const actor = async (options = {}) => {
  await db.exec('RESET ROLE');
  await db.query(`SELECT set_config('test.actor_id',$1,false),set_config('test.sector_id',$2,false),
    set_config('test.claim_role',$3,false)`, [options.uid === undefined ? ACTOR : options.uid ?? '',
    options.sector === undefined ? A : options.sector ?? '', options.claimRole ?? 'authenticated']);
  if (options.role !== 'postgres') await db.exec(`SET ROLE ${options.role ?? 'authenticated'}`);
};
const call = async (fn, batch) => {
  try { return { json: await value(`SELECT public.${fn}($1)`, [batch]) }; }
  catch (error) { return { error: error.code }; }
};
const compare = async (label, batch = BATCH, ctx = {}) => {
  const outcomes = [];
  for (const fn of ['test_refresh_before', 'test_refresh_after']) {
    await db.exec('RESET ROLE; BEGIN');
    await actor(ctx);
    const result = await call(fn, batch);
    if (!result.error) {
      await db.exec('RESET ROLE');
      result.batch = (await db.query('SELECT * FROM promob_import_batches ORDER BY id')).rows;
      result.facts = await value(factsSql);
    }
    outcomes.push(result);
    await db.exec('ROLLBACK; RESET ROLE');
  }
  same(outcomes[1], outcomes[0], label);
  return outcomes[1];
};
const piece = async (n, options = {}) => {
  await db.query(`INSERT INTO production_pieces(id,lot_id,pcp_import_batch_id,is_replacement,
    route_steps,completed_steps,status,requires_cut,requires_edge,requires_cnc,requires_joinery,
    manual_joinery,requires_separation,requires_packaging,sector_id,visible)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
  [id(n), options.lot === undefined ? LOT : options.lot, options.batch === undefined ? BATCH : options.batch,
    options.replacement === undefined ? false : options.replacement,
    options.route === undefined ? ['cut', 'edge', 'packaging'] : options.route,
    options.done === undefined ? [] : options.done, options.status === undefined ? 'planned' : options.status,
    options.cut ?? false, options.edge ?? false, options.cnc ?? false, options.joinery ?? false,
    options.manual ?? false, options.separation ?? false, options.packaging ?? false, options.sector ?? A, options.visible ?? true]);
};
let nextOrder = 300;
const order = async (original, replacement, status = 'completed', options = {}) => db.query(`
  INSERT INTO replacement_orders(id,original_piece_id,replacement_piece_id,status,created_at,updated_at,sector_id,visible)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [id(nextOrder++), original === null ? null : id(original),
  replacement === null ? null : id(replacement), status, options.created ?? '2026-01-01', options.updated ?? null,
  options.sector ?? A, options.visible ?? true]);
const reset = async () => {
  await db.exec(`RESET ROLE; DELETE FROM production_pieces; DELETE FROM replacement_orders;
    DELETE FROM manual_production_records; DELETE FROM promob_import_batches; DELETE FROM production_lots`);
  await db.query(`INSERT INTO promob_import_batches(id,sector_id,note,total_parts,completed_parts,pending_parts,
    total_operations,completed_operations,progress_percent) VALUES($1,$2,'sentinel',99,88,11,77,66,55),($3,$4,'other',12,3,9,20,5,25)`,
  [BATCH, A, OTHER, B]);
  await db.query(`INSERT INTO production_lots(id,created_at,sector_id) VALUES($1,'2026-01-01',$3),($2,'2026-01-02',$3),($4,'2026-01-01',$5)`, [LOT, LOT2, A, id(22), B]);
  await piece(100, { done: ['cut', 'edge', 'packaging'], status: 'completed' });
  await piece(101);
};

try {
  same(crypto.createHash('sha256').update(migration).digest('hex'), contract.migrations_sha256, 'shipped migration SHA');
  same(crypto.createHash('sha256').update(rollback).digest('hex'), contract.rollbacks_sha256, 'shipped rollback SHA');
  await db.exec(await fixture('schema.sql'));
  await db.query('INSERT INTO test_profiles VALUES($1,true),($2,false)', [ACTOR, REVOKED]);
  const routeHelpers = await read('supabase/migrations/20260728145000_optimize_route_stage_progress.sql');
  await db.exec(routeHelpers.slice(0, routeHelpers.indexOf('create or replace function public.get_lot_route_stage_progress')));
  await db.exec(await read('supabase/migrations/057_fix_piece_route_helper_search_path.sql'));
  await db.exec(await read('tests/external-reconciliation/fixtures/normalize_route_step_code.sql'));
  await db.exec(await read('tests/pcp-accounting/fixtures/accounting-before.sql'));
  await db.exec(`REVOKE ALL ON FUNCTION public.production_piece_accounting_for_scope(uuid,uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.production_piece_accounting_for_scope(uuid,uuid) TO service_role;
    GRANT EXECUTE ON FUNCTION public.production_piece_accounting_for_scope(uuid,uuid) TO authenticated`);
  await db.exec(await read('supabase/migrations/20261020223335_pcp_accounting_point_replacement_scope.sql'));
  same(await value("SELECT md5(prosrc) FROM pg_proc WHERE oid='public.production_piece_accounting_for_scope(uuid,uuid)'::regprocedure"),
    '121f2a7a61c61132af22dd880a825ae2', 'both versions use the currently installed accounting body');
  await db.exec(await fixture('route-progress.sql'));
  await db.exec(source);
  await db.exec(source.replace('public.refresh_pcp_batch_progress(', 'public.fixture_refresh_before('));
  for (const fn of ['refresh_pcp_batch_progress', 'fixture_refresh_before']) {
    await db.exec(`REVOKE ALL ON FUNCTION public.${fn}(uuid) FROM PUBLIC,anon,authenticated;
      GRANT EXECUTE ON FUNCTION public.${fn}(uuid) TO service_role`);
  }
  await db.exec(`CREATE FUNCTION public.test_refresh_before(uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER
      AS $$SELECT public.fixture_refresh_before($1)$$;
    CREATE FUNCTION public.test_refresh_after(uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER
      AS $$SELECT public.refresh_pcp_batch_progress($1)$$;
    REVOKE ALL ON FUNCTION public.test_refresh_before(uuid),public.test_refresh_after(uuid) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.test_refresh_before(uuid),public.test_refresh_after(uuid) TO authenticated,service_role`);
  await reset();
  const metadata = await value(metaSql), relations = await value(relationsSql), facts = await value(factsSql);
  const batches = (await db.query('SELECT * FROM promob_import_batches ORDER BY id')).rows;
  const getrouteMetadata = await value("SELECT to_jsonb(p) FROM pg_proc p WHERE oid='public.get_lot_route_stage_progress(uuid)'::regprocedure");
  same(await bodyHash(), contract.before_body_md5, 'exact f737 production baseline');
  await db.exec(migration);
  same(await bodyHash(), contract.after_body_md5, 'exact minimal patched source');
  same(await value(metaSql), metadata, 'all function metadata preserved');
  same(await value(relationsSql), relations, 'relation/view/policy/ACL/RLS untouched');
  same(await value(factsSql), facts, 'migration does not alter domain facts');
  same((await db.query('SELECT * FROM promob_import_batches ORDER BY id')).rows, batches, 'migration does not refresh any batch');
  same(await value("SELECT to_jsonb(p) FROM pg_proc p WHERE oid='public.get_lot_route_stage_progress(uuid)'::regprocedure"), getrouteMetadata,
    'getroute source and metadata unchanged');

  let result = await compare('ordinary partial batch: full JSON and every batch field');
  same(result.json.total_parts, 2, 'counts logical roots'); same(result.json.completed_parts, 1, 'credits completed root');
  same(result.json.pending_parts, 1, 'keeps incomplete root pending');
  same(result.batch.find(b => b.id === OTHER), batches.find(b => b.id === OTHER), 'foreign batch remains untouched');
  same(result.batch.find(b => b.id === BATCH).note, 'sentinel', 'non-progress batch fields remain untouched');
  same(result.facts, facts, 'refresh does not alter pieces, orders, lots, manual records or stage policies');
  same((await compare('NULL argument returns NULL without updates', null)).json, null, 'NULL fast path preserved');
  await compare('missing batch'); await compare('unknown batch', id(999));
  for (const status of ['requested', 'under_review', 'approved', 'released', 'in_production']) {
    await reset(); await order(101, null, status);
    result = await compare(`pending ${status}`);
    same(result.json.completed_parts, 1, `${status} cannot credit a pending replacement`);
  }
  await reset(); await piece(102, { replacement: true, done: ['cut', 'edge', 'packaging'], status: 'completed' });
  await order(101, 102, 'completed'); result = await compare('completed replacement leaf');
  same(result.json.total_parts, 2, 'replacement not counted as another root');
  same(result.json.completed_parts, 2, 'completed replacement credits original once');
  await db.query("UPDATE replacement_orders SET status='in_production'");
  same((await compare('in-production leaf with completed steps')).json.completed_parts, 1, 'open incoming status still pending');
  await db.query("UPDATE replacement_orders SET status='cancelled'");
  same((await compare('cancelled replacement ignores completed leaf')).json.completed_parts, 1, 'cancelled order does not replace root');
  await db.query('UPDATE replacement_orders SET status=NULL'); await compare('NULL replacement status');
  await reset(); await order(101, 9999, 'completed'); await compare('missing effective leaf');
  await piece(9999, { replacement: true, visible: false, done: ['cut', 'edge', 'packaging'] });
  same((await compare('invisible effective leaf')).json.completed_parts, 1, 'hidden completed steps cannot be credited');
  await db.query('UPDATE production_pieces SET visible=true,sector_id=$1 WHERE id=$2', [B, id(9999)]);
  await compare('foreign-sector effective leaf');
  await reset(); await order(101, 102, 'completed'); await piece(102, { replacement: true });
  await order(102, 103, 'completed'); await piece(103, { replacement: true, done: ['cut', 'edge', 'packaging'] });
  same((await compare('multi-link completed leaf')).json.completed_parts, 2, 'terminal completion is used');
  await order(103, 101, 'completed'); await compare('cycle terminates without duplicate roots');
  await reset(); await order(101, 101, 'completed'); await compare('self cycle');
  await reset();
  for (let n = 0; n < 18; n++) { await piece(1000 + n, { replacement: true }); await order(n === 0 ? 101 : 999 + n, 1000 + n, 'completed'); }
  await compare('depth sixteen cap');
  await reset(); await order(101, 102, 'completed', { updated: '2026-01-03' });
  await order(101, 103, 'approved', { updated: '2026-01-03' });
  await piece(102, { replacement: true, done: ['cut', 'edge', 'packaging'] }); await piece(103, { replacement: true });
  await compare('latest replacement timestamp/UUID tie');

  for (const options of [
    { route: null, done: null }, { route: [], done: [], cut: true, separation: true, packaging: true },
    { route: ['Corte', 'edge', 'edge', null, 'packaging'], done: ['cut', 'edge', null, 'packaging'] },
    { route: ['cut', 'canal'], done: ['cut'] }, { route: ['cut', 'shipping'], done: ['cut'] },
    { route: ['sorrento'], done: ['sorrento'] }, { route: [], done: [] },
    { route: ['cut'], done: ['cut'], cnc: true }, { route: null, done: null, manual: true },
    { status: null, replacement: null }, { status: 'cancelled' }, { status: 'canceled' },
    { visible: false }, { sector: B }, { lot: null }, { batch: null },
  ]) {
    await reset(); await db.query('DELETE FROM production_pieces WHERE id=$1', [id(101)]); await piece(101, options);
    await compare(`route/status/visibility ${JSON.stringify(options)}`);
  }
  await reset();
  await db.exec("UPDATE production_stage_policies SET traceable_collection_required=false WHERE stage_code='packaging'");
  await db.query("UPDATE production_pieces SET completed_steps=ARRAY['cut','edge'] WHERE id=$1", [id(101)]);
  same((await compare('non-traceable packaging policy')).json.completed_parts, 2, 'policy exception still respected');
  await db.exec("UPDATE production_stage_policies SET traceable_collection_required=true WHERE stage_code='packaging'");
  await reset(); await piece(104, { lot: LOT2 });
  for (const [n, code] of ['cut', 'edge', 'packaging'].entries()) {
    await db.query(`INSERT INTO manual_production_records VALUES($1,$2,$3,1,'aggregate_untraceable','approved',$4,true)`, [id(500 + n), BATCH, code, A]);
  }
  result = await compare('manual aggregate credits older lot first');
  same(result.json.completed_parts, 2, 'manual completed child order credited in partial batch');
  same(result.json.total_parts, 3, 'manual aggregate does not erase next lot');
  await db.exec("UPDATE manual_production_records SET status='rejected'"); await compare('rejected manual ignored');
  await db.exec('UPDATE manual_production_records SET status=NULL'); await compare('NULL manual status defaults approved');
  await db.exec("UPDATE manual_production_records SET traceability_type='other'"); await compare('non-aggregate manual ignored');
  await reset();
  for (const ctx of [{ sector: B }, { sector: null }, { uid: REVOKED }, { uid: null },
    { sector: 'malformed' }, { uid: 'malformed' }, { role: 'service_role', claimRole: 'service_role' },
    { role: 'postgres' }, { role: 'anon' }]) await compare(`actor context ${JSON.stringify(ctx)}`, BATCH, ctx);
  await db.query('UPDATE test_profiles SET active=false WHERE id=$1', [ACTOR]);
  same((await compare('revoked active profile on same connection')).error, '42501', 'revocation has immediate effect');
  await db.query('UPDATE test_profiles SET active=true WHERE id=$1', [ACTOR]);
  await compare('restored profile on same connection');
  await actor();
  same((await call('refresh_pcp_batch_progress', BATCH)).error, '42501', 'original service-only refresh ACL remains restrictive');
  await db.exec('RESET ROLE');
  await db.exec(migration); same(await value(metaSql), metadata, 'idempotent apply');

  const rejection = async (mutation, script, label) => {
    await db.exec('RESET ROLE; BEGIN');
    try {
      if (mutation) await db.exec(mutation);
      await assert.rejects(db.exec(innerScript(script)), error => error.code === 'P0001', label); checks++;
    } finally { await db.exec('ROLLBACK; RESET ROLE'); }
    same(await bodyHash(), contract.after_body_md5, `${label}: no partial body change`);
    same(await value(metaSql), metadata, `${label}: no metadata side effect`);
  };
  for (const [label, mutation] of [
    ['ACL', `GRANT EXECUTE ON FUNCTION ${signature} TO authenticated`],
    ['owner', `ALTER FUNCTION ${signature} OWNER TO service_role`],
    ['config', `ALTER FUNCTION ${signature} SET statement_timeout='5s'`],
    ['definer', `ALTER FUNCTION ${signature} SECURITY INVOKER`],
    ['volatility', `ALTER FUNCTION ${signature} STABLE`],
    ['parallel', `ALTER FUNCTION ${signature} PARALLEL SAFE`],
    ['strict', `ALTER FUNCTION ${signature} STRICT`],
  ]) {
    await rejection(mutation, migration, `${label} drift refuses apply`);
    await rejection(mutation, rollback, `${label} drift refuses rollback`);
  }
  const currentBody = await value(`SELECT prosrc FROM pg_proc WHERE oid='${signature}'::regprocedure`);
  const changedSource = source.replace(source.match(/AS \$function\$([\s\S]*)\$function\$/)[1], currentBody.replace('v_progress jsonb;', 'v_progress jsonb; -- drift'));
  await rejection(changedSource, migration, 'body drift refuses apply');
  await rejection(changedSource, rollback, 'body drift refuses rollback');
  await rejection(`DROP FUNCTION ${signature} CASCADE`, migration, 'missing function refuses apply');
  await rejection(`DROP FUNCTION ${signature} CASCADE`, rollback, 'missing function refuses rollback');
  await rejection(innerScript(rollback), migration.replace('OFFSET 0', 'OFFSET 1'), 'changed join target refuses installation');
  await db.exec(rollback); same(await bodyHash(), contract.before_body_md5, 'exact f737 rollback');
  same(await value(metaSql), metadata, 'exact metadata rollback');
  await compare('functional rollback output and batch writes');
  await db.exec(rollback); same(await bodyHash(), contract.before_body_md5, 'idempotent rollback');
  await db.exec(migration); await compare('reapply after rollback');
  same(await value(relationsSql), relations, 'final relation/view/policy/RLS metadata unchanged');
  console.log(`PASS ${checks} PCP progress point checks: full JSON, batch updates, accounting, scopes, guards, reapply and rollback.`);
} finally { await db.close(); }
