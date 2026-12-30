import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRecipientDeliveryPreview } from '../../supabase/functions/_shared/recipientDeliveryPreview.ts';

function client(permitted) {
 const scopes = [];
 return { scopes, rpc: async (name, args) => {
  if (name === 'report_message_recipient_cells_v1') return { data: permitted, error: null };
  assert.equal(name, 'report_recipient_lot_progress_v1'); scopes.push(args.p_cells);
  assert.equal(args.p_actor, 'actor'); assert.equal(args.p_sector, 'sector');
  assert.equal(args.p_contact, 'contact'); assert.equal(args.p_profile, null);
  return { data: { schema_version: 'cometa_progress_v1', sector_id: 'sector', sector_name: 'Setor',
   source_updated_at: null, scope_cells: args.p_cells, lots: [], orders: [], excluded_pending_batches: 0,
   totals: { planned: 0, completed: 0, lot_count: 0, order_count: 0, load_count: 0 } }, error: null };
 } };
}
const input = { actor: 'actor', sector: 'sector', context: { id: 'sector', name: 'Setor', active: true },
 selection: { reportType: 'lot_progress', date: '2026-11-16', shifts: ['1º Turno'], contactId: 'contact' } };
test('exact canonical identity wins; unique trimmed aliases deduplicate before query', async () => {
 const one = client(['Furação ']);
 const result = await buildRecipientDeliveryPreview(one, { ...input, selection: { ...input.selection, cells: ['Furação', 'Furação '] } });
 assert.equal(result.hasProduction, false); assert.deepEqual(one.scopes, [['Furação ']]);
 const two = client(['Furação', 'Furação ']);
 await buildRecipientDeliveryPreview(two, { ...input, selection: { ...input.selection, cells: ['Furação '] } });
 assert.deepEqual(two.scopes, [['Furação ']]);
 await assert.rejects(buildRecipientDeliveryPreview(two, { ...input, selection: { ...input.selection, cells: [' Furação '] } }), /REPORT_CELL_DENIED/);
});
test('malformed permitted scope fails closed before accessing data sources', async () => {
 for (const permitted of [null, [{ name: 'Corte' }], [''], [null]]) {
  const source = client(permitted);
  await assert.rejects(buildRecipientDeliveryPreview(source, { ...input, selection: { ...input.selection, cells: [] } }), /REPORT_RECIPIENT_CELL_DENIED/);
  assert.equal(source.scopes.length, 0);
 }
});

test('daily preview uses the recipient-scoped absence source and preserves the goals option', async () => {
 const calls = [];
 const source = { rpc: async (name, args) => {
  calls.push({ name, args });
  if (name === 'report_message_recipient_cells_v1') return { data: ['Corte'] };
  // v3: a lista do dia vem fora do relatório salvo, inclui o afastamento em aberto do cadastro
  // e os lotes que rodaram nas células e nos turnos autorizados.
  if (name === 'report_recipient_manual_source_v3') return { data: { id: 'manual', absenceDetails: true, report: { rows: [] },
   lots: [{ code: 'L-100', cells: [{ cell: 'Corte', shifts: ['1º Turno'] }], planned: 200, completed: 50, percent: 31.5, customers: 3, orders: 7, started_on: '2026-11-10', completed_on: null, status: 'in_progress' }],
   productionLots: [{ code: 'L-100', stages: [{ stage_code: 'cut', required_pieces: 200, completed_pieces: 50 }] }, { code: 'L-999' }], lotStages: true,
   absences: [
   { name: 'Pessoa permitida', reason: 'Motivo registrado', type: 'falta', cell_id: 'cut', cell_name: 'Corte', shift: '1º Turno' },
   { name: 'Pessoa afastada', reason: 'Licença registrada', type: 'afastamento', cell_id: 'cut', cell_name: 'Corte', shift: '1º Turno', started_on: '2026-11-01', ended_on: '2027-01-10' },
  ] } };
  assert.equal(name, 'report_recipient_source_rows_v1');
  const rows = args.p_source === 'cells' ? [{ id: 'cut', name: 'Corte', active: true }]
   : args.p_source === 'production_entries' ? [{ id: 'entry', cell: 'Corte', shift: '1º Turno', date: '2026-11-16', produced: 10, pieces_quantity: 10, metric_unit: 'pieces', approval_status: 'valid' }]
   : args.p_source === 'production_daily_goals' ? [{ id: 'goal', cell_name: 'Corte', shift: '1º Turno', date: '2026-11-16', metric_unit: 'pieces', target: 20 }] : [];
  return { data: { rows, count: null } };
 } };
 const result = await buildRecipientDeliveryPreview(source, { ...input, selection: { ...input.selection, reportType: 'daily_production', cells: ['Corte'], includeGoals: true } });
 assert.equal(result.hasProduction, true); assert.equal(result.includeGoals, true);
 assert.match(result.text, /Pessoa permitida/); assert.match(result.text, /Motivo registrado/); assert.match(result.text, /PRODUÇÃO E METAS POR CÉLULA/);
 assert.match(result.text, /🟠 \*AFASTAMENTOS\* — 1 pessoa\n▪️ \*Pessoa afastada\*\n  Corte · 1º Turno\n  Motivo: Licença registrada\n  Retorno: 10\/01\/2027/);
 // Lote selecionado no relatório: entra o andamento; o que a pessoa não recebe (L-999) não é citado.
 assert.match(result.text, /📦 \*ANDAMENTO DO LOTE\*\n▪️ \*Lote L-100\*\n  Andamento: 31,5%\n  Produzidas: 50 de 200 peças\n  Faltam: 150 peças/);
 assert.doesNotMatch(result.text, /L-999/); assert.equal(result.text.match(/METAS/g).length, 1);
 assert.deepEqual(calls.find(call => call.name === 'report_recipient_manual_source_v3').args, {
  p_actor: 'actor', p_sector: 'sector', p_profile: null, p_contact: 'contact', p_date: '2026-11-16', p_cells: ['Corte'], p_shifts: ['1º Turno'],
 });
 assert.ok(!calls.some(call => ['telegram_manual_report_v1', 'report_recipient_manual_source_v1', 'report_recipient_manual_source_v2'].includes(call.name)));
 for (const includeGoals of ['true', null, 1]) await assert.rejects(buildRecipientDeliveryPreview(source, { ...input, selection: { ...input.selection, includeGoals } }), /REPORT_CONFIGURATION_INVALID/);
});

test('banco ainda sem a v2: a prévia volta sozinha para a fonte antiga, com o mesmo escopo', async () => {
 const calls = [];
 const source = { rpc: async (name, args) => {
  calls.push({ name, args });
  if (name === 'report_message_recipient_cells_v1') return { data: ['Corte'] };
  if (['report_recipient_manual_source_v3', 'report_recipient_manual_source_v2'].includes(name)) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
  if (name === 'report_recipient_manual_source_v1') return { data: { id: 'manual', absenceDetails: true, report: { rows: [], absences: [
   { name: 'Pessoa da fonte antiga', reason: 'Motivo registrado', type: 'falta', cell_id: 'cut', cell_name: 'Corte', shift: '1º Turno' },
  ] } } };
  const rows = args.p_source === 'cells' ? [{ id: 'cut', name: 'Corte', active: true }]
   : args.p_source === 'production_entries' ? [{ id: 'entry', cell: 'Corte', shift: '1º Turno', date: '2026-11-16', produced: 10, pieces_quantity: 10, metric_unit: 'pieces', approval_status: 'valid' }] : [];
  return { data: { rows, count: null } };
 } };
 const result = await buildRecipientDeliveryPreview(source, { ...input, selection: { ...input.selection, reportType: 'daily_production', cells: ['Corte'] } });
 assert.match(result.text, /▪️ \*Pessoa da fonte antiga\*\n  Corte · 1º Turno\n  Falta · Motivo registrado/);
 assert.deepEqual(calls.filter(call => /manual_source/.test(call.name)).map(call => call.name), ['report_recipient_manual_source_v3', 'report_recipient_manual_source_v2', 'report_recipient_manual_source_v1']);
 assert.deepEqual(calls.find(call => call.name === 'report_recipient_manual_source_v1').args, calls.find(call => call.name === 'report_recipient_manual_source_v3').args);
 // Qualquer outro erro da v2 continua sendo erro: a fonte antiga não mascara falha de permissão.
 const denied = { rpc: async name => name === 'report_message_recipient_cells_v1' ? { data: ['Corte'] } : name === 'report_recipient_manual_source_v3' ? { data: null, error: { code: '42501', message: 'REPORT_RECIPIENT_CELL_DENIED' } } : { data: { rows: [{ id: 'cut', name: 'Corte', active: true }], count: null } } };
 await assert.rejects(buildRecipientDeliveryPreview(denied, { ...input, selection: { ...input.selection, reportType: 'daily_production', cells: ['Corte'] } }), /REPORT_RECIPIENT_CELL_DENIED/);
});
