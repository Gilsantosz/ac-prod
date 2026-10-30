import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Real PostgreSQL fixtures and the actual guarded migration, without a remote
// connection, credentials, production files or business mutations.
const root = new URL('../../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const migrationPath = 'supabase/migrations/20261030183708_external_packaging_planner_memoization.sql';
const rollbackPath = migrationPath.replace('/migrations/', '/rollbacks/');
const safeupdateMigrationPath = 'supabase/migrations/20261030195103_external_packaging_preview_safeupdate_scope.sql';
const safeupdateRollbackPath = safeupdateMigrationPath.replace('/migrations/', '/rollbacks/');
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ACTOR = id(900), DENIED = id(901), LSM = id(1), CS = id(2), BATCH = id(101), ORDER = id(1101), LOT = id(2101);
const pieces = [0, 1, 2, 3].map(n => ({ id: id(301 + n), code: `001017000000750000${n}00000002`, machining: `MACHINING-${n}` }));
const mapping = { lot: 0, order: 1, identifier: 2, machining: 3, quantity: 5 };
const csv = codes => ['Lote\tPedido\tCódigo de barras\tItem\tDescrição\tQuantidade', ...codes.map(code => `TEST-15924\tTEST-146377\t${code}\t\tPECA SINTETICA\t1`)].join('\r\n');
let checks = 0;
const same = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks += 1; };
const scalar = async (sql, args = []) => (await db.query(sql, args)).rows[0]?.value;
const metadata = () => scalar("SELECT to_jsonb(p)-'prosrc' AS value FROM pg_proc p WHERE oid='private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure");
const state = () => scalar(`SELECT jsonb_build_object(
 'pieces',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.production_pieces p),
 'replacements',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.replacement_orders r),
 'nonconformities',(SELECT jsonb_agg(to_jsonb(q) ORDER BY id) FROM public.quality_nonconformities q),
 'imports',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM private.external_packaging_imports i),
 'decisions',(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM private.external_packaging_decisions d),
 'readings',(SELECT count(*) FROM public.production_stage_readings),
 'entries',(SELECT count(*) FROM public.production_entries)) AS value`);
const context = (actor = ACTOR, sector = LSM) => db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('test.sector',$2,false),set_config('request.headers',$3,false)", [actor || '', sector || '', JSON.stringify({ 'x-client-info': `acprod-workspace/1/${sector}` })]);
const plan = (text = csv([pieces[0].code]), columns = mapping) => scalar('SELECT private.external_packaging_plan($1,$2,$3) AS value', [BATCH, Buffer.from(text, 'utf8'), JSON.stringify(columns)]);

async function setup() {
  const fixture = name => read(`tests/external-reconciliation/fixtures/${name}.sql`);
  await db.exec(await fixture('schema'));
  await db.exec(`CREATE TABLE private.test_hidden_lots(profile_id uuid,lot_id uuid);
    CREATE FUNCTION public.current_profile_readable_lot_ids() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
      SELECT id FROM sector_workspace.production_lots WHERE NOT EXISTS(
        SELECT 1 FROM private.test_hidden_lots h WHERE h.profile_id=auth.uid() AND h.lot_id=production_lots.id) $$`);
  for (const name of ['normalize_route_step_code', 'enforce_piece_route_state', 'sync_pcp_batch_progress_from_piece',
    'request_piece_replacement_impl', 'request_piece_replacement', 'production_piece_accounting_for_scope',
    'replacement_approval_guard', 'validar_fluxo_da_peca', 'calcular_integridade_do_lote_impl', 'get_collection_route_stage_metrics']) {
    await db.exec(await fixture(name));
  }
  // Historical release guards require order_scope before close_replacements,
  // as in the existing external-reconciliation/database.mjs harness.
  for (const name of [
    '20261017202241_external_packaging_missing_list.sql',
    '20261017202313_external_packaging_operational_metrics.sql',
    '20261017202628_external_packaging_draft_privacy.sql',
    '20261018044039_external_packaging_optional_barcode.sql',
    '20261018044057_external_packaging_group_history.sql',
    '20261018050929_external_packaging_missing_selection.sql',
    '20261018234500_external_packaging_self_service.sql',
    '20261018235500_external_packaging_request_indexes.sql',
    '20261018235900_external_packaging_bulk_resolution.sql',
    '20261019000100_external_packaging_reuse_revalidation.sql',
    '20261019040000_external_packaging_order_scope.sql',
    '20261019041000_external_packaging_operational_access.sql',
    '20261019042000_external_packaging_operational_scope.sql',
    '20261019030639_external_packaging_close_replacements.sql',
  ]) await db.exec(await read(`supabase/migrations/${name}`));
  same(await scalar("SELECT md5(pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure)) AS value"), '215fe38e5ea72e866ec66c994942e883', 'fixture reproduces the exact affected production planner');
  await db.query('INSERT INTO public.sectors(id,name) VALUES($1,\'LSM\'),($2,\'CS\')', [LSM, CS]);
  await db.query('INSERT INTO auth.users(id) VALUES($1),($2)', [ACTOR, DENIED]);
  await db.query("INSERT INTO public.profiles(id,role,active,permissions) VALUES($1,'manager',true,'{\"view_order_consultation\":true,\"manage_external_packaging\":true}'),($2,'viewer',true,'{\"view_order_consultation\":true,\"manage_external_packaging\":false}')", [ACTOR, DENIED]);
  await db.query('INSERT INTO private.test_sector_grants(profile_id,sector_id) VALUES($1,$2),($3,$2)', [ACTOR, LSM, DENIED]);
  await db.query("INSERT INTO public.production_orders(id,order_code,order_number,status) VALUES($1,'TEST-146377','TEST-146377','in_production')", [ORDER]);
  await db.query("INSERT INTO public.promob_import_batches(id,general_lot_code,status) VALUES($1,'TEST-15924','completed')", [BATCH]);
  await db.query("INSERT INTO public.production_lots(id,order_id,production_order_id,lot_code,general_lot_code,status,pcp_import_batch_id) VALUES($1,$2,$2,'TEST-15924','TEST-15924','in_progress',$3)", [LOT, ORDER, BATCH]);
  for (const [relation, resource] of [['production_orders', ORDER], ['production_lots', LOT], ['promob_import_batches', BATCH]]) {
    await db.query('INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES($1,$2,$3)', [relation, resource, LSM]);
  }
  await db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES('replacement_orders',$1,$2)", [id(700), LSM]);
  for (const piece of pieces) {
    await db.query(`INSERT INTO public.production_pieces(id,piece_uid,traceability_code,piece_code,piece_name,lot_id,production_order_id,pcp_import_batch_id,lot_code,order_number,route_steps,completed_steps,status,current_stage,is_active,requires_cut,requires_edge,requires_packaging)
      VALUES($1,$2,$2,$3,'PECA SINTETICA',$4,$5,$6,'TEST-15924','TEST-146377',ARRAY['cut','edge','packaging','shipping'],'{}','planned','cut',true,true,true,true)`, [piece.id, piece.code, piece.machining, LOT, ORDER, BATCH]);
    await db.query("INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES('production_pieces',$1,$2)", [piece.id, LSM]);
  }
  await context();
}

async function reset() {
  await context();
  await db.exec(`DELETE FROM public.replacement_orders; DELETE FROM public.quality_nonconformities; DELETE FROM public.routing_steps;
    INSERT INTO public.routing_steps(code,name,sequence,active,created_at) VALUES
      ('cut','Corte',1,true,'2026-01-01'),('edge','Bordo',2,true,'2026-01-01'),
      ('packaging','Embalagem',3,NULL,'2026-01-01'),('shipping','Despacho',4,true,'2026-01-01'),
      ('old-box','Embalagem desativada',0,false,'2026-01-01');
    UPDATE public.production_pieces SET route_steps=ARRAY['cut','edge','packaging','shipping'],completed_steps='{}',
      status='planned',packaging_status='pending',is_blocked=false,is_active=true,quantity=1;
    UPDATE public.production_lots SET status='in_progress'; UPDATE public.production_orders SET status='in_production';`);
}

const scenarios = [
  { name: 'ordinary physical missing and complement', change: async () => {}, canApply: true },
  { name: 'trimmed names and aliases with active-null canonical step', change: () => db.query("UPDATE public.production_pieces SET route_steps=ARRAY[' CORTE ',' bordo ',' EMBALAGEM ','Despacho'] WHERE id=$1", [pieces[1].id]), canApply: true },
  { name: 'blank and null raw route elements retain ordinality', change: () => db.query("UPDATE public.production_pieces SET route_steps=ARRAY['cut',NULL,'',' embalagem ','shipping'] WHERE id=$1", [pieces[1].id]), canApply: true },
  { name: 'last repeated packaging position defines the prefix', change: () => db.query("UPDATE public.production_pieces SET route_steps=ARRAY['cut','packaging','edge',' EMBALAGEM ','shipping'] WHERE id=$1", [pieces[1].id]), canApply: true },
  { name: 'shipping before packaging remains a conflict', change: () => db.query("UPDATE public.production_pieces SET route_steps=ARRAY['cut','Despacho','Embalagem'] WHERE id=$1", [pieces[1].id]), canApply: false },
  { name: 'inactive alias cannot provide a packaging stage', change: () => db.query("UPDATE public.production_pieces SET route_steps=ARRAY['cut','Embalagem desativada','shipping'] WHERE id=$1", [pieces[1].id]), canApply: false },
  { name: 'already packed missing piece remains blocked', change: () => db.query("UPDATE public.production_pieces SET status='packed',packaging_status='packed' WHERE id=$1", [pieces[0].id]), canApply: false },
  { name: 'completed packaging name alias remains blocked', change: () => db.query("UPDATE public.production_pieces SET completed_steps=ARRAY[' EMBALAGEM '] WHERE id=$1", [pieces[0].id]), canApply: false },
  { name: 'blocked piece remains a conflict', change: () => db.query('UPDATE public.production_pieces SET is_blocked=true WHERE id=$1', [pieces[1].id]), canApply: false },
  { name: 'grouped physical quantity remains a conflict', change: () => db.query('UPDATE public.production_pieces SET quantity=2 WHERE id=$1', [pieces[1].id]), canApply: false },
  { name: 'closed lot remains a conflict', change: () => db.query("UPDATE public.production_lots SET status='closed' WHERE id=$1", [LOT]), canApply: false },
  { name: 'canonical code-name precedence is preserved', change: () => db.exec("INSERT INTO public.routing_steps(code,name,sequence,active,created_at) VALUES('different-stage','packaging',0,true,'2025-01-01')"), canApply: false },
  { name: 'equal-sequence aliases honor creation order', change: () => db.exec("INSERT INTO public.routing_steps(code,name,sequence,active,created_at) VALUES('older-stage','packaging',3,true,'2025-01-01')"), canApply: false },
  { name: 'open nonconformity still blocks completion', change: () => db.query("INSERT INTO public.quality_nonconformities(id,piece_id,status,created_at,updated_at,detected_at,opened_at) VALUES($1,$2,'open','2026-01-01','2026-01-01','2026-01-01','2026-01-01')", [id(701), pieces[1].id]), canApply: false },
  { name: 'replacement closure snapshot keeps its exact physical identity', change: () => db.query("INSERT INTO public.replacement_orders(id,original_piece_id,lot_id,production_order_id,reason,status,created_at,updated_at) VALUES($1,$2,$3,$4,'SYNTHETIC DEFECT','requested','2026-01-01','2026-01-01')", [id(700), pieces[1].id, LOT, ORDER]), canApply: true,
    expect: result => same(result.summary.replacement_completion_count, 1, 'one actual replacement is retained in the closure snapshot') },
  { name: 'header-only zero missing list retains complete complement', change: async () => {}, text: csv([]), canApply: true },
  { name: 'finished product remains external to physical PCP', change: async () => {},
    text: 'Lote\tPedido\tCliente\tItem\tDescrição\tQuantidade\r\nTEST-15924\tTEST-146377\tCLIENTE SINTETICO\tFINISHED-SYNTHETIC\tPORTA MONTADA\t2',
    mapping: { lot: 0, order: 1, identifier: -1, machining: 3, description: 4, customer: 2, quantity: 5 }, canApply: true },
];

try {
  await setup();
  const originalDefinition = await scalar("SELECT pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure) AS value");
  const originalMetadata = await metadata();
  const baseline = new Map();
  for (const scenario of scenarios) {
    await reset(); await scenario.change();
    const before = await state();
    const result = await plan(scenario.text, scenario.mapping);
    same(result.summary.can_apply, scenario.canApply, `${scenario.name}: baseline domain guard`);
    if (scenario.expect) scenario.expect(result);
    same(await state(), before, `${scenario.name}: planning creates no business facts`);
    baseline.set(scenario.name, result);
  }
  const migration = await read(migrationPath);
  assert.ok(migration.trim(), 'actual migration must exist before running this test');
  await db.exec(migration);
  same(await metadata(), originalMetadata, 'migration preserves planner OID, ACL, owner, volatility, definer and fixed search path');
  const memoizedDefinition = await scalar("SELECT pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure) AS value");
  const safeupdateMigration = await read(safeupdateMigrationPath);
  assert.ok(safeupdateMigration.trim(), 'actual safeupdate hotfix must exist before running this test');
  await db.exec(safeupdateMigration);
  same(await metadata(), originalMetadata, 'safeupdate hotfix preserves the same private function metadata');
  const scopedDefinition = await scalar("SELECT pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure) AS value");
  const populationUpdate = scopedDefinition.match(/update\s+pg_temp\.external_packaging_population\s+p\s+set[\s\S]*?;/i)?.[0];
  // PGlite does not load the native safeupdate hook. The native backend test
  // covers that behavior; this guards the particular scope lost in this regression.
  assert.ok(populationUpdate, 'the population memoization update is present'); checks += 1;
  assert.match(populationUpdate, /where\s+p\.before_state\s*->>\s*'pcp_import_batch_id'\s*=\s*p_batch_id\s*::\s*text\s*;/i); checks += 1;
  for (const scenario of scenarios) {
    await reset(); await scenario.change();
    const before = await state();
    const result = await plan(scenario.text, scenario.mapping);
    same(result, baseline.get(scenario.name), `${scenario.name}: entire JSON, summary, raw routes and fingerprint stay identical`);
    same(await state(), before, `${scenario.name}: optimized planning creates no business facts`);
  }
  await reset();
  await context(DENIED); await assert.rejects(plan(), error => error.code === '42501'); checks += 1;
  await context(ACTOR, CS); await assert.rejects(plan(), error => error.code === '42501'); checks += 1;
  await context(null); await assert.rejects(plan(), error => error.code === '42501'); checks += 1;
  await context();
  same(await scalar("SELECT has_function_privilege('anon','private.external_packaging_plan(uuid,bytea,jsonb)','EXECUTE') AS value"), false, 'anonymous access stays denied');
  same(await scalar("SELECT has_function_privilege('authenticated','private.external_packaging_plan(uuid,bytea,jsonb)','EXECUTE') AS value"), false, 'private planner stays unavailable through direct authenticated execution');
  const safeupdateRollback = await read(safeupdateRollbackPath);
  await db.exec(safeupdateRollback);
  same(await scalar("SELECT pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure) AS value"), memoizedDefinition, 'safeupdate rollback restores the exact memoized definition');
  same(await metadata(), originalMetadata, 'safeupdate rollback preserves the private execution boundary');
  const rollback = await read(rollbackPath);
  await db.exec(rollback);
  same(await scalar("SELECT pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure) AS value"), originalDefinition, 'rollback restores the exact original function definition');
  same(await metadata(), originalMetadata, 'rollback preserves the same private identity and execution boundary');

  await db.exec('GRANT EXECUTE ON FUNCTION private.external_packaging_plan(uuid,bytea,jsonb) TO anon');
  const driftedMetadata = await metadata();
  await assert.rejects(db.exec(migration), /DRIFT/); checks += 1;
  await db.exec('ROLLBACK');
  same(await metadata(), driftedMetadata, 'refused migration does not silently change unexpected permissions');
  await db.exec('REVOKE EXECUTE ON FUNCTION private.external_packaging_plan(uuid,bytea,jsonb) FROM anon');
  same(await metadata(), originalMetadata, 'private ACL is restored in the isolated fixture');
  const driftedDefinition = originalDefinition.replace('\nbegin\n', '\nbegin\n -- isolated source drift\n');
  assert.notEqual(driftedDefinition, originalDefinition);
  await db.exec(driftedDefinition);
  const beforeRefusedUpgrade = await state();
  await assert.rejects(db.exec(migration), /SOURCE_DRIFT/); checks += 1;
  await db.exec('ROLLBACK');
  same(await scalar("SELECT pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure) AS value"), driftedDefinition, 'refused migration leaves an unreviewed function untouched');
  same(await state(), beforeRefusedUpgrade, 'refused upgrade changes no production facts, imports or audit decisions');
  await db.exec(originalDefinition);
  console.log(JSON.stringify({ passed: true, checks, scenarios: scenarios.length, isolatedPostgreSQL: true, productionMutations: 0, migrationPath, safeupdateMigrationPath }));
} catch (error) {
  await db.exec('ROLLBACK');
  console.error(JSON.stringify({ passed: false, checks, error: error.message, code: error.code, where: error.where, detail: error.detail }));
  process.exitCode = 1;
} finally { await db.close(); }
