import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const name = (await readdir(new URL('migrations/', root))).find(value => value.endsWith('_workspace_owned_read_indexed_branches.sql'));
assert.ok(name);
const migration = await read(`migrations/${name}`), rollback = await read(`rollbacks/${name}`);
const beforeSource = await read('tests/fixtures/workspace_owned_read_before.sql');
const db = new PGlite();
let checks = 0;
const equal = (a, b, message) => { assert.deepEqual(a, b, message); checks += 1; };
const id = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const relations = ['production_entries', 'production_pieces', 'production_stage_readings', 'production_collection_events', 'production_lots', 'alert_logs'];
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const metadata = () => one("SELECT oid::text,pg_get_userbyid(relowner) owner,relacl::text acl,reloptions,md5(pg_get_viewdef(oid,true)) hash FROM pg_class WHERE oid='private.ws_authorized_ownership_v2'::regclass");
const scope = async (role, actor, sector) => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.test_role',$1,false),set_config('request.test_actor',$2,false),set_config('request.test_sector',$3,false)", [role || '', actor ? id(actor) : '', sector ? id(sector) : '']);
  if (role) await db.exec(`SET ROLE ${role}`);
};
const authorized = async () => {
  try { return (await db.query('SELECT relation_name,resource_id FROM private.ws_authorized_ownership_v2 ORDER BY relation_name,resource_id')).rows; }
  catch (error) { return { denied: error.message }; }
};
const visiblePieces = async () => {
  try { return (await db.query('SELECT id FROM public.owned_pieces ORDER BY id')).rows; }
  catch (error) { return { denied: error.message }; }
};

try {
  await db.exec(await read('tests/fixtures/workspace_owned_read_schema.sql'));
  for (const [n, active, role] of [[1, true, 'admin'], [2, true, 'manager'], [3, true, 'operator'], [4, false, 'admin'], [5, true, 'supervisor']]) {
    await db.query('INSERT INTO public.profiles VALUES($1,$2,$3)', [id(n), active, role]);
  }
  for (const [n, active] of [[101, true], [102, true], [103, false], [104, true]]) await db.query('INSERT INTO public.sectors VALUES($1,$2)', [id(n), active]);
  for (const [actor, sector] of [[2, 101], [3, 102], [5, 101], [5, 102], [5, 103]]) await db.query('INSERT INTO public.sector_profiles VALUES($1,$2)', [id(actor), id(sector)]);
  let n = 200;
  for (const relation of [...relations, 'profiles']) for (const sector of [101, 102, 103, 104]) for (let i = 0; i < 2; i += 1) {
    await db.query('INSERT INTO private.ws_ownership VALUES($1,$2,$3)', [relation, id(n++), id(sector)]);
  }
  await db.exec(`CREATE VIEW private.ws_authorized_ownership_v2 WITH(security_barrier=true,security_invoker=false) AS ${beforeSource}
    GRANT SELECT ON private.ws_authorized_ownership_v2 TO authenticated,service_role;
    CREATE TABLE public.owned_pieces(id uuid PRIMARY KEY);
    INSERT INTO public.owned_pieces SELECT resource_id::uuid FROM private.ws_ownership WHERE relation_name='production_pieces';
    GRANT SELECT ON public.owned_pieces TO authenticated,service_role,anon;
    ALTER TABLE public.owned_pieces ENABLE ROW LEVEL SECURITY;
    CREATE POLICY workspace_read ON public.owned_pieces FOR SELECT USING(EXISTS(
      SELECT 1 FROM private.ws_authorized_ownership_v2 a WHERE a.relation_name='production_pieces' AND a.resource_id=owned_pieces.id::text));`);
  const oldMetadata = await metadata();
  equal(oldMetadata.hash, '23cdd7e8ac3e9c39ff938e3f2f63da5e', 'fixture preserves exact production view source');
  const scenarios = [
    ['admin selected A', 'authenticated', 1, 101], ['admin selected B', 'authenticated', 1, 102], ['admin without selection', 'authenticated', 1, null],
    ['manager selected allowed', 'authenticated', 2, 101], ['manager selected foreign', 'authenticated', 2, 102], ['manager without selection', 'authenticated', 2, null],
    ['operator own sector', 'authenticated', 3, 102], ['operator foreign sector', 'authenticated', 3, 101], ['operator without selection', 'authenticated', 3, null],
    ['supervisor multiple sectors', 'authenticated', 5, null], ['inactive actor selected', 'authenticated', 4, 101], ['inactive actor no selection', 'authenticated', 4, null],
    ['unknown actor', 'authenticated', 99, null], ['missing actor selected', 'authenticated', null, 101], ['missing actor', 'authenticated', null, null],
    ['inactive selected sector', 'authenticated', 1, 103], ['unknown selected sector', 'authenticated', 1, 999],
    ['service selected', 'service_role', null, 104], ['service without selection', 'service_role', null, null],
    ['anonymous selected', 'anon', null, 101], ['anonymous without selection', 'anon', null, null],
    ['local maintenance', null, null, null],
  ];
  const baseline = new Map();
  for (const [label, ...context] of scenarios) {
    await scope(...context);
    baseline.set(label, { ownership: await authorized(), pieces: await visiblePieces() });
  }
  await scope(null, null, null);
  await db.exec('BEGIN;' + migration + 'COMMIT;');
  const changed = await metadata();
  equal(changed.hash, '24afd3e8c462486e3238c284a36619f8', 'guarded selected/unselected branches installed');
  equal({ ...changed, hash: undefined }, { ...oldMetadata, hash: undefined }, 'OID, owner, ACL and security barrier/invoker options preserved');
  await db.exec('BEGIN;' + migration + 'COMMIT;');
  equal(await metadata(), changed, 'migration replay is idempotent');
  for (const [label, ...context] of scenarios) {
    await scope(...context);
    equal({ ownership: await authorized(), pieces: await visiblePieces() }, baseline.get(label), `${label}: exact authorized identities and dependent RLS preserved`);
  }
  await scope('authenticated', 2, 101);
  await assert.rejects(db.query('SELECT * FROM private.ws_ownership'), /permission denied/); checks += 1;
  await scope(null, null, null);
  await db.query('DELETE FROM public.sector_profiles WHERE profile_id=$1', [id(2)]);
  await scope('authenticated', 2, null);
  equal(await authorized(), [], 'membership revocation takes effect in the same pooled session without actor caching');
  await scope(null, null, null);
  await db.query('UPDATE public.profiles SET active=false WHERE id=$1', [id(1)]);
  await scope('authenticated', 1, null);
  equal(await authorized(), [], 'admin deactivation revokes previously readable identities');
  await scope(null, null, null);
  const facts = await one('SELECT md5(jsonb_agg(to_jsonb(w) ORDER BY relation_name,resource_id)::text) hash FROM private.ws_ownership w');
  await db.exec('BEGIN;' + rollback + 'COMMIT;');
  equal(await metadata(), oldMetadata, 'rollback restores exact production source and preserves dependent view identity');
  equal(await one('SELECT md5(jsonb_agg(to_jsonb(w) ORDER BY relation_name,resource_id)::text) hash FROM private.ws_ownership w'), facts, 'no ownership or production fact is changed');
  await db.exec('BEGIN;' + rollback + 'COMMIT;');
  equal(await metadata(), oldMetadata, 'rollback replay is idempotent');
  await db.exec('BEGIN;ALTER VIEW private.ws_authorized_ownership_v2 SET(security_barrier=false);');
  await assert.rejects(db.exec(migration), /WORKSPACE_OWNED_READ_METADATA_DRIFT/); checks += 1;
  await db.exec('ROLLBACK');
  await db.exec("BEGIN;CREATE OR REPLACE VIEW private.ws_authorized_ownership_v2 WITH(security_barrier=true,security_invoker=false) AS SELECT relation_name,resource_id FROM private.ws_ownership WHERE false;");
  await assert.rejects(db.exec(migration), /WORKSPACE_OWNED_READ_SOURCE_DRIFT/); checks += 1;
  await db.exec('ROLLBACK');
  console.log(`Workspace owned read branches: ${checks} checks passed (${name}).`);
} finally { await db.close(); }
