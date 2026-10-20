import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const scalar = async sql => Object.values((await db.query(sql)).rows[0])[0];
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const quote = value => `'${String(value).replaceAll("'", "''")}'`;
const A = uuid(1), B = uuid(2), QUALITY = uuid(11), NO_PERMISSION = uuid(12);
const L1 = uuid(21), L2 = uuid(22), FOREIGN = uuid(23), BATCH = uuid(24);
const P1 = uuid(31), P2 = uuid(32), P3 = uuid(33), P4 = uuid(34), P5 = uuid(35);
const patch = await read('../../supabase/migrations/20261020155346_mes_alert_client_lot_context.sql');
const rollback = await read('../../supabase/rollbacks/20261020155346_mes_alert_client_lot_context.sql');
let checks = 0;
const eq = (a, b) => { assert.deepEqual(a, b); checks++; };
async function actor(profile = QUALITY, sector = A, role = 'authenticated') {
  await db.exec(`RESET ROLE;SELECT set_config('request.jwt.claim.sub',${quote(profile || '')},false),set_config('request.jwt.claim.role',${quote(role)},false),set_config('request.headers',${quote(sector ? JSON.stringify({ 'x-client-info': `acprod-workspace/1/${sector}` }) : '{}')},false);SET ROLE ${role}`);
}
const list = async filters => (await db.query(`SELECT * FROM public.get_mes_dashboard_alerts_v1(${quote(JSON.stringify(filters))}::jsonb) ORDER BY id`)).rows;
const summary = filters => scalar(`SELECT public.get_mes_dashboard_summary_v1(${quote(JSON.stringify(filters))}::jsonb)`);
try {
  for (const file of ['read-scope-schema.sql', 'read-scope-runtime-functions.sql', 'read-scope-runtime-views.sql', 'read-scope-policies.sql', 'dashboard-runtime-functions.sql']) await db.exec(await read(`./fixtures/${file}`));
  await db.exec(`REVOKE ALL ON FUNCTION public.get_mes_dashboard_alerts_v1(jsonb),public.get_mes_dashboard_summary_v1(jsonb) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.get_mes_dashboard_alerts_v1(jsonb),public.get_mes_dashboard_summary_v1(jsonb) TO authenticated;
    INSERT INTO public.sectors VALUES('${A}',true),('${B}',true);
    INSERT INTO public.profiles VALUES('${QUALITY}','quality_manager',true,'{"view_mes_alerts":true}'),('${NO_PERMISSION}','operator',true,'{}');
    INSERT INTO public.sector_profiles VALUES('${QUALITY}','${A}'),('${NO_PERMISSION}','${A}');
    INSERT INTO public.cells VALUES('${uuid(41)}','Corte',true);INSERT INTO public.sector_cells VALUES('${uuid(41)}','${A}'),('${uuid(41)}','${B}');
    INSERT INTO public.promob_import_batches VALUES('${BATCH}','900');
    INSERT INTO public.production_lots VALUES('${L1}','100','100',NULL,'CLIENT A','${BATCH}','${A}'),('${L2}','200','200','900','CLIENT B','${BATCH}','${A}'),('${FOREIGN}','300','300','900','FOREIGN CLIENT','${BATCH}','${B}');
    INSERT INTO public.production_pieces VALUES('${P1}','${L1}','${A}'),('${P2}','${L1}','${A}'),('${P3}','${L1}','${A}'),('${P4}','${L2}','${A}'),('${P5}','${FOREIGN}','${B}');`);
  const metadata = [
    { type: 'group', client_lot_id: L2, client_lot_code: '200', order_number: '200', customer_name: 'CLIENT B', general_lot_code: '900', piece_ids: [P1, P4, P5, P1], piece_count: 99 },
    { type: 'group', lot_id: L1, general_lot_code: '900', piece_ids: [P2], piece_count: 1 },
    { type: 'scalar', piece_id: P3, piece_count: 7 },
    { type: 'group', client_lot_id: L2, general_lot_code: '900', piece_ids: [P4], piece_count: 1 },
    { type: 'group', client_lot_id: FOREIGN, general_lot_code: '900', piece_ids: [P5], piece_count: 1 },
    { type: 'legacy', lot_id: L1, piece_id: P4, piece_uid: 'OTHER-ORDER', traceability_code: 'OTHER-ORDER', original_piece_id: P5 },
    { type: 'general', piece_count: 20 },
    { type: 'malformed', lot_id: L1, piece_ids: { invalid: true }, piece_count: 50 },
  ];
  for (let i = 0; i < metadata.length; i++) await db.exec(`INSERT INTO public.alert_logs(id,cell,resolved,severity,message,metadata,triggered_at,created_at) VALUES('${uuid(100 + i)}','Corte',false,'warning','Original general message',${quote(JSON.stringify(metadata[i]))},'2026-10-20T10:00Z','2026-10-20T10:00Z');INSERT INTO private.ws_ownership VALUES('alert_logs','${uuid(100 + i)}','${i === 4 ? B : A}');`);
  const rowsBefore = await scalar('SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.alert_logs a');
  const definitionBefore = await scalar("SELECT pg_get_functiondef('public.get_mes_dashboard_alerts_v1(jsonb)'::regprocedure)");
  const summaryBefore = await scalar("SELECT pg_get_functiondef('public.get_mes_dashboard_summary_v1(jsonb)'::regprocedure)");
  await actor();
  const filters = [{}, { resolved: false }, { cell: 'Corte', severity: 'warning' }, { type: 'group' }, { day: '2026-10-20' }, { search: 'general' }];
  const baseline = [];
  for (const f of filters) baseline.push(await list(f));
  await db.exec('RESET ROLE');
  await db.exec(patch);
  await actor();
  for (let i = 0; i < filters.length; i++) eq(await list(filters[i]), baseline[i]);
  const context = { client_lot_id: L1, lot: '900' };
  const scoped = await list(context);
  eq(scoped.map(a => a.id), [100, 101, 102, 105, 107].map(uuid));
  eq(scoped.map(a => a.metadata.piece_count), [1, 1, 1, 0, 0]);
  eq(scoped[0].metadata.piece_ids, [P1]);
  eq(scoped[0].metadata.customer_name, 'CLIENT A');
  eq(scoped[0].metadata.client_lot_code, '100');
  eq(scoped[0].metadata.order_number, '100');
  eq(scoped[0].metadata.general_lot_code, '900');
  eq(scoped.every(a => a.metadata.context_scoped && a.metadata.context_client_lot_id === L1), true);
  eq(scoped.every(a => a.message === 'Original general message'), true);
  eq(scoped[3].metadata.piece_id, undefined); eq(scoped[3].metadata.original_piece_id, undefined);
  eq(scoped[3].metadata.piece_uid, undefined); eq(scoped[3].metadata.traceability_code, undefined);
  eq((await summary(context)).groups.reduce((sum, g) => sum + g.metadata.piece_count, 0), 3);
  eq((await list({ lot: '900' })).some(a => a.id === uuid(102)), true); // Missing metadata code follows authorized piece -> lot -> batch.
  eq(await list({ client_lot_id: FOREIGN, lot: '900' }), []);
  eq(await list({ client_lot_id: L1, lot: 'wrong' }), []);
  for (const invalid of ['', null, 'invalid', uuid(999)]) eq(await list({ client_lot_id: invalid }), []);
  await actor(NO_PERMISSION); eq(await list(context), []);
  await actor(QUALITY, B); await assert.rejects(list(context), /WORKSPACE_ACCESS_DENIED/); checks++;
  await actor(null, null, 'anon'); await assert.rejects(list(context), /permission denied/); checks++;
  await db.exec('RESET ROLE');
  eq(await scalar("SELECT prosecdef FROM pg_proc WHERE oid='public.get_mes_dashboard_alerts_v1(jsonb)'::regprocedure"), false);
  eq(await scalar("SELECT pg_get_functiondef('public.get_mes_dashboard_summary_v1(jsonb)'::regprocedure)"), summaryBefore);
  const definitionAfter = await scalar("SELECT pg_get_functiondef('public.get_mes_dashboard_alerts_v1(jsonb)'::regprocedure)");
  await db.exec(patch); eq(await scalar("SELECT pg_get_functiondef('public.get_mes_dashboard_alerts_v1(jsonb)'::regprocedure)"), definitionAfter);
  await db.exec(rollback); eq(await scalar("SELECT pg_get_functiondef('public.get_mes_dashboard_alerts_v1(jsonb)'::regprocedure)"), definitionBefore);
  await db.exec(rollback); eq(await scalar("SELECT pg_get_functiondef('public.get_mes_dashboard_alerts_v1(jsonb)'::regprocedure)"), definitionBefore);
  eq(await scalar('SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM public.alert_logs a'), rowsBefore);
  console.log(JSON.stringify({ passed: true, checks, engine: 'isolated PostgreSQL/PGlite', productionMutations: 0 }));
} catch (error) { console.error(JSON.stringify({ passed: false, checks, message: error.message, code: error.code, where: error.where, position: error.position })); process.exitCode = 1; }
finally { await db.close(); }
