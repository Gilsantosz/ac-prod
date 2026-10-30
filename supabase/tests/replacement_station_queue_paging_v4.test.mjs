import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const fixture = name => readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const db = new PGlite();
let checks = 0;
const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
const one = async sql => (await db.query(sql)).rows[0];
const exec = sql => db.exec(sql);
const call = async (options = {}) => (await db.query(`select public.get_replacement_station_queue_v4($1,$2,$3,$4,$5,$6) result`,
  [options.token ?? 'fixture-token', options.device ?? 'fixture-device', options.limit ?? 50, options.offset ?? 0, options.search ?? null, options.mode ?? 'all'])).rows[0].result;
const oldCall = async () => (await one("select public.get_replacement_station_queue_v3('fixture-token','fixture-device') result")).result;
const ids = rows => rows.map(row => row.replacement_order_id);
const migration = await readFile(new URL('../migrations/20261030010949_replacement_station_queue_paging_v4.sql', import.meta.url), 'utf8');
const rollback = await readFile(new URL('../rollbacks/20261030010949_replacement_station_queue_paging_v4.sql', import.meta.url), 'utf8');
try {
  await exec(await fixture('replacement_station_queue_schema.sql'));
  for (const name of ['normalize_replacement_step_code', 'private-validate_replacement_operator_session_v2', 'get_replacement_station_queue_v2', 'get_replacement_station_queue_v3']) await exec(await fixture(`${name}-20261030-baseline.sql`));
  await exec(`revoke all on function public.get_replacement_station_queue_v2(text,text), public.get_replacement_station_queue_v3(text,text) from public,anon;
    grant execute on function public.get_replacement_station_queue_v2(text,text), public.get_replacement_station_queue_v3(text,text) to service_role,authenticated;`);
  const before = await one(`select 'public.get_replacement_station_queue_v3(text,text)'::regprocedure::oid oid,
    (select proacl::text from pg_proc where oid='public.get_replacement_station_queue_v3(text,text)'::regprocedure) acl,
    md5(pg_get_functiondef('public.get_replacement_station_queue_v2(text,text)'::regprocedure)) v2_hash,
    md5(pg_get_functiondef('public.get_replacement_station_queue_v3(text,text)'::regprocedure)) v3_hash`);
  eq(before.v2_hash, '57372469e411f2939c019f3f76fc3e90', 'real v2 baseline source');
  eq(before.v3_hash, '87f20bb92371fbf2eaeb1e754da314fd', 'real v3 baseline source');
  const old = await oldCall();
  const factsBefore = await one(`select md5(jsonb_agg(to_jsonb(p) order by id)::text) hash from public.production_pieces p`);
  eq(old.awaiting_release.length, 200, 'reproduce old truncation');
  eq(old.summary.awaiting_release, 260, 'old total exceeds visible array');
  await exec(migration);
  const first = await call();
  eq(first.success, true, 'valid session succeeds');
  eq(first.awaiting_release.length, 50, 'bounded default page');
  eq(first.summary.awaiting_release, 260, 'unfiltered count');
  eq(first.available.length, 1, 'existing released available queue retained');
  eq(first.on_way.length, 1, 'existing on-way queue retained');
  eq(first.completed.length, 1, 'existing completion queue retained');
  eq(ids(first.available), ids(old.available), 'available identities unchanged');
  eq(ids(first.on_way), ids(old.on_way), 'on-way identities unchanged');
  eq(ids(first.completed), ids(old.completed), 'completed identities unchanged');
  eq(first.awaiting_release_page, { offset: 0, limit: 50, total: 260, has_more: true, search: '', search_mode: 'all' }, 'page metadata');
  eq(ids((await call({ offset: 200 })).awaiting_release)[0], '20000000-0000-4000-8000-000000000201', 'records beyond old window accessible');
  const last = await call({ offset: 250 });
  eq(last.awaiting_release.length, 10, 'partial last page');
  eq(last.awaiting_release_page.has_more, false, 'last page complete');
  const past = await call({ offset: 500 });
  eq(past.awaiting_release.length, 0, 'out of range empty');
  eq(past.awaiting_release_page.total, 260, 'out of range retains total');
  const collected = [];
  for (let offset = 0; offset < 260; offset += 50) collected.push(...ids((await call({ offset })).awaiting_release));
  eq(new Set(collected).size, 260, 'all rows reachable without duplicate pages');
  for (const [search, mode, amount] of [['regua', 'name', 1], ['%_', 'name', 1], ['00146895', 'lot', 260], ['146895', 'order', 260], ['00000259', 'barcode', 1], ['uid.259', 'barcode', 1], ['a.259', 'machining', 1], ['B.259', 'machining', 1], ['259', 'machining', 0], ['Régua', 'all', 1], ['%_', 'all', 1], ["' OR 1=1 --", 'all', 0]]) {
    const found = await call({ search, mode });
    eq(found.awaiting_release_page.total, amount, `server search ${mode} ${search}`);
    eq(found.summary.awaiting_release, 260, 'search never changes unfiltered count');
  }
  const newest = await call({ search: '00000259', mode: 'barcode' });
  eq(newest.awaiting_release[0].replacement_code, 'REP.259', 'newest matching row not hidden by first 200');
  eq(newest.awaiting_release[0].original_piece.machining_side_b, 'B.259', 'canonical program kept separate from barcode');
  await exec("update public.production_pieces set traceability_code=null where piece_uid='UID.259'");
  eq((await call({ search: 'UID.259', mode: 'barcode' })).awaiting_release[0].barcode, 'UID.259', 'real UID fallback');
  await exec("update public.production_pieces set traceability_code='00000259' where piece_uid='UID.259'");
  const compat = await oldCall();
  eq(ids(compat.awaiting_release), ids(old.awaiting_release), 'v3 keeps exactly old first-200 identities');
  eq(compat.awaiting_release_page, undefined, 'legacy payload metadata unchanged');
  const after = await one(`select 'public.get_replacement_station_queue_v3(text,text)'::regprocedure::oid oid,
    (select proacl::text from pg_proc where oid='public.get_replacement_station_queue_v3(text,text)'::regprocedure) acl,
    md5(pg_get_functiondef('public.get_replacement_station_queue_v2(text,text)'::regprocedure)) v2_hash,
    md5(pg_get_functiondef('public.get_replacement_station_queue_v3(text,text)'::regprocedure)) v3_hash`);
  eq(after.oid, before.oid, 'v3 OID preserved');
  eq(after.acl, before.acl, 'v3 ACL preserved');
  eq(after.v2_hash, before.v2_hash, 'base v2 unchanged');
  eq(after.v3_hash, '1540f6f4ea9d9f44a79a7235225db405', 'compatibility wrapper exact source');
  await exec(migration);
  eq((await call()).success, true, 'idempotent migration reapply');
  const acl = await one(`select has_function_privilege('anon','public.get_replacement_station_queue_v4(text,text,integer,integer,text,text)','execute') anon,
    has_function_privilege('authenticated','public.get_replacement_station_queue_v4(text,text,integer,integer,text,text)','execute') authenticated,
    has_function_privilege('service_role','public.get_replacement_station_queue_v4(text,text,integer,integer,text,text)','execute') service_role`);
  eq(acl, { anon: false, authenticated: true, service_role: true }, 'endpoint grants');
  for (const options of [{ limit: 0 }, { limit: 201 }, { offset: -1 }, { offset: 1000001 }, { mode: 'untrusted' }, { search: 'a'.repeat(81) }]) {
    await assert.rejects(call(options), error => error.code === '22023'); checks++;
  }
  for (const [label, mutation, restore, expected] of [
    ['expired',"update public.operator_sessions set expires_at=now()-interval'1 hour'","update public.operator_sessions set expires_at=now()+interval'1 day'",'SESSION_EXPIRED'],
    ['ended',"update public.operator_sessions set ended_at=now()","update public.operator_sessions set ended_at=null",'SESSION_EXPIRED'],
    ['revoked',"update public.operator_sessions set revoked_at=now()","update public.operator_sessions set revoked_at=null",'SESSION_EXPIRED'],
    ['inactive',"update public.operators set active=false","update public.operators set active=true",'REPLACEMENT_ACCESS_DENIED'],
    ['login disabled',"update public.operators set login_enabled=false","update public.operators set login_enabled=true",'REPLACEMENT_ACCESS_DENIED'],
    ['replacement disabled',"update public.operators set replacement_enabled=false","update public.operators set replacement_enabled=true",'REPLACEMENT_ACCESS_DENIED'],
    ['unassigned',"update public.operator_cell_assignments set active=false","update public.operator_cell_assignments set active=true",'OPERATOR_UNAUTHORIZED'],
    ['machine disabled',"update public.production_machines set allows_replacement=false","update public.production_machines set allows_replacement=true",'MACHINE_UNAUTHORIZED'],
  ]) {
    await exec(mutation); const denied = await call();
    eq(denied.success, false, label); eq(denied.reason_code, expected, label+' reason');
    eq(denied.awaiting_release, undefined, label+' cannot read pending data'); await exec(restore);
  }
  eq((await call({ token: 'wrong' })).success, false, 'wrong token denied');
  eq((await call({ device: 'wrong' })).success, false, 'wrong device denied');
  await exec("select set_config('test.uid','',false)");
  eq((await call()).success, false, 'missing auth account denied');
  await exec("select set_config('test.uid','00000000-0000-4000-8000-000000000099',false)");
  eq((await call()).success, false, 'wrong auth account denied');
  await exec("select set_config('test.uid','00000000-0000-4000-8000-000000000001',false)");
  await exec("update public.production_pieces set sector_id='CS' where piece_uid='UID.259'");
  eq((await call({ search: '00000259', mode: 'barcode' })).awaiting_release_page.total, 0, 'foreign sector piece hidden');
  await exec("update public.production_pieces set sector_id='LSM' where piece_uid='UID.259'");
  await exec("update public.replacement_orders set sector_id='CS' where replacement_code='REP.259'");
  eq((await call({ search: '00000259', mode: 'barcode' })).awaiting_release_page.total, 0, 'foreign sector order hidden');
  await exec("update public.replacement_orders set sector_id='LSM' where replacement_code='REP.259'");
  await exec("update public.production_pieces set route_steps=ARRAY['edge'] where piece_uid='UID.259'");
  eq((await call({ search: '00000259', mode: 'barcode' })).awaiting_release_page.total, 0, 'outside station route hidden');
  await exec("update public.production_pieces set route_steps=ARRAY['Corte','edge'] where piece_uid='UID.259'");
  eq((await call({ search: '00000259', mode: 'barcode' })).awaiting_release_page.total, 1, 'localized route alias retained');
  await exec("update public.production_pieces set route_steps=ARRAY['cut','edge','packaging'] where piece_uid='UID.259'");
  eq((await one(`select md5(jsonb_agg(to_jsonb(p) order by id)::text) hash from public.production_pieces p`)).hash, factsBefore.hash, 'query never changes production facts');
  eq((await one(`select count(*)::integer amount from public.replacement_orders where status in('requested','approved','under_review')`)).amount, 260, 'no automatic approval or release');
  await exec(rollback);
  eq((await one("select to_regprocedure('public.get_replacement_station_queue_v4(text,text,integer,integer,text,text)') function")).function, null, 'rollback drops only new endpoint');
  eq((await one("select md5(pg_get_functiondef('public.get_replacement_station_queue_v3(text,text)'::regprocedure)) hash")).hash, before.v3_hash, 'rollback restores exact original v3');
  await exec(migration);
  eq((await call()).success, true, 'reapply after rollback');
  console.log(JSON.stringify({ checks, success: true }));
} finally { await db.close(); }
