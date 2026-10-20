import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const sql = async path => readFile(new URL(path, import.meta.url), 'utf8');
const scalar = async query => Object.values((await db.query(query)).rows[0])[0];
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const quote = value => `'${String(value).replaceAll("'", "''")}'`;
let checks = 0;
const eq = (a, b) => { assert.deepEqual(a, b); checks++; };
const A = id(1), B = id(2), OFF = id(3);
const ADMIN = id(11), QUALITY = id(12), BOTH = id(13), NO_PERMISSION = id(14), INACTIVE = id(15);
const patch = await sql('../../supabase/migrations/20261020154729_mes_alert_read_scope_initplan.sql');
const rollback = await sql('../../supabase/rollbacks/20261020154729_mes_alert_read_scope_initplan.sql');
const policyState = () => scalar(`SELECT jsonb_agg(jsonb_build_object('name',polname,'qual',pg_get_expr(polqual,polrelid),'permissive',polpermissive,'roles',polroles) ORDER BY polname) FROM pg_policy WHERE polrelid='public.alert_logs'::regclass`);
async function actor(profile, sector, role = 'authenticated') {
  await db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub',${quote(profile || '')},false),set_config('request.jwt.claim.role',${quote(role)},false),set_config('request.headers',${quote(sector ? JSON.stringify({ 'x-client-info': `acprod-workspace/1/${sector}` }) : '{}')},false);SET ROLE ${role}`);
}
async function snapshot(profile, sector, role) {
  await actor(profile, sector, role);
  try {
    const visible = await scalar("SELECT coalesce(jsonb_agg(id ORDER BY id),'[]') FROM public.get_mes_dashboard_alerts_v1('{}')");
    const unresolved = await scalar("SELECT coalesce(jsonb_agg(id ORDER BY id),'[]') FROM public.get_mes_dashboard_alerts_v1('{\"resolved\":false}')");
    const summary = await scalar("SELECT public.get_mes_dashboard_summary_v1('{}')");
    return { visible, unresolved, summary };
  } catch (error) { return { denied: error.code }; }
  finally { await db.exec('RESET ROLE'); }
}
const scenarios = [
  [ADMIN, A], [ADMIN, B], [ADMIN, null], [QUALITY, A], [QUALITY, null],
  [QUALITY, B], [BOTH, B], [BOTH, A], [BOTH, null], [NO_PERMISSION, A],
  [INACTIVE, A], [null, null, 'anon'], [null, A, 'anon'], [QUALITY, 'invalid'],
];
try {
  for (const file of ['read-scope-schema.sql', 'read-scope-runtime-functions.sql', 'read-scope-runtime-views.sql', 'read-scope-policies.sql', 'dashboard-runtime-functions.sql']) await db.exec(await sql(`./fixtures/${file}`));
  await db.exec(`REVOKE ALL ON FUNCTION public.get_mes_dashboard_alerts_v1(jsonb),public.get_mes_dashboard_summary_v1(jsonb) FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.get_mes_dashboard_alerts_v1(jsonb),public.get_mes_dashboard_summary_v1(jsonb) TO authenticated;`);
  await db.exec(`INSERT INTO public.sectors VALUES('${A}',true),('${B}',true),('${OFF}',false);
    INSERT INTO public.profiles VALUES('${ADMIN}','admin',true,'{}'),('${QUALITY}','quality_manager',true,'{"view_mes_alerts":true}'),('${BOTH}','quality_manager',true,'{"resolve_mes_alerts":true}'),('${NO_PERMISSION}','operator',true,'{}'),('${INACTIVE}','quality_manager',false,'{"view_mes_alerts":true}');
    INSERT INTO public.sector_profiles VALUES('${QUALITY}','${A}'),('${BOTH}','${A}'),('${BOTH}','${B}'),('${NO_PERMISSION}','${A}'),('${INACTIVE}','${A}');
    INSERT INTO public.cells VALUES('${id(21)}','Corte',true),('${id(22)}','Bordo',true),('${id(23)}','Corte CS',true),('${id(24)}','Legacy',true),('${id(25)}','Off cell',true);
    INSERT INTO public.sector_cells VALUES('${id(21)}','${A}'),('${id(22)}','${A}'),('${id(23)}','${B}'),('${id(24)}','${A}'),('${id(25)}','${OFF}');`);
  const alerts = [
    ['Corte', A], ['Bordo', A], ['Corte CS', B], ['Unknown', A], ['  cOrTe  ', A],
    [null, A], ['Legacy', A], ['Corte', A, true], ['Corte CS', B, true], ['Off cell', OFF], ['', A],
  ];
  for (let i = 0; i < alerts.length; i++) {
    const [cell, sector, unowned] = alerts[i];
    await db.exec(`INSERT INTO public.alert_logs(id,cell,resolved,message,severity,triggered_at,created_at,metadata,signature) VALUES('${id(100 + i)}',${cell === null ? 'NULL' : quote(cell)},${i % 2 === 0},'fixture','warning','2026-10-20T10:00Z','2026-10-20T10:00Z','{"type":"fixture","piece_count":2}','fixture:${i}');
      INSERT INTO ${unowned ? 'private.test_unowned_alerts(id,sector_id)' : 'private.ws_ownership(relation_name,resource_id,sector_id)'} VALUES(${unowned ? '' : "'alert_logs',"}'${id(100 + i)}','${sector}');`);
  }
  const rowsBefore = await scalar('SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.alert_logs a');
  const policiesBefore = await policyState();
  const viewBefore = await scalar("SELECT pg_get_viewdef('sector_workspace.alert_logs'::regclass)");
  const baseline = [];
  for (const scenario of scenarios) baseline.push(await snapshot(...scenario));
  eq(baseline[3].visible, [100, 101, 104, 106, 107].map(id));
  eq(baseline[5], { denied: '42501' });
  eq(baseline[9].visible, []);
  eq(baseline[10], { denied: '42501' });
  eq(baseline[11], { denied: '42501' });
  await db.exec(patch);
  for (let i = 0; i < scenarios.length; i++) eq(await snapshot(...scenarios[i]), baseline[i]);
  const optimized = await policyState();
  eq(optimized.filter(p => p.name !== 'alert_logs_scoped_read'), policiesBefore.filter(p => p.name !== 'alert_logs_scoped_read'));
  eq(await scalar("SELECT pg_get_viewdef('sector_workspace.alert_logs'::regclass)"), viewBefore);
  await db.exec(patch); eq(await policyState(), optimized);
  eq(await scalar("SELECT prosecdef FROM pg_proc WHERE oid='public.get_mes_dashboard_alerts_v1(jsonb)'::regprocedure"), false);
  await actor(QUALITY, A); await assert.rejects(db.query('SELECT * FROM private.mes_alert_read_scope_rollback_v1'), /permission denied/); checks++; await db.exec('RESET ROLE');
  // The legacy branch is intentionally unchanged while sector enforcement is disabled.
  await db.exec('UPDATE private.sector_access_control SET enforced=false');
  const legacyOptimized = await snapshot(QUALITY, A);
  eq(legacyOptimized.visible, [id(106)]);
  await db.exec(rollback); eq(await snapshot(QUALITY, A), legacyOptimized);
  await db.exec('UPDATE private.sector_access_control SET enforced=true');
  eq(await policyState(), policiesBefore);
  for (let i = 0; i < scenarios.length; i++) eq(await snapshot(...scenarios[i]), baseline[i]);
  await db.exec(rollback); eq(await policyState(), policiesBefore);
  // A dependency/source drift must fail before any policy change.
  await db.exec("CREATE OR REPLACE FUNCTION private.sector_readable_cell_keys() RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='pg_catalog' AS $$ SELECT 'changed'::text $$");
  await assert.rejects(db.exec(patch), /MES_ALERT_READ_HELPER_CHANGED/); checks++; await db.exec('ROLLBACK');
  eq(await policyState(), policiesBefore);
  eq(await scalar('SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.alert_logs a'), rowsBefore);
  console.log(JSON.stringify({ passed: true, checks, scenarios: scenarios.length, engine: 'isolated PostgreSQL/PGlite', productionMutations: 0 }));
} catch (error) { console.error(JSON.stringify({ passed: false, checks, message: error.message, code: error.code, where: error.where })); process.exitCode = 1; }
finally { await db.close(); }
