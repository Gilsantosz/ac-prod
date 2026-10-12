import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { testSourceOperators } from './source-operators.mjs';

// Synthetic only. Also export the suite for the isolated PostgreSQL runner.
export async function testPlanningControls(db, context) {
  await testSourceOperators(db, context);
  const { uid, lsm, cs, rh, tech } = context;
  let checks = 0, sequence = 95000;
  const equal = (a, b) => { assert.deepEqual(a, b); checks++; };
  const denied = async (fn, re) => { await assert.rejects(fn, re); checks++; };
  const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
  const scope = async (sector = lsm, actor = rh) => {
    await db.exec('RESET ROLE');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)",
      [actor, JSON.stringify({ 'x-client-info': `acprod-workspace/1/${sector}` })]);
    await db.exec('SET ROLE authenticated');
  };
  const command = (entity, payload, revision = 0, rid = uid(++sequence)) => scalar(
    'SELECT public.hr_command_v1($1,$2,\'save\',$3,$4)', [rid, entity, JSON.stringify(payload), revision]);
  await db.exec('RESET ROLE');
  const original = {
    capacity: [{ source_index: 1, celula: 'Corte', turno: '1', equipeideal: 10, equipeminima: 8, equipemaxima: 12,
      horasliquidasmes: 176, produtividadepadraounidh: 18, oee: 0.85, capacidademensalunid: 26928 }],
    demand: [{ source_index: 1, celula: 'Corte', turno: '1', ano: 2026, mes: 'Outubro', demandaconfirmada: 22000 }],
    scenarios: [{ source_index: 1, cenario: 'Synthetic alternative', ano: 2026, mes: 'Outubro', celula: 'Corte', turno: '1', disponiveisbase: 10 }],
    routes: [{ source_index: 1, produto: 'Synthetic product', operacao: 'Corte', celula: 'Corte', tempopadraominunid: 2 }],
    costs: [{ source_index: 1, celula: 'Corte', customediorh: 18, adicionalhe: 0.5 }],
    parameters: [{ source_index: 1, parametro: 'Synthetic parameter', valor: 2, observacao: 'Synthetic' }],
    motor: [{ source_index: 1, capacidadenormal: 26928 }],
  };
  await db.query('UPDATE private.hr_source_workbooks SET normalized=normalized||$1', [JSON.stringify(original)]);
  const preserved = await scalar("SELECT jsonb_build_object('normalized',normalized,'archive',archive,'sha256',sha256,'confirmed_at',confirmed_at,'confirmed_by',confirmed_by) FROM private.hr_source_workbooks");
  await db.exec(await readFile(new URL('../../supabase/migrations/20261012170013_people_industrial_planning_controls.sql', import.meta.url), 'utf8'));
  equal(await scalar("SELECT has_function_privilege('anon','public.update_hr_lsm_planning_v1(uuid,uuid,integer,text,integer,jsonb,boolean)','EXECUTE')"), false);
  equal(await scalar("SELECT has_function_privilege('authenticated','private.hr_lsm_effective(jsonb,jsonb,boolean)','EXECUTE')"), false);
  equal(await scalar("SELECT prosecdef FROM pg_proc WHERE oid='public.update_hr_lsm_planning_v1(uuid,uuid,integer,text,integer,jsonb,boolean)'::regprocedure"), false);
  equal(await scalar("SELECT has_table_privilege('authenticated','private.hr_source_workbooks','UPDATE')"), false);
  await scope();
  const get = () => scalar('SELECT public.get_hr_lsm_source_v1(false)');
  const workspace = () => scalar("SELECT public.get_hr_workspace_v1('2026-10-01','2026-10-31')");
  let source = await get();
  const workbookId = source.id;
  const update = (category, index, patch, active = null, revision = source.revision, rid = uid(++sequence)) => scalar(
    'SELECT public.update_hr_lsm_planning_v1($1,$2,$3,$4,$5,$6,$7)', [rid, workbookId, revision, category, index, JSON.stringify(patch), active]);
  equal(source.planning_controls_enabled, true); equal((await workspace()).config.planning_controls_enabled, true);
  equal(source.planning_active, true); equal(source.planning_overrides, {}); equal(source.original_rows, {});
  equal(source.data.capacity[0].active, true); equal(source.data.motor, original.motor);
  equal(source.data.capacity[0].goal_distribution, 'collective');
  equal(source.archive, null); equal(source.original_data, undefined);
  const initialWorkspaceRevision = (await workspace()).revision;
  const receiptId = uid(++sequence), initialSourceRevision = source.revision;
  const patch = { active: false, cell_id: uid(10), metric_unit: 'pieces', equipeideal: 11, valid_from: '2026-10-01', valid_until: '2026-12-31' };
  const edited = await update('capacity', 1, patch, null, initialSourceRevision, receiptId);
  equal(edited.entity, 'source_workbook'); equal(edited.record.revision, initialSourceRevision + 1);
  equal(edited.revision, initialWorkspaceRevision + 1); equal(edited.record.data, undefined);
  equal(await update('capacity', 1, patch, null, initialSourceRevision, receiptId), edited);
  source = await get();
  equal(source.data.capacity[0].equipeideal, 11); equal(source.data.capacity[0].active, false);
  equal(source.data.capacity[0].planning_active, false); equal(source.original_rows, { capacity: { 1: original.capacity[0] } });
  await denied(() => update('capacity', 1, { active: true }, null, initialSourceRevision), /HR_STALE_REVISION/);
  await denied(() => update('capacity', 1, { equipeideal: 12 }, null, initialSourceRevision, receiptId), /HR_IDEMPOTENCY_CONFLICT/);
  await denied(() => update('motor', 1, { active: false }), /HR_INVALID_PLANNING_PATCH/);
  await denied(() => update('employees', 1, { active: false }), /HR_INVALID_PLANNING_PATCH/);
  await denied(() => update('capacity', 1, { source_index: 2 }), /HR_FORBIDDEN_FIELD/);
  await denied(() => update('demand', 1, { produzido: 500 }), /HR_FORBIDDEN_FIELD/);
  await denied(() => update('scenarios', 1, { capacidadecenario: 999 }), /HR_FORBIDDEN_FIELD/);
  await denied(() => update('costs', 1, { matriculaopcional: 'identity' }), /HR_FORBIDDEN_FIELD/);
  await denied(() => update('capacity', 999, { active: false }), /HR_SOURCE_ROW_NOT_FOUND/);
  await denied(() => update('capacity', 1, { active: 'false' }), /HR_INVALID_PLANNING_VALUE/);
  await denied(() => update('capacity', 1, { active: null }), /HR_INVALID_PLANNING_VALUE/);
  await denied(() => update('capacity', 1, { oee: 1.1 }), /HR_INVALID_PLANNING_VALUE/);
  await denied(() => update('capacity', 1, { equipeideal: 4.5 }), /HR_INVALID_PLANNING_VALUE/);
  await denied(() => update('capacity', 1, { equipeideal: 7 }), /HR_INVALID_PLANNING_STAFF/);
  await denied(() => update('capacity', 1, { equipemaxima: 10 }), /HR_INVALID_PLANNING_STAFF/);
  await denied(() => update('capacity', 1, { horasliquidasmes: '176' }), /HR_INVALID_PLANNING_VALUE/);
  await denied(() => update('capacity', 1, { valid_until: '2026-09-30' }), /HR_INVALID_PLANNING_WINDOW/);
  await denied(() => update('capacity', 1, { valid_until: '2026-02-30' }), /date\/time field value out of range|HR_INVALID_PLANNING_VALUE/);
  await denied(() => update('capacity', 1, { cell_id: uid(11) }), /HR_CELL_OUTSIDE_SCOPE/);
  await denied(() => update('capacity', 1, { metric_unit: 'kg' }), /HR_INVALID_PLANNING_VALUE/);
  await denied(() => update('capacity', 1, { production_basis: 'individual_result' }), /HR_INVALID_PLANNING_VALUE/);
  await denied(() => update('capacity', 1, { production_basis: 'team' }), /HR_TEAM_REFERENCE_REQUIRED/);
  await denied(() => update('capacity', 1, { reference_team_size: 0 }), /HR_INVALID_PLANNING_VALUE/);
  await denied(() => update('capacity', 1, { reference_team_size: 9.5 }), /HR_INVALID_PLANNING_VALUE/);
  await denied(() => update('capacity', 1, { team_rate_per_hour: -1 }), /HR_INVALID_PLANNING_VALUE/);
  await denied(() => update('capacity', 1, { goal_distribution: 'divide_produced' }), /HR_INVALID_PLANNING_VALUE/);
  await denied(() => update('capacity', 1, { goal_distribution: null }), /HR_INVALID_PLANNING_VALUE/);
  await scope(cs); await denied(() => update('capacity', 1, { active: true }), /HR_RESOURCE_OUTSIDE_SECTOR/);
  await scope(lsm, tech); await denied(() => update('capacity', 1, { active: true }), /HR_COMMAND_DENIED/);
  equal((await get()).available, false);
  await scope();
  await update(null, null, {}, false); source = await get();
  equal(source.planning_active, false); equal(source.data.demand[0].planning_active, false);
  await update(null, null, {}, true); source = await get();
  equal(source.planning_active, true); equal(source.data.capacity[0].active, false);
  equal(source.data.capacity[0].planning_active, false); equal(source.data.demand[0].planning_active, true);
  await update('capacity', 1, { active: true, equipeideal: null, valid_until: null, metric_unit: 'peças' }); source = await get();
  equal(source.data.capacity[0].equipeideal, 10); equal(source.data.capacity[0].valid_until, undefined);
  equal(source.data.capacity[0].planning_active, true); equal(source.data.capacity[0].metric_unit, 'pieces');
  await update('capacity', 1, { production_basis: 'team', reference_team_size: 9, team_rate_per_hour: 162 }); source = await get();
  equal(source.data.capacity[0].production_basis, 'team'); equal(source.data.capacity[0].reference_team_size, 9);
  equal(source.data.capacity[0].team_rate_per_hour, 162); equal(source.data.capacity[0].produtividadepadraounidh, 18);
  equal(source.original_rows.capacity[1].production_basis, undefined);
  await denied(() => update('capacity', 1, { team_rate_per_hour: null }), /HR_TEAM_REFERENCE_REQUIRED/);
  await update('capacity', 1, { goal_distribution: 'equal' }); source = await get();
  equal(source.data.capacity[0].goal_distribution, 'equal');
  equal(source.original_rows.capacity[1].goal_distribution, undefined);
  for (const [category, patch] of Object.entries({ demand: { demandaconfirmada: 23000, fonte: 'Synthetic edited source' },
    scenarios: { cenario: 'Synthetic revised hypothesis', ano: 2027, mes: 'Janeiro', disponiveisbase: 9, temporarios: 1 },
    routes: { operacao: 'Corte', tempopadraominunid: 3, observacao: '=FORMULA_IS_INERT' }, costs: { customediorh: 20 }, parameters: { valor: '=FORMULA_IS_INERT' } })) {
    await update(category, 1, patch); source = await get();
    for (const [key, value] of Object.entries(patch)) equal(source.data[category][0][key], value);
  }
  await db.exec('RESET ROLE');
  equal(await scalar("SELECT jsonb_build_object('normalized',normalized,'archive',archive,'sha256',sha256,'confirmed_at',confirmed_at,'confirmed_by',confirmed_by) FROM private.hr_source_workbooks"), preserved);
  const beforeReplay = await scalar('SELECT count(*)::int FROM private.hr_command_receipts');
  await db.query("UPDATE public.profiles SET permissions=permissions||'{\"manage_hr_records\":false}' WHERE id=$1", [rh]);
  await scope(); await denied(() => update('capacity', 1, patch, null, initialSourceRevision, receiptId), /HR_COMMAND_DENIED/);
  await db.exec('RESET ROLE'); equal(await scalar('SELECT count(*)::int FROM private.hr_command_receipts'), beforeReplay);
  await db.query("UPDATE public.profiles SET permissions=permissions||'{\"manage_hr_records\":true}' WHERE id=$1", [rh]);
  await scope();
  const currentRevision = (await workspace()).revision;
  let scenario = (await command('scenario', { name: 'Synthetic native estimate', input_versions: { workspace_revision: currentRevision } })).record;
  equal(scenario.planning_active, true);
  scenario = (await command('scenario', { id: scenario.id, planning_active: false }, scenario.revision)).record;
  equal(scenario.planning_active, false); equal(scenario.input_versions.workspace_revision, currentRevision);
  await denied(() => command('scenario', { id: scenario.id, name: 'Stale content', planning_active: true }, scenario.revision), /HR_SCENARIO_INPUT_CHANGED/);
  await denied(() => command('scenario', { id: scenario.id, planning_active: true }, scenario.revision - 1), /HR_STALE_REVISION/);
  await denied(() => command('scenario', { id: scenario.id, planning_active: 'false' }, scenario.revision), /HR_INVALID_PLANNING_VALUE/);
  equal((await workspace()).scenarios.some(row => row.id === scenario.id && row.planning_active === false), true);
  scenario = (await command('scenario', { id: scenario.id, planning_active: true }, scenario.revision)).record;
  equal(scenario.planning_active, true);
  let model = (await command('capacity_model', { cell_id: uid(10), shift: '1º Turno', metric_unit: 'pieces', model_type: 'linear', rate_per_labor_hour: 12, valid_from: '2026-01-01' })).record;
  equal(model.planning_active, true);
  equal(model.goal_distribution, 'collective');
  await denied(() => command('capacity_model', { id: model.id, goal_distribution: 'division' }, model.revision), /HR_INVALID_PLANNING_VALUE/);
  await denied(() => command('capacity_model', { id: model.id, goal_distribution: null }, model.revision), /HR_INVALID_PLANNING_VALUE/);
  model = (await command('capacity_model', { id: model.id, goal_distribution: 'equal' }, model.revision)).record;
  equal(model.goal_distribution, 'equal');
  model = (await command('capacity_model', { id: model.id, planning_active: false }, model.revision)).record;
  equal(model.goal_distribution, 'equal');
  equal(model.planning_active, false); equal((await workspace()).capacity_models.some(row => row.id === model.id && row.planning_active === false), true);
  if (context.afterPlanningControls) checks += await context.afterPlanningControls(db, { ...context, workbookId });
  await db.exec('RESET ROLE');
  const retained = await scalar("SELECT jsonb_build_object('sources',(SELECT jsonb_agg(to_jsonb(r)) FROM private.hr_source_workbooks r),'people',(SELECT count(*) FROM public.hr_employees),'ledger',(SELECT count(*) FROM public.hr_vacation_ledger),'receipts',(SELECT count(*) FROM private.hr_command_receipts),'audit',(SELECT count(*) FROM private.hr_record_revisions),'models',(SELECT jsonb_agg(to_jsonb(r)) FROM public.hr_capacity_models r))");
  await db.exec(await readFile(new URL('../../supabase/rollbacks/20261012170013_people_industrial_planning_controls.sql', import.meta.url), 'utf8'));
  equal(await scalar("SELECT jsonb_build_object('sources',(SELECT jsonb_agg(to_jsonb(r)) FROM private.hr_source_workbooks r),'people',(SELECT count(*) FROM public.hr_employees),'ledger',(SELECT count(*) FROM public.hr_vacation_ledger),'receipts',(SELECT count(*) FROM private.hr_command_receipts),'audit',(SELECT count(*) FROM private.hr_record_revisions),'models',(SELECT jsonb_agg(to_jsonb(r)) FROM public.hr_capacity_models r))"), retained);
  await scope(); equal((await get()).planning_controls_enabled, false); equal((await workspace()).config.planning_controls_enabled, false);
  await denied(() => update(null, null, {}, false), /permission denied for function update_hr_lsm_planning_v1/);
  await denied(() => command('scenario', { id: scenario.id, planning_active: false }, scenario.revision), /HR_PLANNING_CONTROLS_DISABLED/);
  equal((await command('scenario', { name: 'Synthetic legacy insert after rollback' })).record.planning_active, true);
  console.log(`HR_PLANNING_CONTROLS_OK ${checks} assertions; synthetic only; source immutable, native flags, scope, optimistic revisions, replay and rollback retained`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  globalThis.__HR_AFTER_DATABASE_TESTS = testPlanningControls;
  await import('./database.mjs');
}
