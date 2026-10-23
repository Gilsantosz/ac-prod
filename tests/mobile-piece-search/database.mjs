import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { createSectorRuntime } from '../../src/lib/sectorWorkspaceRuntime.mjs';

// Actual shipped search SQL and current production auth helper bodies, against
// an isolated cell+sector RLS fixture. This is equivalence/security evidence,
// not production performance or a substitute for its complete policy catalog.
const read = name => fs.readFile(new URL(name, import.meta.url), 'utf8');
const contract = JSON.parse(await read('./fixtures/contract.json'));
const auth = JSON.parse(await read('./fixtures/auth-sources.json'));
const migration = await read(`../../supabase/migrations/${contract.migration}`);
const rollback = await read(`../../supabase/rollbacks/${contract.migration}`);
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const A = id(900), B = id(901), actor = id(1), admin = id(2), lot = id(100), order = id(200), batch = id(300);
let checks = 0;
const eq = (a, b, label) => { assert.deepEqual(a, b, label); checks++; };
const ok = (a, label) => { assert.ok(a, label); checks++; };
const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const select = async (who = actor, sector = A, role = 'authenticated', claimRole = role) => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)",
    [who ?? '', claimRole ?? '', JSON.stringify(sector ? { 'x-client-info': `acprod-workspace/1/${sector}` } : {})]);
  if (role) await db.exec(`SET ROLE ${role}`);
};
const query = async (text = '', filters = {}, limit = 20, offset = 0) => (await db.query('SELECT public.search_mobile_pieces_v1($1,$2::jsonb,$3,$4) result', [text, JSON.stringify(filters), limit, offset])).rows[0].result;
const rejection = async (fn, code, message) => {
  await db.exec('BEGIN');
  let error;
  try { await fn(); } catch (e) { error = e; }
  await db.exec('ROLLBACK');
  eq(error?.code, code, message);
};
const inner = sql => sql.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '');
const addPiece = async (n, values = {}) => {
  const row = { id: id(n), piece_uid: `UID-${String(n).padStart(6, '0')}`, traceability_code: `0000${n}`, piece_code: 'ITEM-N', piece_name: 'Porta Branca 700x500x18',
    description: 'Descrição original', material: 'MDF Branco 2750x1850x18', color: 'Branco', length: 700, width: 500, height: null, thickness: 18,
    machining_side_a: 'PROGRAMA_A', machining_side_b: 'PROGRAMA_B', machining_code: 'PROGRAMA_A', lot_id: lot, production_order_id: order, pcp_import_batch_id: batch,
    general_lot_code: null, order_number: null, customer_name: null, status: 'in_progress', current_stage: 'cut', route_steps: ['cut', 'edge', 'packaging'], completed_steps: ['cut', null],
    is_replacement: false, is_active: true, fixture_sector: A, fixture_cell: 'A', ...values };
  const names = Object.keys(row);
  await db.query(`INSERT INTO public.production_pieces(${names.join(',')}) VALUES(${names.map((_, i) => `$${i + 1}`).join(',')})`, Object.values(row));
};
const facts = () => scalar(`SELECT jsonb_build_object('pieces',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.production_pieces p),
 'lots',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.production_lots p),'orders',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.production_orders p),
 'batches',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.promob_import_batches p))`);
const policies = () => scalar("SELECT jsonb_agg(to_jsonb(p) ORDER BY tablename,policyname) FROM pg_policies p WHERE schemaname='public'");
try {
  eq(crypto.createHash('sha256').update(migration).digest('hex'), contract.migration_sha256, 'frozen migration');
  eq(crypto.createHash('sha256').update(rollback).digest('hex'), contract.rollback_sha256, 'frozen rollback');
  await db.exec(await read('./fixtures/schema.sql'));
  for (const f of auth) {
    await db.exec(f.definition);
    eq(await scalar('SELECT md5(pg_get_functiondef($1::regprocedure))', [f.signature.includes('.') ? f.signature : `public.${f.signature}`]), f.definition_md5, `actual helper ${f.signature}`);
  }
  for (const table of ['production_pieces', 'production_lots', 'production_orders', 'promob_import_batches']) {
    await db.exec(`CREATE POLICY cell_read ON public.${table} FOR SELECT TO authenticated USING(private.fixture_cell_visible(fixture_cell));
      CREATE POLICY sector_read ON public.${table} AS RESTRICTIVE FOR SELECT TO authenticated USING(fixture_sector=private.ws_requested_sector());`);
  }
  await db.query('INSERT INTO public.sectors VALUES($1,true),($2,true)', [A, B]);
  await db.query("INSERT INTO public.profiles VALUES($1,'viewer',true,'{\"view_order_consultation\":true}',ARRAY['A']),($2,'admin',true,'{}',ARRAY[]::text[]),($3,'viewer',false,'{\"view_order_consultation\":true}',ARRAY['A']),($4,NULL,true,'{}',ARRAY['A'])", [actor, admin, id(3), id(4)]);
  await db.query('INSERT INTO public.sector_profiles VALUES($1,$2),($1,$3)', [actor, A, B]);
  await db.query("INSERT INTO public.production_orders VALUES($1,'000123','PED-123','CLIENT-555','SYS-998','José da Silva','Loja José','José Comércio LTDA',$2,'A')", [order, A]);
  await db.query("INSERT INTO public.production_lots VALUES($1,'FILHO-001','15944',NULL,NULL,$2,NULL,$3,$4,'A')", [lot, order, batch, A]);
  await db.query("INSERT INTO public.promob_import_batches VALUES($1,'15944',true,'2026-10-22T12:00:00Z',$2,'A')", [batch, A]);
  for (let n = 1000; n < 1037; n++) await addPiece(n);
  await addPiece(1040, { fixture_sector: B, traceability_code: 'FOREIGN-0001' });
  await addPiece(1041, { fixture_cell: 'B', traceability_code: 'HIDDEN-0001' });
  await addPiece(1042, { status: 'completed', is_active: false, current_stage: 'completed', completed_steps: ['cut', 'edge', 'packaging'] });
  await addPiece(1043, { status: 'shipped', is_replacement: true, piece_name: 'Única gaveta azul', traceability_code: 'A_%/Z' });
  const before = await facts(), beforePolicies = await policies();
  await db.exec(migration);
  eq(await facts(), before, 'migration does not mutate production facts');
  eq(await policies(), beforePolicies, 'migration does not change any existing policy');
  await db.exec(migration);
  eq(await facts(), before, 'reapplication does not change facts');
  for (const source of contract.sources) {
    eq(await scalar('SELECT md5(prosrc) FROM pg_proc WHERE oid=$1::regprocedure', [source.signature]), source.body_md5, 'installed exact source');
    eq(await scalar('SELECT prosecdef FROM pg_proc WHERE oid=$1::regprocedure', [source.signature]), false, 'no security definer bypass');
    eq(await scalar("SELECT has_function_privilege('anon',$1,'EXECUTE') OR has_function_privilege('service_role',$1,'EXECUTE')", [source.signature]), false, 'no anonymous/service execution');
  }
  const searchDef = await scalar("SELECT pg_get_functiondef('public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure)");
  const oracleDef = searchDef.replace('public.search_mobile_pieces_v1(', 'public.fixture_mobile_general_v1(').replace('IF identity_term IS NOT NULL THEN', 'IF false THEN');
  await db.exec(oracleDef);
  await db.exec('REVOKE ALL ON FUNCTION public.fixture_mobile_general_v1(text,jsonb,integer,integer) FROM PUBLIC; GRANT EXECUTE ON FUNCTION public.fixture_mobile_general_v1(text,jsonb,integer,integer) TO authenticated');
  for (const [q, f] of [['00001000', {}], ['UID-001000', {}], ['', { traceability: '00001042' }], ['00001000', { customer: 'wrong' }], ['00001000', { length: 500, width: 700 }], ['HIDDEN-0001', {}], ['FOREIGN-0001', {}]]) {
    await select();
    eq(await query(q, f), (await db.query('SELECT public.fixture_mobile_general_v1($1,$2::jsonb,20,0) r', [q, JSON.stringify(f)])).rows[0].r, 'indexed exact path equals general evaluator under identical context and filters');
  }
  await select();
  let result = await query('00001000');
  eq(result.rows.map(p => p.id), [id(1000)], 'literal barcode finds one physical piece');
  eq(result.match_kind, 'exact_identifier', 'only exact strong identity receives exact flag');
  eq(result.exact_piece_id, id(1000), 'exact UID provided as evidence');
  eq(result.rows[0].matched_fields, ['traceability_code'], 'matched physical field is explicit');
  eq(result.rows[0].completed_steps, ['cut', null], 'route order and null entries preserved');
  eq(result.rows[0].customer_name, 'José da Silva', 'visible customer parent resolved');
  eq(result.rows[0].general_lot_code, '15944', 'closed visible batch resolved');
  eq(result.rows[0].production_order_id, order, 'real parent order ID');
  eq((await query('UID-001000')).exact_piece_id, id(1000), 'literal exact UID preserves zeros');
  eq((await query('uid-001000')).match_kind, 'candidates', 'case-insensitive evidence remains candidate until literal identity agrees');
  eq((await query('000010')).match_kind, 'candidates', 'partial code never exact');
  eq((await query('unica gaveta')).match_kind, 'candidates', 'unique name is not identification');
  eq((await query('PROGRAMA_A')).match_kind, 'candidates', 'program is not physical identity');
  eq((await query('ITEM-N')).match_kind, 'candidates', 'item code is not physical identity');
  eq((await query('Jose Branco')).rows.length, 20, 'tokens cross authorized customer and piece fields accent-insensitively');
  eq((await query('CLIENT-555')).rows.length, 20, 'customer order alias is searchable');
  eq((await query('15944')).rows.length, 20, 'retained archived batch remains searchable');
  eq((await query('A_%/Z')).exact_piece_id, id(1043), 'wildcards are literal text, not SQL patterns');
  eq((await query('FOREIGN-0001')).rows, [], 'foreign sector cannot contribute an identity');
  eq((await query('HIDDEN-0001')).rows, [], 'unauthorized cell cannot contribute an identity');
  eq((await query('00001042')).rows[0].status, 'completed', 'completed inactive physical history remains consultable');
  result = await query('', { name: 'porta', material: 'MDF', color: 'branco', machining: 'programa_b', lot: '15944', order: '000123', customer: 'jose', length: '700,00', width: 500, thickness: 18 });
  eq(result.rows.length, 20, 'all cues intersect and valid comma measures normalize');
  eq(result.match_kind, 'candidates', 'dimensions plus descriptive filters never exact');
  eq((await query('', { traceability: '00001000' })).exact_piece_id, id(1000), 'explicit strong filter can prove exact identity');
  eq((await query('', { length: 700, width: 501 })).rows, [], 'dimensions do not use fuzzy tolerance');
  eq((await query('00001000', { customer: 'wrong' })).rows, [], 'contradicting context is never ignored');
  eq((await query('', { name: "' OR true --" })).rows, [], 'query input is data, never SQL');
  result = await query('', { length: 500, width: 700, thickness: 18 });
  eq(result.rows.length, 20, 'both face orientations may produce candidates');
  eq(result.rows[0].matched_measure_orientation, 'swapped_face', 'swapped axes explicit rather than silently rewritten');
  eq(result.rows[0].length, 700, 'stored registered dimensions unchanged');
  eq(result.match_kind, 'candidates', 'swapped face is never an exact identity');
  eq((await query('', { length: 700, width: 500 })).rows[0].matched_measure_orientation, 'registered', 'registered axis match explicit');
  eq((await query('', { length: 500, width: 700, thickness: 19 })).rows, [], 'thickness never swaps or fuzzes');
  eq((await query('00001000', { length: 500, width: 700 })).exact_piece_id, id(1000), 'strong literal identity may coexist with explicit swapped candidate dimensions');
  const page1 = await query('PROGRAMA_A', {}, 20, 0), page2 = await query('PROGRAMA_A', {}, 20, 20);
  eq(page1.rows.length, 20, 'first bounded page');
  eq(page2.rows.length, 19, 'last bounded page');
  eq(page1.has_more, true, 'server determines next page without full browser fetch');
  eq(page2.has_more, false, 'end page explicit');
  eq(new Set([...page1.rows, ...page2.rows].map(p => p.id)).size, 39, 'stable ID order has no duplicates');
  eq((await query('PROGRAMA_A', {}, 1)).rows.length, 1, 'custom small limit respected');
  for (const [q, f, lim, off] of [['', {}, 20, 0], ['ab', {}, 20, 0], ['x'.repeat(121), {}, 20, 0], ['valid', { bad: 'x' }, 20, 0], ['valid', {}, 31, 0], ['valid', {}, 20, 301], ['valid', {}, null, 0], ['valid', {}, 20, -1], ['', { width: 0 }, 20, 0], ['', { width: '1e6' }, 20, 0], ['', { color: true }, 20, 0], ['a b c d e f g h i j k l m', {}, 20, 0], ['valid', [], 20, 0]]) {
    await rejection(() => query(q, f, lim, off), '22023', 'invalid/broad input rejected');
  }
  await db.exec('RESET ROLE');
  await addPiece(1050, { piece_uid: '00001000', traceability_code: 'OTHER-PHYSICAL-1050' });
  await select();
  result = await query('00001000');
  eq(result.match_kind, 'candidates', 'same literal in two identity columns is ambiguous');
  eq(result.exact_piece_id, null, 'ambiguity never promotes first result');
  eq(result.rows.length, 2, 'all exact candidates preserved');
  await db.exec('RESET ROLE; BEGIN');
  await db.query('UPDATE public.production_pieces SET piece_name=$1 WHERE id=$2', ['literal 00001042 program homonym', id(1001)]);
  await select();
  eq((await query('00001042')).rows.map(p => p.id), [id(1042)], 'physical identity wins over an unrelated description/program homonym');
  eq((await query('00001042', { name: 'homonym' })).rows, [], 'contradicting filters do not fall back to a false physical identification');
  await db.exec('ROLLBACK; RESET ROLE');
  await db.exec('RESET ROLE');
  await db.query("UPDATE public.production_orders SET fixture_cell='B' WHERE id=$1", [order]);
  await select();
  result = await query('00001042');
  eq(result.rows[0].customer_name, null, 'hidden parent name not disclosed even when piece is visible');
  eq((await query('Jose')).rows, [], 'hidden parent cannot create matches');
  await db.exec('RESET ROLE');
  await db.query("UPDATE public.production_orders SET fixture_cell='A' WHERE id=$1", [order]);
  for (const [who, sector, role, claim] of [[id(3), A], [id(4), A], [actor, null], [null, A], [actor, id(999)], [actor, A, 'service_role', 'authenticated'], [actor, A, null, 'authenticated']]) {
    await select(who, sector, role, claim);
    await rejection(() => query('00001042'), '42501', 'missing/revoked profile, selected sector or actual role denies');
  }
  await select(admin);
  eq((await query('HIDDEN-0001')).exact_piece_id, id(1041), 'admin may see all cells under its real permissions');
  await select(actor, B);
  eq((await query('FOREIGN-0001')).exact_piece_id, id(1040), 'switching authorized sector re-evaluates same connection');
  await db.exec('RESET ROLE');
  await db.query('UPDATE public.profiles SET active=false WHERE id=$1', [actor]);
  await select(); await rejection(() => query('00001000'), '42501', 'active profile revocation not cached');
  await db.exec('RESET ROLE'); await db.query('UPDATE public.profiles SET active=true WHERE id=$1', [actor]);
  await db.query("UPDATE public.profiles SET permissions='{\"view_order_consultation\":false}' WHERE id=$1", [actor]);
  await select(); await rejection(() => query('00001000'), '42501', 'page permission revocation not cached');
  await db.exec('RESET ROLE'); await db.query("UPDATE public.profiles SET permissions='{\"view_order_consultation\":true}' WHERE id=$1", [actor]);
  await db.exec('BEGIN; REVOKE SELECT ON public.production_pieces FROM authenticated');
  await select(); let aclError; try { await query('00001000'); } catch (e) { aclError = e; }
  eq(aclError?.code, '42501', 'base table SELECT revocation honored');
  await db.exec('ROLLBACK; RESET ROLE');
  const beforeRead = await facts();
  await select(); await query('porta'); await db.exec('RESET ROLE');
  eq(await facts(), beforeRead, 'search never updates archive/status/completion/identity or facts');
  for (const action of ["GRANT EXECUTE ON FUNCTION public.search_mobile_pieces_v1(text,jsonb,integer,integer) TO service_role", (await scalar("SELECT pg_get_functiondef('public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure)")).replace('DECLARE\n', 'DECLARE\n-- source drift\n')]) {
    await db.exec('BEGIN'); await db.exec(action);
    let error; try { await db.exec(inner(migration)); } catch (e) { error = e; }
    eq(error?.message, 'MOBILE_PIECE_SEARCH_OBJECT_COLLISION', 'reapply rejects changed source or ACL');
    await db.exec('ROLLBACK');
  }
  await db.exec('BEGIN; GRANT EXECUTE ON FUNCTION private.mobile_piece_search_normalize_v1(text) TO foreign_grantee');
  let rollbackError; try { await db.exec(inner(rollback)); } catch (e) { rollbackError = e; }
  eq(rollbackError?.message, 'MOBILE_PIECE_SEARCH_ROLLBACK_DRIFT', 'rollback fails closed on ACL drift');
  await db.exec('ROLLBACK');
  await db.exec(rollback);
  eq(await scalar("SELECT to_regprocedure('public.search_mobile_pieces_v1(text,jsonb,integer,integer)')"), null, 'rollback removes only new API');
  eq(await policies(), beforePolicies, 'rollback leaves all RLS policies intact');
  await db.exec(rollback);
  await db.exec('BEGIN; ALTER DEFAULT PRIVILEGES IN SCHEMA private GRANT EXECUTE ON FUNCTIONS TO foreign_grantee');
  let defaultError; try { await db.exec(inner(migration)); } catch (e) { defaultError = e; }
  eq(defaultError?.message, 'MOBILE_PIECE_SEARCH_INSTALLATION_DRIFT', 'unexpected default grantee aborts whole installation');
  await db.exec('ROLLBACK');
  eq(await scalar("SELECT to_regprocedure('private.mobile_piece_search_normalize_v1(text)')"), null, 'failed installation leaves no leaked helper');
  const runtime = createSectorRuntime(); runtime.enable();
  runtime.activate({ id: A, active: true, cells: [], accountId: actor });
  let requestSignal;
  const response = runtime.fetch('https://example.invalid/rest/v1/rpc/search_mobile_pieces_v1', { method: 'POST' }, async (_url, init) => {
    requestSignal = init.signal;
    return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
  });
  eq(runtime.snapshot().writes, 0, 'search is a cancelable read, never a pending write');
  runtime.freeze(); checks++;
  runtime.activate({ id: B, active: true, cells: [], accountId: actor });
  eq(requestSignal.aborted, true, 'sector change aborts actual search transport');
  let switchError; try { await response; } catch (e) { switchError = e; }
  eq(switchError?.name, 'AbortError', 'late search cannot survive sector transition');
  eq(runtime.snapshot().writes, 0, 'read cancellation does not leak write counter');
  console.log(JSON.stringify({ passed: true, checks, actualAuthBodies: true, invokerRlsFixture: true, noRemote: true }));
} catch (error) {
  console.error(JSON.stringify({ passed: false, checks, code: error.code, message: error.message, where: error.where, stack: error.stack }));
  process.exitCode = 1;
} finally { await db.close(); }
