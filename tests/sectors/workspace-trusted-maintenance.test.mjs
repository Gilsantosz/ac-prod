import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');

const db = new PGlite();
let checks = 0;
const root = new URL('../../', import.meta.url);
const sql = (path) => readFile(new URL(path, root), 'utf8');
const migration = await sql(
  'supabase/migrations/20261013182600_workspace_trusted_maintenance_reads.sql',
);
const rollback = await sql(
  'supabase/rollbacks/20261013182600_workspace_trusted_maintenance_reads.sql',
);
const tables = [
  'production_entries',
  'production_pieces',
  'production_stage_readings',
  'production_collection_events',
  'production_lots',
  'alert_logs',
];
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
      `SELECT c.relname, c.reloptions, pg_get_viewdef(c.oid,true) AS view,
    pg_get_expr(p.polqual,p.polrelid) AS policy FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_policy p ON p.polrelid=to_regclass('public.'||c.relname) AND p.polname='workspace_selected_read'
    WHERE n.nspname='sector_workspace' AND c.relname=ANY($1::text[]) ORDER BY c.relname`,
      [tables],
    )
  ).rows;
}
try {
  await db.exec(await sql('tests/sectors/workspace-fixture.sql'));
  await db.exec(`CREATE TABLE public.production_collection_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),lot_id uuid,cell_name text);
    CREATE TABLE public.alert_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),cell text,resolved boolean);
    ALTER TABLE production_collection_events ENABLE ROW LEVEL SECURITY; ALTER TABLE alert_logs ENABLE ROW LEVEL SECURITY;
    CREATE POLICY fixture_original_policy ON production_collection_events FOR ALL TO authenticated USING(true) WITH CHECK(true);
    CREATE POLICY fixture_original_policy ON alert_logs FOR ALL TO authenticated USING(true) WITH CHECK(true);
    GRANT ALL ON production_collection_events,alert_logs TO authenticated,service_role;
    INSERT INTO production_entries(lot_id,cell,produced) VALUES('30000000-0000-0000-0000-000000000001','Corte LSM',11),('30000000-0000-0000-0000-000000000002','Corte CS',37),(null,null,999);
    INSERT INTO production_collection_events(lot_id,cell_name) VALUES('30000000-0000-0000-0000-000000000001','Corte LSM'),('30000000-0000-0000-0000-000000000002','Corte CS');
    INSERT INTO alert_logs(cell,resolved) VALUES('Corte LSM',false),('Corte CS',false),(null,false);`);
  for (const path of [
    '20261001135844_sector_profile_grants_editor_v1.sql',
    '20261001171651_sector_workspace_isolation_v1.sql',
    '20261001173446_sector_legacy_import_assignment_v1.sql',
    '20261002130410_sector_workspace_review_guards.sql',
  ])
    await db.exec(await sql(`supabase/migrations/${path}`));
  // A fast workspace match cannot bypass another cell authorization policy.
  await db.exec(`CREATE POLICY fixture_cell_restriction ON production_entries AS RESTRICTIVE FOR SELECT TO authenticated
    USING ((SELECT auth.uid())='${admin}'::uuid OR cell='Corte LSM')`);
  // Preserve unowned lineage inference and prove explicit ownership takes precedence.
  await db.exec(
    "DELETE FROM private.ws_ownership WHERE relation_name='production_stage_readings'; INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) SELECT 'production_entries',id::text,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','request' FROM production_entries WHERE produced=11 ON CONFLICT(relation_name,resource_id) DO UPDATE SET sector_id=excluded.sector_id",
  );
  await db.exec(await sql('supabase/migrations/20261012013020_workspace_read_scope_performance.sql'));
  await db.exec(await sql('supabase/migrations/20261013161500_workspace_relational_read_scope.sql'));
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
  await maintenance();
  await db.exec(migration);
  const optimizedDefinitions = await definitions();
  expect(
    optimizedDefinitions.map((r) => r.reloptions),
    originalDefinitions.map((r) => r.reloptions),
  );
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
  expect(
    (
      await db.query(
        "SELECT has_function_privilege('anon','private.ws_readable_owned_ids_v1(uuid,text)','EXECUTE') AS allowed",
      )
    ).rows,
    [{ allowed: false }],
  );
  expect(
    (
      await db.query(
        "SELECT has_function_privilege('anon','private.ws_unowned_matches_in_sector_v1(uuid,text,jsonb)','EXECUTE') AS allowed",
      )
    ).rows,
    [{ allowed: false }],
  );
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
    'ALTER POLICY workspace_selected_read ON production_entries USING(false)',
  );
  await assert.rejects(db.exec(migration), (e) =>
    e.message.includes('WORKSPACE_TRUSTED_READ_POLICY_CHANGED') || e.message.includes('WORKSPACE_TRUSTED_READ_POLICY_DRIFT'),
  );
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
