import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Script, createContext } from 'node:vm';
import ts from 'typescript';
import { nextScheduleRun, resolveReportPeriod } from '../../supabase/functions/_shared/reportTime.mjs';
import { buildReportSnapshot } from '../../supabase/functions/_shared/productionReports/reportData.mjs';
import { constrainReportPreview } from '../../supabase/functions/_shared/reportPreviewScope.mjs';

// Run the actual HTTP handler. Only its database and Telegram transport are
// synthetic; requests still traverse the same actor, schedule and cell guards.
const source = await readFile(new URL('../../supabase/functions/telegram-reports/index.ts', import.meta.url), 'utf8');
const script = ts.transpileModule(source.replace(/^import .*;\n/gm, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
async function fixture({ cells = ['Corte'], rpcError = null, schedules = [], role = 'supervisor', registeredCells = ['Corte'] } = {}) {
  let handler;
  const writes = [], rpcCalls = [], batches = [], drafts = [];
  const profile = { id: 'supervisor', role, active: true, permissions: { send_reports: true }, managed_cells: ['Corte'] };
  const destination = { id: 'verified', name: 'Recipient', profile_id: 'admin-recipient', link_verified_at: '2026-10-25' };
  const rows = { profiles: [profile], sectors: [{ id: 'sector', name: 'LSM', active: true }], cells: registeredCells.map(name => ({ name })), telegram_destinations: [destination], report_schedules: [...schedules], report_schedule_runs: [], email_recipient_groups: [], report_contacts: [] };
  const client = { auth: { getUser: async () => ({ data: { user: { id: profile.id } } }) },
    rpc: async (name, args) => {
      rpcCalls.push({ name, args });
      if (name === 'report_message_recipient_cells_v1') return { data: cells, error: rpcError };
      return { data: name === 'telegram_webhook_config_v1' ? {} : [], error: null };
    },
    from(table) {
      let result = rows[table] || [], single = false;
      const query = {
        select() { return query; }, order() { return query; }, limit() { return query; }, in() { return query; },
        eq(key, value) { result = result.filter(row => row[key] === value); return query; },
        single() { single = true; return query; },
        insert(payload) { const row = { id: `new-${writes.length}`, ...payload }; writes.push({ table, payload }); (rows[table] ||= []).push(row); result = [row]; return query; },
        update(payload) { writes.push({ table, payload }); return query; },
        then(resolve, reject) { return Promise.resolve({ data: single ? result[0] : result, error: null }).then(resolve, reject); },
      }; return query;
    },
  };
  const context = createContext({ Request, Response, URL, TextEncoder, console, Deno: { env: { get: () => '' }, serve: callback => { handler = callback; } },
    createWorkspaceClient: () => client, requestSectorId: () => 'sector',
    checked: async query => { const result = await query; if (result.error) throw result.error; return result.data; },
    safeReportError: error => error.message,
    nextScheduleRun, resolveReportPeriod, constrainReportPreview,
    previewTelegramDraft: async (_client, schedule, _sector, options) => { drafts.push({ schedule, options }); return { parts: [] }; },
    telegramConfiguration: async () => ({ token: 'synthetic', tokenVersion: 1, capacityConfirmed: true }),
    prepareTelegramBatch: async (_client, schedule, _sector, options) => { batches.push({ schedule, options }); return { parent: { id: 'parent' }, runs:[{id:'child'}] }; },
    deliverTelegramBatch: async () => ({ success: true }),
  });
  new Script(script).runInContext(context);
  return { writes, rpcCalls, batches, drafts, request: async body => handler(new Request('https://synthetic.invalid', { method: 'POST', headers: { Authorization: 'Bearer synthetic', 'Content-Type': 'application/json' }, body: JSON.stringify(body) })) };
}
test('supervisor sees only safe automation status for sector-wide schedules; reports stay protected', async () => {
  const broad = { id: 'broad', channel: 'telegram', enabled: true, cell_filter: [], name: 'PRIVATE AUDIENCE', recipient_profile_ids: ['secret-recipient'], filter_snapshot: { private: true }, next_run_at: '2026-10-26T21:46:00Z' };
  const f = await fixture({ schedules: [broad, { ...broad, id: 'other', cell_filter: ['Outside'] }, { ...broad, id: 'old-test', filter_snapshot: { contact_test: true } }] });
  const state = await (await f.request({ action: 'state' })).json();
  assert.deepEqual(state.schedules, []);
  assert.deepEqual(state.restrictedSchedules, [{ id: 'broad', enabled: true, next_run_at: broad.next_run_at }]);
  assert.ok(!JSON.stringify(state).includes('PRIVATE AUDIENCE'));
  const denied = await f.request({ action: 'preview_test', scheduleId: 'broad' });
  assert.equal(denied.status, 403); assert.equal((await denied.json()).error, 'REPORT_CELL_DENIED');
  assert.equal(f.batches.length, 0);
});
const draft = { name: 'Resumo diário', time_local: '23:55', frequency: 'daily', period_mode: 'last_productive_day',
  shift_filter: ['1º Turno', '2º Turno', '3º Turno'], recipient_profile_ids: ['admin-recipient'], cell_filter: ['Corte', 'Furação '] };
test('saving the registered drilling cell preserves its exact name through the report snapshot', async () => {
  for (const requested of [['Corte', 'Furação '], [' Corte ', 'Furação']]) {
    const registeredCells = ['Corte', 'Furação '];
    const f = await fixture({ role: 'admin', registeredCells });
    const result = await f.request({ action: 'save_schedule', schedule: { ...draft, cell_filter: requested } });
    assert.equal(result.status, 200, await result.text());
    const saved = f.writes.find(write => write.table === 'report_schedules').payload;
    assert.deepEqual(Array.from(saved.cell_filter), registeredCells);
    assert.equal(saved.enabled, false); assert.equal(f.batches.length, 0);
    const period = resolveReportPeriod(saved, new Date(), { date: '2026-10-25' });
    const snapshot = buildReportSnapshot({ cells: registeredCells.map(name => ({ name, active: true })), entries: [], goals: [], calendar: [] }, period, { id: 'sector', active: true });
    assert.deepEqual(Array.from(snapshot.filters.cells), registeredCells);
  }
});
test('canonical cell selection keeps cross-sector, supervisor and ambiguous names blocked', async () => {
  for (const options of [
    { role: 'admin', registeredCells: ['Corte'], requested: ['Célula de outro setor'] },
    { role: 'supervisor', registeredCells: ['Corte', 'Furação '], requested: ['Furação'] },
    { role: 'admin', registeredCells: ['Furação', 'Furação '], requested: ['Furação'] },
  ]) {
    const f = await fixture(options);
    const result = await f.request({ action: 'save_schedule', schedule: { ...draft, cell_filter: options.requested } });
    assert.equal(result.status, 403); assert.equal((await result.json()).error, 'REPORT_CELL_DENIED');
    assert.equal(f.writes.length, 0); assert.equal(f.batches.length, 0);
  }
});
test('editing an active schedule with a padded cell name does not pause automation', async () => {
  const f = await fixture({ role: 'admin', registeredCells: ['Corte', 'Furação '], schedules: [{ id: 'active', channel: 'telegram', enabled: true, cell_filter: ['Furação '] }] });
  const result = await f.request({ action: 'save_schedule', id: 'active', schedule: draft });
  assert.equal(result.status, 200, await result.text());
  assert.ok(!Object.hasOwn(f.writes.find(write => write.table === 'report_schedules').payload, 'enabled'));
  assert.equal(f.batches.length, 0);
});
test('a verified recipient test freezes the actor-recipient intersection before creating the paused test schedule', async () => {
  const f = await fixture();
  const result = await f.request({ action: 'test_recipient', id: 'verified' });
  assert.equal(result.status, 200); assert.equal((await result.json()).success, true);
  assert.deepEqual(JSON.parse(JSON.stringify(f.rpcCalls[0])), { name: 'report_message_recipient_cells_v1', args: { p_actor: 'supervisor', p_sector: 'sector', p_profile: 'admin-recipient', p_contact: null } });
  const saved = f.writes.find(w => w.table === 'report_schedules').payload;
  assert.deepEqual(saved.cell_filter, ['Corte']); assert.equal(saved.enabled, false);
  assert.equal(saved.filter_snapshot.contact_test, true);
  assert.equal(f.batches.length, 1); assert.equal(f.batches[0].options.test, true);
});
test('empty, unauthorized or failed recipient scope cannot create a schedule or send a test', async () => {
  for (const input of [{ cells: [] }, { cells: ['Outside'] }, { rpcError: new Error('REPORT_RECIPIENT_CELL_DENIED') }]) {
    const f = await fixture(input), result = await f.request({ action: 'test_recipient', id: 'verified' });
    assert.equal(result.status, 403); assert.equal(f.writes.length, 0); assert.equal(f.batches.length, 0);
  }
});
const narrowSchedule={id:'narrow',channel:'telegram',enabled:true,shift_filter:['2º Turno'],cell_filter:['Capas Fechadas','Embalagem','Furação ']};
test('manual preview intersects the page filters with the real schedule and preserves exact registry names',async()=>{
  const f=await fixture({role:'admin',registeredCells:narrowSchedule.cell_filter,schedules:[narrowSchedule]});
  const result=await f.request({action:'preview',scheduleId:'narrow',date:'2026-10-23',shifts:draft.shift_filter,cells:['Corte','Embalagem','Furação']});
  assert.equal(result.status,200,await result.text());
  assert.deepEqual(JSON.parse(JSON.stringify(f.batches[0].options.override)),{date:'2026-10-23',shifts:['2º Turno'],cells:['Embalagem','Furação ']});
  assert.equal(f.writes.filter(w=>w.table==='report_schedules').length,0);
});
test('no selection inherits the schedule; disjoint or malformed selections never prepare a delivery',async()=>{
  for(const filters of [{shifts:[],cells:[]},{}, {shifts:['1º Turno'],cells:[]},{shifts:[],cells:['Corte']},{shifts:'2º Turno'},{cells:'Embalagem'}]){
    const f=await fixture({role:'admin',registeredCells:narrowSchedule.cell_filter,schedules:[narrowSchedule]});
    const result=await f.request({action:'preview',scheduleId:'narrow',date:'2026-10-23',...filters});
    const valid=Object.values(filters).every(value=>Array.isArray(value) && !value.length);
    assert.equal(result.status,valid?200:422,await result.text());
    assert.equal(f.batches.length,valid?1:0);
    if(valid)assert.deepEqual(JSON.parse(JSON.stringify(f.batches[0].options.override)),{date:'2026-10-23',shifts:['2º Turno'],cells:narrowSchedule.cell_filter});
    assert.equal(f.writes.filter(w=>w.table==='report_schedules').length,0);
  }
});

const plain = value => JSON.parse(JSON.stringify(value));
const savedBy = f => plain(f.writes.find(write => write.table === 'report_schedules').payload);
test('os tipos e as frequências novas são salvos pausados e só com as opções conhecidas', async () => {
  const admin = await fixture({ role: 'admin' });
  const lots = await admin.request({ action: 'save_schedule', schedule: { ...draft, report_type: 'lot_progress', cell_filter: ['Corte'], shift_filter: ['2º Turno'], period_mode: 'previous_day', send_when_empty: true, frequency: 'weekly', days_of_week: [6, 1, 1],
    filter_snapshot: { lots_detail: 'full', include_chart: true, wait_for_production: true, contact_test: true, qualquer: 'coisa' } } });
  assert.equal(lots.status, 200);
  const saved = savedBy(admin);
  assert.deepEqual([saved.report_type, saved.report_types, saved.enabled, saved.days_of_week, saved.cell_filter, saved.shift_filter.length, saved.period_mode, saved.send_when_empty], ['lot_progress', ['lot_progress'], false, [1, 6], [], 3, 'current_day', false]);
  assert.deepEqual([saved.filter_snapshot.lots_detail, saved.filter_snapshot.include_chart, 'wait_for_production' in saved.filter_snapshot, 'contact_test' in saved.filter_snapshot, 'qualquer' in saved.filter_snapshot], ['full', false, false, false, false]);
  for (const [change, expected] of [
    [{ period_mode: 'current_day', filter_snapshot: { wait_for_production: true } }, true],
    [{ period_mode: 'last_productive_day', filter_snapshot: { wait_for_production: true } }, undefined],
    [{ period_mode: 'current_day', filter_snapshot: {} }, undefined],
  ]) {
    const f = await fixture({ role: 'admin' });
    assert.equal((await f.request({ action: 'save_schedule', schedule: { ...draft, cell_filter: [], report_type: 'closing', shift_filter: ['2º Turno'], ...change } })).status, 200);
    assert.deepEqual([savedBy(f).report_type, savedBy(f).filter_snapshot.wait_for_production, savedBy(f).days_of_week], ['shift_closure', expected, null]);
  }
});
test('retirar os lotes do fechamento é gravado; sem a escolha, nada muda', async () => {
  for (const [filter_snapshot, expected] of [[{ include_lots: false }, false], [{ include_lots: true }, undefined], [{}, undefined]]) {
    const f = await fixture({ role: 'admin' });
    assert.equal((await f.request({ action: 'save_schedule', schedule: { ...draft, cell_filter: [], filter_snapshot } })).status, 200);
    assert.equal(savedBy(f).filter_snapshot.include_lots, expected);
  }
});
test('dias, data única e tipo inválidos são recusados sem gravar', async () => {
  for (const [change, error] of [
    [{ frequency: 'weekly', days_of_week: [] }, 'REPORT_DAYS_REQUIRED'], [{ frequency: 'weekly', days_of_week: [7] }, 'REPORT_DAYS_REQUIRED'], [{ frequency: 'monthly' }, 'REPORT_CONFIGURATION_INVALID'],
    [{ frequency: 'once' }, 'REPORT_RUN_DATE_REQUIRED'], [{ frequency: 'once', filter_snapshot: { run_date: '2020-01-02' } }, 'REPORT_RUN_DATE_PAST'],
  ]) {
    const f = await fixture({ role: 'admin' });
    const result = await f.request({ action: 'save_schedule', schedule: { ...draft, cell_filter: [], ...change } });
    assert.equal((await result.json()).error, error); assert.equal(f.writes.length, 0);
  }
  const f = await fixture({ role: 'admin' });
  assert.equal((await f.request({ action: 'save_schedule', schedule: { ...draft, cell_filter: [], report_type: 'executive_summary' } })).status, 200);
  assert.equal(savedBy(f).report_type, 'daily_production');
});
test('a prévia ao vivo respeita as células de quem configura e não grava nada', async () => {
  const f = await fixture({ registeredCells: ['Corte', 'Bordo'] });
  assert.equal((await f.request({ action: 'preview_draft', schedule: { ...draft, name: '', time_local: '00:00', cell_filter: ['Corte'] } })).status, 200);
  assert.deepEqual([plain(f.drafts[0].schedule.cell_filter), f.drafts[0].options.actor], [['Corte'], 'supervisor']);
  for (const schedule of [{ ...draft, cell_filter: ['Bordo'] }, { ...draft, cell_filter: [] }]) assert.equal((await (await f.request({ action: 'preview_draft', schedule })).json()).error, 'REPORT_CELL_DENIED');
  assert.equal((await (await f.request({ action: 'preview_draft', schedule: { report_type: 'lot_progress' } })).json()).error, 'REPORT_LOT_FULL_SCOPE_REQUIRED');
  assert.deepEqual([f.drafts.length, f.writes.length, f.batches.length], [1, 0, 0]);
});
test('um envio único vencido pode ser pausado, mas não ativado', async () => {
  const once = { id: 'once', channel: 'telegram', enabled: true, cell_filter: [], frequency: 'once', time_local: '07:00', filter_snapshot: { run_date: '2020-01-02' } };
  const f = await fixture({ role: 'admin', schedules: [once, { id: 'weekly', channel: 'telegram', enabled: false, cell_filter: [], frequency: 'weekly', days_of_week: [0], time_local: '07:00' }] });
  assert.equal((await (await f.request({ action: 'toggle_schedule', scheduleId: 'once', enabled: true })).json()).error, 'REPORT_RUN_DATE_PAST');
  assert.equal(f.writes.length, 0);
  assert.equal((await f.request({ action: 'toggle_schedule', scheduleId: 'once', enabled: false })).status, 200);
  assert.deepEqual([savedBy(f).enabled, 'next_run_at' in savedBy(f)], [false, false]);
  assert.equal((await f.request({ action: 'toggle_schedule', scheduleId: 'weekly', enabled: true })).status, 200);
  assert.equal(new Date(new Date(f.writes.filter(write => write.table === 'report_schedules').at(-1).payload.next_run_at).getTime() - 10800000).getUTCDay(), 0);
});
