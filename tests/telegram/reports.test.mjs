import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, localDate, localInstant, nextReportRun, resolveReportPeriod, REPORT_SHIFTS } from '../../supabase/functions/_shared/reportTime.mjs';
import { fetchReportPages, fetchCanonicalReportData, buildReportSnapshot, resolveProductionReportPeriod } from '../../supabase/functions/_shared/productionReports/reportData.mjs';
import { analyzeGoalProgress, summaryFromGoalProgress } from '../../supabase/functions/_shared/productionReports/goalProgress.js';
import { TelegramError, sendTelegramPart, verifyTelegramDestination, renderTelegramReport } from '../../supabase/functions/_shared/telegramTransport.mjs';

test('Brasília midnight, calendar boundaries and completed overnight shifts', () => {
  assert.equal(localInstant('2026-12-31', '00:00').toISOString(), '2026-12-31T03:00:00.000Z');
  assert.equal(localDate('2027-01-01T02:59:59Z'), '2026-12-31');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-03-01', -1), '2028-02-29');
  assert.throws(() => addDays('2026-02-30', 0), /REPORT_DATE_INVALID/);
  assert.equal(nextReportRun('daily', '00:00', { after: '2026-12-31T03:00:00Z' }).toISOString(), '2027-01-01T03:00:00.000Z');
  assert.equal(nextReportRun('workdays', '07:00', { after: '2026-10-09T12:00:00Z' }).toISOString(), '2026-10-12T10:00:00.000Z');
  const schedule = { period_mode: 'closed_shift', shift_filter: ['3º Turno'], filter_snapshot: { shift_window: { start: '22:00', end: '06:00' } } };
  const closed = resolveReportPeriod(schedule, '2027-01-01T10:00:00Z');
  assert.equal(closed.date, '2026-12-31');
  assert.equal(closed.start, '2027-01-01T01:00:00.000Z');
  assert.equal(closed.end, '2027-01-01T09:00:00.000Z');
  assert.equal(resolveReportPeriod(schedule, '2027-01-01T08:00:00Z').date, '2026-12-30');
  assert.throws(() => resolveReportPeriod(schedule, '2027-01-01T08:00:00Z', { date: '2026-12-31' }), /REPORT_PERIOD_NOT_CLOSED/);
});

test('complete pagination and any failed page prevents a partial report', async () => {
  const rows = Array.from({ length: 2501 }, (_, id) => ({ id }));
  const pages = [];
  assert.deepEqual(await fetchReportPages(() => ({ range: async (a, b) => { pages.push(a); return { data: rows.slice(a, b + 1) }; } })), rows);
  assert.deepEqual(pages, [0, 1000, 2000]);
  await assert.rejects(fetchReportPages(() => ({ range: async (a) => a ? { error: { code: 'TIMEOUT' } } : { data: rows.slice(0, 1000) } })), /REPORT_QUERY_INCOMPLETE/);
  await assert.rejects(fetchReportPages(() => ({ range: async () => ({ data: null }) })), /REPORT_QUERY_INCOMPLETE/);
});

function fixture() {
  const date = '2026-10-08';
  const entries = [
    { id: 'a', date, cell: 'Corte', shift: '1º Turno', produced: 70, scrap: 3, metric_unit: 'pieces', approval_status: 'valid' },
    { id: 'b', date, cell: 'Borda', shift: '1º Turno', produced: 12.5, metric_unit: 'meters', approval_status: 'valid' },
    { id: 'c', date, cell: 'Corte', shift: '1º Turno', produced: 999, metric_unit: 'pieces', approval_status: 'pending' },
    { id: 'd', date, cell: 'Corte', shift: '2º Turno', produced: 999, metric_unit: 'pieces', approval_status: 'valid' },
  ];
  return { entries, cells: [{ name: 'Corte', active: true }, { name: 'Borda', active: true }], calendar: [], goals: [
    { id: 'old', date: '2026-10-01', cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target: 100, updated_at: '2026-10-01T10:00:00Z' },
    { id: 'revision', date, cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target: 80, updated_at: '2026-10-08T11:00:00Z' },
  ] };
}
test('complete report includes production and effective goal revisions after the first thousand rows', async () => {
  const entries = Array.from({ length: 2500 }, (_, i) => ({ id: String(i).padStart(5, '0'), created_at: '2026-10-08T10:00:00Z', date: '2026-10-08', cell: 'Corte', shift: '1º Turno', metric_unit: 'pieces', produced: 1, approval_status: 'valid' }));
  entries.push({ id: '99999', created_at: '2026-10-08T11:00:00Z', date: '2026-10-08', cell: 'Borda', shift: '1º Turno', metric_unit: 'meters', produced: 17, edge_meters: 17.375, approval_status: 'valid' });
  const goals = Array.from({ length: 1501 }, (_, i) => ({ id: String(i).padStart(5, '0'), date: '2026-10-01', updated_at: new Date(Date.UTC(2026, 9, 1, 10, 0, i)).toISOString(), cell_name: 'Corte', shift: '1º Turno', metric_unit: 'pieces', target: 500 + i }));
  goals.push({ id: '99999', date: '2026-10-08', updated_at: '2026-10-08T11:00:00Z', cell_name: 'Borda', shift: '1º Turno', metric_unit: 'meters', target: 34.75 });
  const tables = { production_entries: entries, production_daily_goals: goals, workday_calendar: [], cells: [{ id: 'a', name: 'Corte', active: true }, { id: 'b', name: 'Borda', active: true }] };
  let queries = 0;
  const client = { from(table) {
    let rows = [...tables[table]], columns;
    const query = {
      select(value) { columns = value.split(','); return query; },
      gte(field, value) { rows = rows.filter(row => row[field] >= value); return query; },
      lte(field, value) { rows = rows.filter(row => row[field] <= value); return query; },
      order() { return query; },
      range(start, end) { queries++; return Promise.resolve({ data: rows.slice(start, end + 1).map(row => Object.fromEntries(columns.map(name => [name, row[name]]))), error: null }); },
    };
    return query;
  } };
  const period = resolveReportPeriod({ shift_filter: ['1º Turno'] }, '2026-10-08T15:00:00Z');
  const started = performance.now();
  const data = await fetchCanonicalReportData(client, period.from, period.to);
  const snapshot = buildReportSnapshot(data, period, { id: 'sector-a', name: 'LSM', active: true });
  assert.equal(snapshot.coverage.productionRows, 2501);
  assert.equal(snapshot.coverage.goalRevisions, 1502);
  assert.equal(snapshot.summary.totalsByUnit.find(row => row.metric_unit === 'pieces').target, 2000);
  assert.equal(snapshot.summary.totalsByUnit.find(row => row.metric_unit === 'pieces').realized, 2500);
  assert.equal(snapshot.summary.totalsByUnit.find(row => row.metric_unit === 'meters').realized, 17.375);
  assert.equal(snapshot.summary.totalsByUnit.find(row => row.metric_unit === 'meters').efficiencyTarget, 50);
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength;
  assert.ok(bytes < 25000, 'Snapshot retains aggregates instead of all source rows');
  console.log(JSON.stringify({ isolatedFixture: true, productionRows: 2501, goalRevisions: 1502, queries, snapshotBytes: bytes, calculationMs: Math.round(performance.now() - started) }));
});
test('Telegram and DailySummary use identical calculations, filters and goal revisions', () => {
  const data = fixture(), period = resolveReportPeriod({ shift_filter: ['1º Turno'] }, '2026-10-08T15:00:00Z');
  const snap = buildReportSnapshot(data, period, { id: 'sector-a', name: 'LSM', active: true });
  const page = summaryFromGoalProgress(analyzeGoalProgress(data.entries, data, { period: { from: period.from, to: period.to }, status: 'ready', shifts: period.shifts, includeInsights: false }), { activeCells: data.cells.map(c => c.name), shifts: period.shifts });
  const { analysis: sourceRows, ...pageSummary } = page;
  assert.deepEqual(snap.summary, pageSummary);
  assert.equal(sourceRows.entries.length, snap.coverage.eligibleRows);
  assert.equal('analysis' in snap.summary, false, 'Frozen summary does not retain raw production rows');
  assert.equal(snap.coverage.eligibleRows, 2);
  assert.equal(snap.summary.totalsByUnit.length, 2);
  const text = renderTelegramReport(snap).map(p => p.text).join('\n');
  assert.match(text, /70/); assert.match(text, /12,5/); assert.doesNotMatch(text, /999/);
  assert.match(text, /sem base/); assert.match(text, /login necessário/);
  assert.throws(() => buildReportSnapshot(data, { ...period, cells: ['Outro setor'] }, { id: 'sector-a', active: true }), /REPORT_CELL_DENIED/);
  assert.throws(() => buildReportSnapshot(data, period, { id: 'sector-a', active: false }), /WORKSPACE_ACCESS_DENIED/);
});

const response = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
test('verified selected destination uses only read calls and records actual identity', async () => {
  const methods = [];
  const values = [{ id: 10, username: 'test_bot' }, { id: -100123, title: 'Grupo escolhido', type: 'supergroup' }, { status: 'administrator', can_send_messages: true }];
  const found = await verifyTelegramDestination('123:TEST_ONLY', { chat_id: '@escolhido', name: 'Teste' }, { transport: async (url) => { methods.push(url.split('/').at(-1)); return response(200, { ok: true, result: values.shift() }); } });
  assert.deepEqual(methods, ['getMe', 'getChat', 'getChatMember']);
  assert.equal(found.chatId, '-100123');
});
test('acceptance requires message id, correct chat and paid broadcasts remain off', async () => {
  let payload;
  const sent = await sendTelegramPart('123:TEST_ONLY', { chat_id: '-100123', thread_id: 4 }, 'Relatório', { transport: async (_url, opts) => { payload = JSON.parse(opts.body); return response(200, { ok: true, result: { message_id: 55, chat: { id: -100123 } } }); } });
  assert.equal(sent.messageId, '55'); assert.equal(payload.allow_paid_broadcast, false); assert.equal(payload.message_thread_id, 4); assert.equal(payload.parse_mode, undefined);
  await assert.rejects(sendTelegramPart('123:TEST_ONLY', { chat_id: '-100123' }, 'x', { transport: async () => response(200, { ok: true, result: { message_id: 1, chat: { id: -100999 } } }) }), e => e.uncertain);
});
test('429 permits bounded retry; rejection and unknown response remain distinct without leaking token', async () => {
  for (const [status, code, uncertain] of [[401, 'TELEGRAM_TOKEN_INVALID', false], [403, 'TELEGRAM_PERMISSION_DENIED', false], [500, 'TELEGRAM_RESPONSE_UNKNOWN', true]]) {
    await assert.rejects(sendTelegramPart('123:TEST_ONLY', { chat_id: '-1' }, 'x', { transport: async () => response(status, { ok: false, error_code: status, description: 'secret provider data' }) }), e => e instanceof TelegramError && e.code === code && e.uncertain === uncertain && !e.message.includes('secret'));
  }
  await assert.rejects(sendTelegramPart('123:TEST_ONLY', { chat_id: '-1' }, 'x', { transport: async () => response(429, { ok: false, error_code: 429, parameters: { retry_after: 20 } }) }), e => e.retryAfter === 20 && !e.uncertain);
  await assert.rejects(sendTelegramPart('123:TEST_ONLY', { chat_id: '-1' }, 'x', { transport: async () => { throw Error('https://api.telegram.org/bot123:TEST_ONLY'); } }), e => e.uncertain && !e.message.includes('TEST_ONLY'));
  await assert.rejects(sendTelegramPart('123:TEST_ONLY', { chat_id: '-1' }, 'x', { transport: async () => new Response('invalid') }), e => e.uncertain);
});
test('long reports preserve every cell and deterministic parts under Telegram limits', () => {
  const period = resolveReportPeriod({ shift_filter: REPORT_SHIFTS }, '2026-10-08T15:00:00Z');
  const snap = buildReportSnapshot(fixture(), period, { id: 'sector-a', name: 'LSM', active: true });
  snap.summary.byCell = Array.from({ length: 180 }, (_, i) => ({ cell: `Célula ${i}`, entries: 1, realized: i, target: 100, unitLabel: 'peças' }));
  const parts = renderTelegramReport(snap);
  assert.ok(parts.length > 1); assert.ok(parts.every(p => p.text.length <= 4096 && p.state === 'pending'));
  for (let i = 0; i < 180; i++) assert.match(parts.map(p => p.text).join('\n'), new RegExp(`Célula ${i} · peças`));
  assert.deepEqual(parts, renderTelegramReport(snap));
});

function productiveClient(rows, {failPage = null} = {}) {
  const calls = [];
  return {calls, from(table) {
    assert.equal(table, 'production_entries');
    let before, ordered = [];
    const q = {select(){return q;}, lt(field,value){assert.equal(field,'date');before=value;return q;},
      order(field,options){ordered.push([field,options]);return q;},
      async range(start,end) {calls.push({before,start,ordered});
        if(start===failPage)return {error: new Error('offline')};
        return {data:rows.filter(r=>r.date<before).sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id)).slice(start,end+1)};
      }};
    return q;
  }};
}
test('last productive day crosses weekends and invalid newer entries using DailySummary eligibility', async()=>{
  const rows=[{id:'today',date:'2026-10-12',approval_status:'valid'},
    {id:'pending',date:'2026-10-11',approval_status:'pending'},
    {id:'rejected',date:'2026-10-10',approval_status:'rejected'},
    {id:'friday',date:'2026-10-09',approval_status:'valid'},
    {id:'legacy',date:'2026-10-08',approval_status:null}];
  const client=productiveClient(rows);
  const schedule={period_mode:'last_productive_day',shift_filter:['1º Turno']};
  const period=await resolveProductionReportPeriod(client,schedule,'2026-10-12T03:00:00Z');
  assert.equal(period.date,'2026-10-09');assert.equal(period.mode,'last_productive_day');
  assert.equal(client.calls[0].before,'2026-10-12');
  assert.throws(()=>resolveReportPeriod(schedule),/REPORT_PRODUCTIVE_DATE_REQUIRED/);
  const explicit=productiveClient([]);
  assert.equal((await resolveProductionReportPeriod(explicit,schedule,'2026-10-12T12:00:00Z',{date:'2026-10-08'})).date,'2026-10-08');
  assert.equal(explicit.calls.length,0);
});
test('last productive day paginates invalid readings, blocks failed queries and reports absent history',async()=>{
  const rows=Array.from({length:1000},(_,i)=>({id:String(i),date:'2026-10-11',approval_status:'pending'}));
  rows.push({id:'valid',date:'2026-10-09',approval_status:'valid'});
  const schedule={period_mode:'last_productive_day'};
  const client=productiveClient(rows);
  assert.equal((await resolveProductionReportPeriod(client,schedule,'2026-10-12T12:00:00Z')).date,'2026-10-09');
  assert.deepEqual(client.calls.map(c=>c.start),[0,1000]);
  await assert.rejects(resolveProductionReportPeriod(productiveClient(rows,{failPage:1000}),schedule,'2026-10-12T12:00:00Z'),/REPORT_QUERY_INCOMPLETE/);
  await assert.rejects(resolveProductionReportPeriod(productiveClient([]),schedule,'2026-10-12T12:00:00Z'),/REPORT_PRODUCTIVE_DAY_UNAVAILABLE/);
});
test('comparative message preserves exact target, attainment and gap without mixing units or inventing missing goals',()=>{
  const data=fixture();
  const period=resolveReportPeriod({period_mode:'last_productive_day',shift_filter:['1º Turno']},'2026-10-09T12:00:00Z',{date:'2026-10-08'});
  const snapshot=buildReportSnapshot(data,period,{id:'sector-a',name:'LSM',active:true});
  const message=renderTelegramReport(snapshot).map(p=>p.text).join('\n');
  assert.match(message,/📅 Último dia produtivo: 08\/10\/2026/);
  assert.match(message,/🎯 Meta vigente: 80 peças/);assert.match(message,/🏭 Produzido: 70 peças/);
  assert.match(message,/🟡 Atingimento: 87,5%/);assert.match(message,/📉 Diferença da meta: -10 peças/);
  const meters=message.split('📏 Borda · metros')[1].split('\n\n')[0];
  assert.match(meters,/12,5 metros/);assert.match(meters,/Sem meta comparável/);assert.doesNotMatch(meters,/Atingimento:.*%/);
});

test('daily-summary message uses the selected shift colours and does not claim measured production without physical data',()=>{
  const snap={productiveDate:'2026-09-29',period:{mode:'last_productive_day'},sector:{id:'a',name:'LSM'},reportId:'r',revision:1,generatedAt:'2026-10-10T12:00:00Z',timezone:'America/Sao_Paulo',filters:{cells:[],shifts:['2º Turno']},coverage:{complete:true,eligibleRows:1},observations:[],summary:{byCell:[{cell:'Corte',unitLabel:'chapas',entries:1,measurementPending:true,realized:0,target:200,efficiencyTarget:0,differenceTarget:-200,downtime:3}],totalsByUnit:[]}};
  const before=JSON.stringify(snap),message=renderTelegramReport(snap).map(p=>p.text).join('\n');
  assert.match(message,/🟦 2º Turno/);assert.doesNotMatch(message,/🟨|🟪/);
  assert.match(message,/✂️ Corte · chapas/);assert.match(message,/🏭 Produzido: medição física pendente/);
  assert.match(message,/📈 Atingimento: —/);assert.doesNotMatch(message,/Produzido: 0 chapas|Atingimento: 0%/);
  assert.match(message,/⏸️ Paradas: 3 min/);assert.equal(JSON.stringify(snap),before);
});
