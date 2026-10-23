import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { testSharing } from './sharing.mjs';
import { createSectorRuntime } from '../../src/lib/sectorWorkspaceRuntime.mjs';

const read = name => fs.readFile(new URL(name, import.meta.url), 'utf8');
const contract = JSON.parse(await read('./fixtures/contract.json'));
const migration = await read(`../../supabase/migrations/${contract.migration}`);
const rollback = await read(`../../supabase/rollbacks/${contract.migration}`);
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = id(1), other = id(2), admin = id(3), A = id(900), B = id(901);
let checks = 0;
const eq = (actual, expected, why) => { assert.deepEqual(actual, expected, why); checks++; };
const ok = (actual, why) => { assert.ok(actual, why); checks++; };
const scalar = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0];
const inner = sql => sql.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '');
const context = async (who = actor, sector = A, role = 'authenticated', claimRole = role) => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)",
    [who ?? '', claimRole ?? '', JSON.stringify(sector ? { 'x-client-info': `acprod-workspace/1/${sector}` } : {})]);
  if (role) await db.exec(`SET ROLE ${role}`);
};
const call = async (action, ids = [], limit = 50, offset = 0, recipients = []) => (await db.query('SELECT public.saved_piece_labels_v1($1,$2::uuid[],$3,$4,$5::uuid[]) r', [action, ids, limit, offset, recipients])).rows[0].r;
const denied = async (fn, code, why) => {
  await db.exec('SAVEPOINT rejection'); let error;
  try { await fn(); } catch (e) { error = e; }
  await db.exec('ROLLBACK TO SAVEPOINT rejection; RELEASE SAVEPOINT rejection');
  eq(error?.code, code, why);
  return error;
};
const queueCount = () => scalar('SELECT count(*)::integer FROM private.saved_piece_labels_v1');
const parentFacts = () => scalar(`SELECT jsonb_build_object('pieces',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.production_pieces p),
 'lots',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.production_lots p),
 'orders',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.production_orders p),
 'batches',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.promob_import_batches p))`);
const addPiece = async (n, { sector = A, cell = 'A', replacement = false, status = 'completed', active = false, ownParents = true } = {}) => {
  await db.query(`INSERT INTO public.production_pieces(id,piece_uid,traceability_code,piece_name,lot_id,production_order_id,pcp_import_batch_id,status,is_active,is_replacement,fixture_sector,fixture_cell)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [id(n), `UID-${n}`, `00000${n}`, `Porta ${n}`,
    ownParents ? id(100) : null, ownParents ? id(200) : null, ownParents ? id(300) : null, status, active, replacement, sector, cell]);
};
try {
  eq(crypto.createHash('sha256').update(migration).digest('hex'), contract.migration_sha256, 'frozen shipped migration');
  eq(crypto.createHash('sha256').update(rollback).digest('hex'), contract.rollback_sha256, 'frozen shipped rollback');
  await db.exec(await read('../mobile-piece-search/fixtures/schema.sql'));
  await db.exec("ALTER TABLE public.profiles ADD COLUMN name text DEFAULT ''; DROP FUNCTION private.sector_can_read(uuid);" + await read('../sectors/sector-can-read-actor-point-candidate.sql'));
  for (const f of JSON.parse(await read('../mobile-piece-search/fixtures/auth-sources.json'))) await db.exec(f.definition);
  for (const table of ['production_pieces', 'production_lots', 'production_orders', 'promob_import_batches']) {
    await db.exec(`CREATE POLICY fixture_cell_read ON public.${table} FOR SELECT TO authenticated USING(private.fixture_cell_visible(fixture_cell));
    CREATE POLICY fixture_selected_scope ON public.${table} AS RESTRICTIVE FOR SELECT TO authenticated USING(fixture_sector=private.ws_requested_sector());`);
  }
  await db.query('INSERT INTO public.sectors VALUES($1,true),($2,true)', [A, B]);
  for (const [who, role] of [[actor, 'viewer'], [other, 'viewer'], [admin, 'admin']]) {
    await db.query("INSERT INTO public.profiles VALUES($1,$2,true,'{\"view_order_consultation\":true}',ARRAY['A'])", [who, role]);
    await db.query('INSERT INTO public.sector_profiles VALUES($1,$2),($1,$3)', [who, A, B]);
  }
  await db.query("INSERT INTO public.production_orders VALUES($1,'000123','ORDER123',NULL,NULL,'Cliente real da fixture',NULL,NULL,$2,'A')", [id(200), A]);
  await db.query("INSERT INTO public.production_lots VALUES($1,'FILHO1','15944',NULL,NULL,$2,NULL,$3,$4,'A')", [id(100), id(200), id(300), A]);
  await db.query("INSERT INTO public.promob_import_batches VALUES($1,'15944',true,'2026-10-23T12:00:00Z',$2,'A')", [id(300), A]);
  for (let n = 1000; n < 1057; n++) await addPiece(n);
  await addPiece(1060, { replacement: true }); await addPiece(1061, { sector: B }); await addPiece(1062, { cell: 'B' }); await addPiece(1063, { replacement: null });
  const before = await parentFacts();
  await db.exec(migration); await db.exec('RESET search_path');
  eq(await parentFacts(), before, 'installation does not change production facts');
  await db.exec(migration); await db.exec('RESET search_path');
  eq(await scalar("SELECT md5(prosrc) FROM pg_proc WHERE oid='public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])'::regprocedure"), contract.body_md5, 'exact installed RPC body');
  eq(await scalar("SELECT prosecdef FROM pg_proc WHERE oid='public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])'::regprocedure"), false, 'no SECURITY DEFINER bypass');
  eq(await scalar("SELECT has_function_privilege('anon','public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])','EXECUTE') OR has_function_privilege('service_role','public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])','EXECUTE')"), false, 'only authenticated callers execute API');
  eq(await scalar("SELECT array_agg(attname ORDER BY attnum) FROM pg_attribute WHERE attrelid='private.saved_piece_labels_v1'::regclass AND attnum>0 AND NOT attisdropped"), ['id', 'actor_id', 'sector_id', 'piece_id', 'format', 'created_at', 'saved_at', 'removed_at'], 'minimal reference-only storage, no PDF, image or printed state');
  await db.exec('BEGIN'); await context();
  await testSharing({db,id,A,B,actor,other,admin,context,call,eq,ok,denied});
  await context();
  let result = await call('save', [id(1000)]);
  eq(result.saved_count, 1, 'single piece saved'); eq(result.rows.length, 1, 'saved row returned');
  eq(result.format, { width_mm: 105, height_mm: 90 }, 'fixed shared label format');
  eq(result.rows[0].piece_id, id(1000), 'real piece ID retained'); eq(result.rows[0].customer_name, 'Cliente real da fixture', 'fresh authorized parent data resolved');
  eq(result.rows[0].general_lot_code, '15944', 'archived completed batch remains consultable');
  eq(result.rows[0].status, 'completed', 'completed inactive original can be saved without reopening');
  const first = result.rows[0];
  result = await call('save', [id(1000), id(1000)]);
  eq(result.saved_count, 1, 'duplicate inputs collapse'); eq(result.rows[0], first, 'active save is idempotent including ID and timestamps');
  eq((await call('list')).rows.map(p => p.piece_id), [id(1000)], 'list same actor/scope');
  await context(other);
  eq((await call('list')).rows, [], 'another account cannot see saved queue');
  eq((await call('remove', [id(1000)])).removed_count, 0, 'another account cannot remove own-reference of first actor');
  const otherSave = await call('save', [id(1000)]);
  ok(otherSave.rows[0].id !== first.id, 'actors have separate unique entries for same piece');
  await context(actor, B);
  eq((await call('list')).rows, [], 'another sector cannot see first queue');
  eq((await call('remove', [id(1000)])).removed_count, 0, 'another sector cannot remove first queue');
  await denied(() => call('save', [id(1000)]), '42501', 'piece from wrong selected sector denied');
  eq((await call('save', [id(1061)])).rows[0].piece_id, id(1061), 'same account may independently save authorized B piece');
  await context();
  for (const key of [id(1060), id(1061), id(1062), id(9999)]) {
    await denied(() => call('save', [id(1001), key]), '42501', 'replacement, foreign sector/cell and missing all fail atomically');
    eq((await call('list')).rows.map(p => p.piece_id), [id(1000)], 'rejected batch did not partially save valid original');
  }
  eq((await call('save', [id(1063)])).rows[0].piece_id, id(1063), 'historical NULL replacement flag follows original IS NOT TRUE contract');
  result = await call('remove', [id(1000)]); eq(result.removed_count, 1, 'own soft remove'); eq(result.rows, [], 'remove returns no stale piece data');
  eq((await call('remove', [id(1000)])).removed_count, 0, 'repeated remove idempotent');
  eq((await call('list')).rows.map(p => p.piece_id), [id(1063)], 'soft-removed entry omitted');
  result = await call('save', [id(1000)]);
  eq(result.rows[0].id, first.id, 'reactivation reuses original unique entry');
  eq(result.rows[0].created_at, first.created_at, 'reactivation preserves creation time');
  ok(Date.parse(result.rows[0].saved_at) >= Date.parse(first.saved_at), 'reactivation updates saving time');
  await db.exec('RESET ROLE');
  eq(await scalar('SELECT count(*)::int FROM private.saved_piece_labels_v1 WHERE piece_id=$1 AND actor_id=$2 AND sector_id=$3', [id(1000), actor, A]), 1, 'one row per actor/sector/piece');
  eq(await parentFacts(), before, 'save/remove/reactivation change no production or print facts');
  await db.exec('RESET ROLE; SAVEPOINT reclassified');
  await db.query('UPDATE public.production_pieces SET is_replacement=true WHERE id=$1', [id(1000)]);
  await context();
  ok(!(await call('list')).rows.some(p => p.piece_id === id(1000)), 'fresh replacement reclassification removes item from printable originals');
  await denied(() => call('save', [id(1000)]), '42501', 'an old original queue reference cannot bypass replacement reprint workflow');
  await db.exec('ROLLBACK TO SAVEPOINT reclassified; RELEASE SAVEPOINT reclassified');
  await context();
  for (const [action, ids, limit, offset] of [['print', [], 50, 0], ['save', [], 50, 0], ['save', [null], 50, 0], ['list', [id(1000)], 50, 0],
    ['list', [], 51, 0], ['list', [], 50, 10001], ['save', null, 50, 0], ['save', Array(201).fill(id(1000)), 50, 0], ['list', [], null, 0], ['list', [], 50, -1]]) {
    await denied(() => call(action, ids, limit, offset), '22023', 'invalid action/IDs/pagination rejected');
  }
  for (const column of ['piece_id', 'actor_id', 'sector_id', 'format', 'created_at']) {
    await denied(() => db.query(`UPDATE private.saved_piece_labels_v1 SET ${column}=${column}`), '42501', `authenticated cannot retarget/forge ${column}`);
  }
  await denied(() => db.exec('DELETE FROM private.saved_piece_labels_v1'), '42501', 'no hard-delete privilege');
  await denied(() => db.query("INSERT INTO private.saved_piece_labels_v1(actor_id,sector_id,piece_id,format) VALUES($1,$2,$3,'105x90')", [actor, A, id(1001)]), '42501', 'fixed format is server default, not a caller-controlled INSERT field');
  await denied(() => db.query('INSERT INTO private.saved_piece_labels_v1(actor_id,sector_id,piece_id) VALUES($1,$2,$3)', [other, A, id(1001)]), '42501', 'direct SQL cannot save for another actor');
  await denied(() => db.query('INSERT INTO private.saved_piece_labels_v1(actor_id,sector_id,piece_id) VALUES($1,$2,$3)', [actor, A, id(1060)]), '42501', 'direct SQL cannot bypass original-piece check');
  await db.exec('RESET ROLE');
  await db.query("UPDATE public.production_pieces SET fixture_cell='B' WHERE id=$1", [id(1000)]);
  await context(); eq((await call('list')).rows.map(p => p.piece_id), [id(1063)], 'piece access revoked after save is not disclosed');
  eq((await call('remove', [id(1000)])).removed_count, 1, 'own inaccessible reference can be discarded without metadata');
  await db.exec('RESET ROLE'); await db.query("UPDATE public.production_pieces SET fixture_cell='A' WHERE id=$1", [id(1000)]);
  await context(); await call('save', [id(1000)]);
  await db.exec('RESET ROLE'); await db.query("UPDATE public.production_orders SET fixture_cell='B' WHERE id=$1", [id(200)]);
  await context(); eq((await call('list')).rows[0].customer_name, null, 'inaccessible parent metadata not leaked');
  await db.exec('RESET ROLE'); await db.query("UPDATE public.production_orders SET fixture_cell='A' WHERE id=$1", [id(200)]);
  await db.query('UPDATE public.profiles SET active=false WHERE id=$1', [actor]);
  await context(); await denied(() => call('list'), '42501', 'active profile revoked on same connection');
  await db.exec('RESET ROLE'); await db.query("UPDATE public.profiles SET active=true,permissions='{\"view_order_consultation\":false}' WHERE id=$1", [actor]);
  await context(); await denied(() => call('list'), '42501', 'page permission revoked');
  await db.exec('RESET ROLE'); await db.query("UPDATE public.profiles SET permissions='{\"view_order_consultation\":true}' WHERE id=$1", [actor]);
  for (const args of [[actor, null], [null, A], [actor, A, 'service_role', 'authenticated'], [actor, A, null, 'authenticated']]) {
    await context(...args); await denied(() => call('list'), '42501', 'missing scope/UID or actual service/owner role denied');
  }
  await db.exec('RESET ROLE; SAVEPOINT grant_revoked');
  await db.query('DELETE FROM public.sector_profiles WHERE profile_id=$1 AND sector_id=$2', [actor, A]);
  await context(); await denied(() => call('list'), '42501', 'sector grant revocation is re-evaluated');
  await db.exec('ROLLBACK TO SAVEPOINT grant_revoked; RELEASE SAVEPOINT grant_revoked');
  await context(); await call('save', Array.from({ length: 57 }, (_, i) => id(1000 + i)), 50);
  const page1 = await call('list', [], 20, 0), page2 = await call('list', [], 20, 20), page3 = await call('list', [], 20, 40);
  eq(page1.rows.length, 20, 'page1 hard limit'); eq(page1.has_more, true, 'page1 more flag');
  eq(page2.rows.length, 20, 'page2 hard limit'); eq(page3.rows.length, 18, 'page3 actual remaining originals'); eq(page3.has_more, false, 'last-page flag');
  eq(new Set([...page1.rows, ...page2.rows, ...page3.rows].map(p => p.piece_id)).size, 58, 'pagination has no duplicates');
  await db.exec('RESET ROLE');
  // Automatic FK cleanup is exactly what reset/delete needs: no orphan and no
  // extra per-table cleanup mutation in the production reset RPC.
  await db.query('DELETE FROM public.production_pieces WHERE id=$1', [id(1000)]);
  eq(await scalar('SELECT count(*)::int FROM private.saved_piece_labels_v1 WHERE piece_id=$1', [id(1000)]), 0, 'piece deletion cascades across all saved actors');
  await db.query('DELETE FROM public.profiles WHERE id=$1', [other]);
  eq(await scalar('SELECT count(*)::int FROM private.saved_piece_labels_v1 WHERE actor_id=$1', [other]), 0, 'actor deletion cascades');
  await db.query('DELETE FROM public.sectors WHERE id=$1', [B]);
  eq(await scalar('SELECT count(*)::int FROM private.saved_piece_labels_v1 WHERE sector_id=$1', [B]), 0, 'sector deletion cascades');
  const persistRows = await queueCount(); ok(persistRows > 0, 'queue used for rollback retention regression');
  const usedRollback = await denied(() => db.exec(inner(rollback)), 'P0001', 'rollback never destroys a used queue');
  eq(usedRollback.message, 'SAVED_PIECE_LABELS_DATA_PRESENT_ROLL_FORWARD_REQUIRED', 'explicit roll-forward requirement');
  eq(await queueCount(), persistRows, 'failed rollback preserved all queue data');
  await db.exec('ROLLBACK');
  eq(await queueCount(), 0, 'synthetic business test transaction fully reverted');
  await context(); await db.exec('BEGIN READ ONLY');
  eq((await call('list')).rows, [], 'list action also works in a read-only transaction');
  await db.exec('ROLLBACK; RESET ROLE');
  await db.exec('BEGIN'); await db.exec('ALTER TABLE private.saved_piece_labels_v1 DISABLE ROW LEVEL SECURITY');
  const drift = await denied(() => db.exec(inner(migration)), 'P0001', 'reapply rejects relation policy/ACL drift');
  eq(drift.message, 'SAVED_PIECE_LABELS_RELATION_DRIFT', 'fail-closed relation source drift'); await db.exec('ROLLBACK');
  await db.exec('BEGIN; GRANT EXECUTE ON FUNCTION public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[]) TO service_role');
  const fnDrift = await denied(() => db.exec(inner(migration)), 'P0001', 'reapply rejects changed function ACL');
  eq(fnDrift.message, 'SAVED_PIECE_LABELS_FUNCTION_DRIFT', 'fail-closed function ACL drift'); await db.exec('ROLLBACK');
  await db.exec(rollback); await db.exec('RESET search_path');
  eq(await scalar("SELECT to_regclass('private.saved_piece_labels_v1')"), null, 'unused queue rollback removes only new table');
  eq(await parentFacts(), before, 'rollback does not mutate production facts');
  await db.exec(rollback); await db.exec('RESET search_path');
  await db.exec('BEGIN; ALTER DEFAULT PRIVILEGES IN SCHEMA private GRANT SELECT ON TABLES TO foreign_grantee');
  const defaultAcl = await denied(() => db.exec(inner(migration)), 'P0001', 'unexpected default table grantee rejected');
  eq(defaultAcl.message, 'SAVED_PIECE_LABELS_RELATION_DRIFT', 'default grant never accepted into contract');
  await db.exec('ROLLBACK');
  eq(await scalar("SELECT to_regclass('private.saved_piece_labels_v1')"), null, 'failed installation leaves no table/grant leak');
  await db.exec('BEGIN; ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO foreign_grantee');
  const defaultFunctionAcl = await denied(() => db.exec(inner(migration)), 'P0001', 'unexpected default function grantee rejected');
  eq(defaultFunctionAcl.message, 'SAVED_PIECE_LABELS_FUNCTION_DRIFT', 'unknown default execute privilege never accepted');
  await db.exec('ROLLBACK');
  eq(await scalar("SELECT to_regprocedure('public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])')"), null, 'failed default-function installation leaves no API');
  const runtime = createSectorRuntime(); runtime.enable(); runtime.activate({ id: A, active: true, cells: [], accountId: actor });
  let listSignal;
  const listing = runtime.fetch('https://example.invalid/rest/v1/rpc/saved_piece_labels_v1', { method: 'POST', body: JSON.stringify({ p_action: 'list' }) }, async (_url, init) => {
    listSignal = init.signal;
    return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
  });
  eq(runtime.snapshot().writes, 0, 'mixed RPC list action classified as a read'); runtime.freeze(); checks++;
  runtime.activate({ id: B, active: true, cells: [], accountId: actor });
  eq(listSignal.aborted, true, 'sector change aborts list transport');
  let listError; try { await listing; } catch (e) { listError = e; }
  eq(listError?.name, 'AbortError', 'list cannot deliver after scope transition');
  let directorySignal;
  const directoryRead = runtime.fetch('https://example.invalid/rest/v1/rpc/saved_piece_labels_v1', { method: 'POST', body: JSON.stringify({ p_action: 'recipients' }) }, async (_url, init) => {
    directorySignal = init.signal;
    return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
  });
  eq(runtime.snapshot().writes, 0, 'recipient directory is also a cancelable read'); runtime.freeze(); checks++;
  runtime.activate({ id: A, active: true, cells: [], accountId: actor });
  eq(directorySignal.aborted, true, 'sector switch aborts directory transport');
  let directoryError; try { await directoryRead; } catch (e) { directoryError = e; }
  eq(directoryError?.name, 'AbortError', 'directory names never arrive in another sector generation');
  for (const action of ['save', 'remove', 'malformed']) {
    let finish;
    const saving = runtime.fetch('https://example.invalid/rest/v1/rpc/saved_piece_labels_v1', { method: 'POST', body: action === 'malformed' ? '{bad' : JSON.stringify({ p_action: action }) },
      async () => new Promise(resolve => { finish = () => resolve(new Response('{}')); }));
    eq(runtime.snapshot().writes, 1, `${action} retains mutation barrier`);
    let freezeError; try { runtime.freeze(); } catch (e) { freezeError = e; }
    eq(freezeError?.code, 'SECTOR_CONTEXT_CHANGED', `${action} blocks scope switch until request settles`);
    finish(); await saving; eq(runtime.snapshot().writes, 0, `${action} releases barrier`);
  }
  console.log(JSON.stringify({ passed: true, checks, currentAuthSources: true, isolatedInvokerRlsFixture: true, rollbackAndCascade: true, noRemote: true }));
} catch (e) {
  console.error(JSON.stringify({ passed: false, checks, code: e.code, message: e.message, where: e.where, stack: e.stack })); process.exitCode = 1;
} finally { await db.close(); }
