import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');

const db = new PGlite();
let checks = 0;
const root = new URL('../../', import.meta.url);
const sql = (path) => readFile(new URL(path, root), 'utf8');
const migration = await sql(
  'supabase/migrations/20261014145546_workspace_projection_trusted_reads.sql',
);
const rollback = await sql(
  'supabase/rollbacks/20261014145546_workspace_projection_trusted_reads.sql',
);
const tables = ['production_cell_active_contexts', 'production_cell_lot_states'];
const admin = '00000000-0000-0000-0000-000000000001';
const operator = '00000000-0000-0000-0000-000000000002';
const lsm = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const cs = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const expect = (value, expected) => {
  assert.deepEqual(value, expected);
  checks++;
};
async function scope(user, sector, role = 'authenticated') {
  await db.exec('RESET ROLE');
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)",
    [
      user || '',
      role,
      sector
        ? JSON.stringify({ 'x-client-info': `acprod-workspace/1/${sector}` })
        : '{}',
    ],
  );
  await db.exec(`SET ROLE ${role}`);
}
async function maintenance() {
  await db.exec(
    "RESET ROLE; SELECT set_config('request.jwt.claim.sub','',false),set_config('request.jwt.claim.role','',false),set_config('request.headers','{}',false)",
  );
}
async function snapshot() {
  const result = [];
  for (const table of tables)
    for (const schema of ['public', 'sector_workspace']) {
      try {
        result.push({
          table,
          schema,
          rows: (await db.query(`SELECT * FROM ${schema}.${table} ORDER BY id`))
            .rows,
        });
      } catch (error) {
        result.push({ table, schema, denied: error.code });
      }
    }
  return result;
}
async function definitions() {
  return (
    await db.query(
      `SELECT c.relname, c.reloptions, c.relacl::text AS acl, pg_get_viewdef(c.oid,true) AS view,
    pg_get_expr(p.polqual,p.polrelid) AS policy FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_policy p ON p.polrelid=to_regclass('public.'||c.relname) AND p.polname='workspace_selected_read'
    WHERE n.nspname='sector_workspace' AND c.relname=ANY($1::text[]) ORDER BY c.relname`,
      [tables],
    )
  ).rows;
}
try {
  await db.exec(await sql('tests/sectors/workspace-fixture.sql'));
  for (const table of tables) {
    await db.exec(`CREATE TABLE public.${table}(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),lot_id uuid,cell_name text,approved_count integer);
      ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
      CREATE POLICY fixture_original_policy ON public.${table} FOR ALL TO authenticated USING(true) WITH CHECK(true);
      GRANT ALL ON public.${table} TO authenticated,service_role;
      INSERT INTO public.${table}(lot_id,cell_name,approved_count) VALUES
        ('30000000-0000-0000-0000-000000000001','Corte LSM',11),
        ('30000000-0000-0000-0000-000000000002','Corte CS',37),(null,null,999);`);
  }
  for (const path of [
    '20261001135844_sector_profile_grants_editor_v1.sql',
    '20261001171651_sector_workspace_isolation_v1.sql',
    '20261001173446_sector_legacy_import_assignment_v1.sql',
    '20261002130410_sector_workspace_review_guards.sql',
  ])
    await db.exec(await sql(`supabase/migrations/${path}`));
  // Independent existing cell restrictions must also survive the fast path.
  for (const table of tables) {
    await db.exec(`CREATE POLICY fixture_cell_restriction ON public.${table} AS RESTRICTIVE FOR SELECT TO authenticated
      USING ((SELECT auth.uid())='${admin}'::uuid OR cell_name='Corte LSM')`);
  }
  // Exercise explicit ownership precedence and inherited/unowned rows as well.
  await db.exec("DELETE FROM private.ws_ownership WHERE relation_name='production_cell_lot_states'");
  const originalDefinitions = await definitions();
  const ownership = (
    await db.query(
      'SELECT * FROM private.ws_ownership ORDER BY relation_name,resource_id',
    )
  ).rows;
  const scenarios = [
    [admin, lsm],
    [admin, cs],
    [admin, null],
    [operator, lsm],
    [operator, cs],
    [operator, null],
    ['00000000-0000-0000-0000-000000000004', cs],
    [null, null, 'anon'],
    [null, null, 'service_role'],
    [null, lsm, 'service_role'],
    [operator, 'not-a-uuid'],
  ];
  const before = [];
  for (const scenario of scenarios) {
    await scope(...scenario);
    before.push(await snapshot());
  }
  expect(originalDefinitions.length, 2);
  expect(before[0].map(r => r.rows?.map(row => row.approved_count)), [[11], [11], [11], [11]]);
  expect(before[3].map(r => r.rows?.map(row => row.approved_count)), [[11], [11], [11], [11]]);
  expect(before[8].map(r => r.rows?.length), [3, 3, 3, 3]);
  await maintenance();
  await db.exec(migration);
  const optimizedDefinitions = await definitions();
  expect(
    optimizedDefinitions.map((r) => r.reloptions),
    originalDefinitions.map((r) => r.reloptions),
  );
  expect(optimizedDefinitions.map(r => r.acl), originalDefinitions.map(r => r.acl));
  for (let i = 0; i < scenarios.length; i++) {
    await scope(...scenarios[i]);
    expect(await snapshot(), before[i]);
  }
  await scope(operator, lsm);
  await maintenance();
  await db.exec(
    `DELETE FROM public.sector_profiles WHERE profile_id='${operator}'`,
  );
  await scope(operator, lsm);
  expect(
    (await snapshot()).every((r) => r.denied === '42501'),
    true,
  );
  await scope(operator, null);
  expect(
    (await snapshot()).every((r) => !r.denied && r.rows.length === 0),
    true,
  );
  await maintenance();
  await db.exec(
    `INSERT INTO sector_profiles VALUES('${lsm}','${operator}'); UPDATE profiles SET active=false WHERE id='${operator}'`,
  );
  await scope(operator, null);
  expect(
    (await snapshot()).every((r) => !r.denied && r.rows.length === 0),
    true,
  );
  await scope(operator, lsm);
  expect(
    (await snapshot()).every((r) => r.denied === '42501'),
    true,
  );
  await maintenance();
  await db.exec(`UPDATE profiles SET active=true WHERE id='${operator}'`);
  expect((await db.query("SELECT has_table_privilege('authenticated','private.ws_projection_read_rollback_v1','SELECT') allowed")).rows,[{allowed:false}]);
  expect((await db.query("SELECT has_table_privilege('service_role','private.ws_projection_read_rollback_v1','SELECT') allowed")).rows,[{allowed:false}]);
  expect((await db.query("SELECT md5(pg_get_functiondef('private.ws_matches_in_sector(uuid,text,jsonb)'::regprocedure)) hash")).rows,[{hash:'4fb2b9d34beab8ef8debd73e879a36fe'}]);
  // A headerless maintenance connection retains the same trusted contract.
  const maintained = await snapshot();
  await db.exec(rollback);
  expect(await snapshot(), maintained);
  await db.exec(migration);
  await db.exec(migration);
  expect(await definitions(), optimizedDefinitions);
  expect(
    (
      await db.query(
        'SELECT * FROM private.ws_ownership ORDER BY relation_name,resource_id',
      )
    ).rows,
    ownership,
  );
  await db.exec(rollback);
  expect(await definitions(), originalDefinitions);
  await db.exec(migration);
  expect(await definitions(), optimizedDefinitions);
  await scope(operator, lsm);
  expect(await snapshot(), before[3]);
  await db.exec('RESET ROLE');
  // A concurrent definition change is refused instead of being overwritten.
  await db.exec(
    'ALTER POLICY workspace_selected_read ON production_cell_active_contexts USING(false)',
  );
  await assert.rejects(db.exec(migration), (e) =>
    e.message.includes('WORKSPACE_PROJECTION_READ_POLICY_DRIFT'),
  );
  checks++;
  await assert.rejects(db.exec(rollback), e => e.message.includes('WORKSPACE_PROJECTION_READ_ROLLBACK_POLICY_DRIFT'));
  checks++;
  const originalPolicy = originalDefinitions.find(r => r.relname === 'production_cell_active_contexts').policy;
  await db.exec(`ALTER POLICY workspace_selected_read ON production_cell_active_contexts USING (${originalPolicy})`);
  await db.exec('CREATE OR REPLACE VIEW sector_workspace.production_cell_active_contexts WITH(security_barrier=true,security_invoker=true) AS SELECT r.* FROM public.production_cell_active_contexts r WHERE false');
  await assert.rejects(db.exec(migration), e => e.message.includes('WORKSPACE_PROJECTION_READ_VIEW_DRIFT'));
  checks++;
  await assert.rejects(db.exec(rollback), e => e.message.includes('WORKSPACE_PROJECTION_READ_ROLLBACK_VIEW_DRIFT'));
  checks++;
  const guardDefinition = (await db.query("SELECT pg_get_functiondef('private.ws_matches_in_sector(uuid,text,jsonb)'::regprocedure) definition")).rows[0].definition;
  await db.exec(guardDefinition.replace('THEN RETURN true; END IF;', 'THEN RETURN false; END IF;'));
  await assert.rejects(db.exec(migration), e => e.message.includes('WORKSPACE_PROJECTION_READ_GUARD_DRIFT'));
  checks++;
  console.log(
    JSON.stringify({
      status: 'passed',
      checks,
      scope_equivalence: true,
      revocation_immediate: true,
      ownership_unchanged: true,
      rollback_exact: true,
    }),
  );
} catch (error) {
  console.error(
    JSON.stringify({
      message: error.message,
      checks,
      detail: error.detail,
      where: error.where,
      position: error.position,
    }),
  );
  process.exitCode = 1;
} finally {
  await db.close();
}
