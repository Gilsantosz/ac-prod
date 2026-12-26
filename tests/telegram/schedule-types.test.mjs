import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { nextScheduleRun } from '../../supabase/functions/_shared/reportTime.mjs';
import { renderTelegramReport, sendTelegramPart } from '../../supabase/functions/_shared/telegramTransport.mjs';
import { previewTelegramDraft } from '../../supabase/functions/_shared/telegramDraftPreview.ts';

// Quarta-feira ao meio-dia em Brasília: sábado e domingo não têm meta, e estes testes conferem o atingimento de "hoje".
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T15:00:00Z') });

test('dias escolhidos e envio único usam o horário de Brasília', () => {
  const after = new Date('2026-12-26T23:30:00-03:00');
  assert.equal(nextScheduleRun({ frequency: 'weekly', time_local: '23:15:00', days_of_week: [1, 2, 3, 4, 5, 6] }, { after }).toISOString(), '2026-12-29T02:15:00.000Z');
  assert.equal(nextScheduleRun({ frequency: 'daily', time_local: '17:45:00' }, { after }).toISOString(), '2026-12-27T20:45:00.000Z');
  assert.throws(() => nextScheduleRun({ frequency: 'weekly', time_local: '23:15', days_of_week: [] }, { after }), /REPORT_CONFIGURATION_INVALID/);
  assert.equal(nextScheduleRun({ frequency: 'once', time_local: '07:00', filter_snapshot: { run_date: '2026-12-28' } }, { after }).toISOString(), '2026-12-28T10:00:00.000Z');
  assert.throws(() => nextScheduleRun({ frequency: 'once', time_local: '07:00', filter_snapshot: { run_date: '2026-12-26' } }, { after }), /REPORT_RUN_DATE_PAST/);
  assert.throws(() => nextScheduleRun({ frequency: 'once', time_local: '07:00', filter_snapshot: {} }, { after }), /REPORT_DATE_INVALID/);
});

test('o botão vai só na última mensagem e com endereço fixo do sistema', async () => {
  const snapshot = { coverage: { complete: true }, deliveryPresentation: { textFooter: false }, messageButton: 'lots', manualMessageText: Array.from({ length: 100 }, (_, i) => `linha ${i} ${'x'.repeat(50)}`).join('\n') };
  const parts = renderTelegramReport(snapshot);
  assert.deepEqual(parts.map(part => part.button), [undefined, 'lots']);
  const sent = [];
  const transport = async (_url, init) => { sent.push(JSON.parse(init.body)); return new Response(JSON.stringify({ ok: true, result: { message_id: 1, chat: { id: 5 } } })); };
  for (const button of ['lots', undefined, 'https://exemplo.invalid', 'toString', 'constructor']) await sendTelegramPart('t', { chat_id: '5' }, 'texto', { transport, button });
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].url, 'https://leoflow.net/consulta-pedidos');
  assert.ok(sent.slice(1).every(payload => !('reply_markup' in payload)));
});

// Cliente falso que só sabe ler: qualquer gravação derruba o teste.
function reader({ entries = [], lots = null } = {}) {
  const tables = { production_entries: entries, production_daily_goals: [{ id: 'g', date: '2026-01-01', shift: '2º Turno', cell_name: 'Corte', metric_unit: 'pieces', target: 100 }], workday_calendar: [], cells: [{ id: 'c1', name: 'Corte', active: true }, { id: 'c2', name: 'Antiga', active: false }] };
  const calls = [];
  return { calls, from(table) {
    let rows = [...tables[table]];
    const query = { select: () => query, order: (field, options) => { if (field === 'date' && options?.ascending === false) rows.sort((a, b) => b.date.localeCompare(a.date)); return query; }, range: () => query,
      gte: (field, value) => { rows = rows.filter(row => row[field] >= value); return query; }, lte: (field, value) => { rows = rows.filter(row => row[field] <= value); return query; }, in: (field, values) => { rows = rows.filter(row => values.includes(row[field])); return query; }, lt: (field, value) => { rows = rows.filter(row => row[field] < value); return query; },
      then: resolve => resolve({ data: rows, error: null }) };
    return query;
  }, async rpc(name, args) {
    calls.push([name, args]);
    if (/^telegram_manual_report_v/.test(name)) return { data: null, error: null };
    if (name === 'report_recipient_lot_progress_v1') return lots ? { data: lots, error: null } : { data: null, error: { message: 'REPORT_LOT_FULL_SCOPE_REQUIRED' } };
    throw new Error(`Chamada inesperada: ${name}`);
  } };
}
const context = { id: 'setor', name: 'LSM', active: true };
const draft = { report_type: 'shift_closure', frequency: 'daily', timezone: 'America/Sao_Paulo', period_mode: 'current_day', shift_filter: ['2º Turno'], cell_filter: [], filter_snapshot: { include_goals: true } };
const entry = (date, produced = 40) => ({ id: `e-${date}`, date, cell: 'Corte', shift: '2º Turno', metric_unit: 'pieces', produced, approval_status: 'valid', scrap: 0, downtime: 0 });

test('a prévia ao vivo usa o dia escolhido e recorre ao último dia com produção como exemplo', async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const live = await previewTelegramDraft(reader({ entries: [entry(today)] }), draft, context, { actor: 'gestor' });
  assert.equal(live.example, false); assert.equal(live.productiveDate, today);
  assert.match(live.parts[0].text, /RELATÓRIO DE PRODUÇÃO[\s\S]*40/);
  const example = await previewTelegramDraft(reader({ entries: [entry('2026-01-02'), { ...entry('2026-01-05'), shift: '1º Turno' }, { ...entry('2026-01-06'), approval_status: 'pending' }] }), draft, context, { actor: 'gestor' });
  assert.deepEqual([example.example, example.productiveDate, example.requestedDate, example.skipReason], [true, '2026-01-02', today, null]);
  const empty = await previewTelegramDraft(reader(), draft, context, { actor: 'gestor' });
  assert.deepEqual([empty.example, empty.skipReason], [false, 'REPORT_EMPTY']);
  const alerts = await previewTelegramDraft(reader({ entries: [entry(today)] }), { ...draft, report_type: 'production_alerts' }, context, { actor: 'gestor' });
  assert.match(alerts.parts[0].text, /ALERTAS PRODUTIVOS[\s\S]*Atingimento parcial: 40%/);
  const quiet = await previewTelegramDraft(reader({ entries: [entry(today, 100)] }), { ...draft, report_type: 'production_alerts' }, context, { actor: 'gestor' });
  assert.equal(quiet.skipReason, 'REPORT_NO_ALERTS');
});

test('a prévia dos lotes usa o acesso de quem configura e respeita o setor inteiro', async () => {
  const lots = { schema_version: 'cometa_progress_v1', sector_id: 'setor', sector_name: 'LSM', source_updated_at: null, scope_cells: ['Corte'], excluded_pending_batches: 0,
    lots: [{ batch_id: 'b', general_lot_code: '27001', planned: 10, completed: 4 }], orders: [{ batch_id: 'b', order_number: '810001', load_code: null, planned: 10, completed: 4 }], totals: { planned: 10, completed: 4, lot_count: 1, order_count: 1, load_count: 0 } };
  const client = reader({ lots });
  const summary = await previewTelegramDraft(client, { ...draft, report_type: 'lot_progress', filter_snapshot: { lots_detail: 'summary' } }, context, { actor: 'gestor' });
  assert.match(summary.parts[0].text, /Lote 27001 · faltam 6/); assert.equal(summary.parts[0].button, 'lots');
  assert.deepEqual(client.calls[0], ['report_recipient_lot_progress_v1', { p_actor: 'gestor', p_sector: 'setor', p_profile: 'gestor', p_contact: null, p_cells: ['Corte'] }]);
  const full = await previewTelegramDraft(client, { ...draft, report_type: 'lot_progress', filter_snapshot: { lots_detail: 'full' } }, context, { actor: 'gestor' });
  assert.match(full.parts[0].text, /Atendimento geral · 40%/);
  await assert.rejects(previewTelegramDraft(reader(), { ...draft, report_type: 'lot_progress' }, context, { actor: 'gestor' }), /REPORT_LOT_FULL_SCOPE_REQUIRED/);
});

test('o fechamento novo não traz lotes; o envio de antes continua trazendo', async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const withLots = () => { const client = reader({ entries: [entry(today)] }), rpc = client.rpc;
    client.rpc = async (name, args) => name === 'telegram_manual_report_v3' ? { data: { id: null, report: null, absences: [], lots: [{ batch_id: 'b', code: '27001', planned: 10, completed: 4, percent: 40, orders: 1, customers: 1, status: 'in_progress', cells: [] }] }, error: null } : rpc(name, args);
    return client; };
  const fresh = await previewTelegramDraft(withLots(), { ...draft, filter_snapshot: { include_lots: false } }, context, { actor: 'gestor' });
  assert.match(fresh.parts[0].text, /RELATÓRIO DE PRODUÇÃO/); assert.doesNotMatch(fresh.parts.map(part => part.text).join(''), /lote|27001/i);
  const legacy = await previewTelegramDraft(withLots(), { ...draft, filter_snapshot: {} }, context, { actor: 'gestor' });
  assert.match(legacy.parts[0].text, /LOTES EM OPERAÇÃO[\s\S]*27001/);
});
