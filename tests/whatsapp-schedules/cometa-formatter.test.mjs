import test from 'node:test';
import assert from 'node:assert/strict';
import { cometaProgress, formatCometaProgressMessage, COMETA_MESSAGE_LIMIT } from '../../supabase/functions/_shared/productionReports/lotProgressMessage.mjs';
import { options, fixture, emptyFixture } from './cometa-fixture.mjs';

test('six-block colors match the model and reserve 100% for complete quantities', () => {
  const cases = [[0, '⬜⬜⬜⬜⬜⬜'], [15, '🟥⬜⬜⬜⬜⬜'], [16, '🟥⬜⬜⬜⬜⬜'], [63, '🟥🟥🟨🟨⬜⬜'],
    [81, '🟥🟥🟨🟨🟩⬜'], [86, '🟥🟥🟨🟨🟩⬜'], [89, '🟥🟥🟨🟨🟩⬜'], [100, '🟥🟥🟨🟨🟩🟩']];
  for (const [percent, bar] of cases) assert.deepEqual(cometaProgress(percent, 100), { percent, bar });
  assert.deepEqual(cometaProgress(999, 1000), { percent: 99, bar: '🟥🟥🟨🟨🟩⬜' });
  assert.deepEqual(cometaProgress(0, 0), { percent: null, bar: '⬜⬜⬜⬜⬜⬜' });
  for (const [done, total] of [[1, 0], [-1, 2], [3, 2], [1.5, 2], [NaN, 2], [0, Infinity]]) assert.throws(() => cometaProgress(done, total), /REPORT_QUERY_INCOMPLETE/);
});

test('exact COMETA snapshot keeps a cross-lot load together and every individual order', () => {
  assert.equal(formatCometaProgressMessage(fixture(), options).text, [
    '☄️ COMETA | LeoFlow · LSM',
    'Andamento de lotes, pedidos e cargas',
    '',
    'Atendimento geral · 56%',
    '557 de 1.000 peças concluídas',
    '2 lotes · 3 pedidos · 1 carga',
    '',
    '📦 Atendimento por lote',
    '27001 🟥🟥🟨🟨🟩🟩 100% · 114/114 peças',
    '27002 🟥🟥🟨⬜⬜⬜ 50% · 443/886 peças',
    '',
    '🚚 Cargas e seus pedidos',
    '',
    'Carga 920001 · 56% · 514/914 peças',
    '810001 · Lote 27001 · 114/114 · 100%',
    '810001 · Lote 27002 · 400/800 · 50%',
    '',
    '📋 Pedidos sem carga cadastrada',
    '810003 · Lote 27002 · 43/86 · 50%',
    '',
    'Peças concluídas / previstas. A barra fica totalmente preenchida ao atingir 100%.',
  ].join('\n'));
});

test('overall attendance is weighted and original order identities are counted once', () => {
  const data = fixture();
  const text = formatCometaProgressMessage(data, options).text;
  assert.match(text, /Atendimento geral · 56%/); assert.doesNotMatch(text, /Atendimento geral · 75%/);
  assert.equal((text.match(/^Carga 920001 · /gm) || []).length, 1);
  assert.equal((text.match(/^810001 · /gm) || []).length, 2);
  assert.equal((text.match(/^810003 · /gm) || []).length, 1);
  data.orders.push(structuredClone(data.orders[0]));
  assert.throws(() => formatCometaProgressMessage(data, options), /REPORT_QUERY_INCOMPLETE/);
});

test('no assignments, zero completion, missing quantities and no current source time remain honest', () => {
  const data = fixture(); data.source_updated_at = null;
  data.orders.forEach(row => { row.completed = 0; row.load_code = null; });
  data.lots.forEach(row => { row.completed = 0; });
  data.totals.completed = 0; data.totals.load_count = 0;
  const result = formatCometaProgressMessage(data, options);
  assert.equal(result.hasProduction, true); assert.match(result.text, /Atendimento geral · 0%/);
  assert.match(result.text, /Nenhuma carga cadastrada/); assert.match(result.text, /Pedidos sem carga cadastrada/);
  assert.equal((result.text.match(/^81000\d · /gm) || []).length, 3);
  assert.doesNotMatch(result.text, /Atualização|Simulação|Carga null|Carga undefined/);
  const empty = emptyFixture();
  assert.equal(formatCometaProgressMessage(empty, options).hasProduction, false);
});

test('private fields stay out of text and unexpected inconsistent source data fails closed', () => {
  const data = fixture(); data.customer_name = 'PRIVATE CUSTOMER'; data.notes = 'PRIVATE NOTES';
  data.orders.forEach(row => { row.customer_name = 'PRIVATE CUSTOMER'; row.phone = 'PRIVATE PHONE'; });
  assert.doesNotMatch(formatCometaProgressMessage(data, options).text, /PRIVATE/);
  const changes = [value => { value.lots.push({ ...value.lots[0] }); }, value => { value.orders[0].batch_id = 'foreign'; },
    value => { value.totals.planned += 1; }, value => { value.totals.order_count += 1; }, value => { value.totals.load_count += 1; },
    value => { value.orders[0].completed = null; }, value => { value.orders[0].planned = '114'; },
    value => { value.lots[0].completed = 115; }, value => { value.source_updated_at = 'no timestamp'; },
    value => { value.scope_cells.push('Corte'); }];
  for (const mutate of changes) {
    const changed = fixture(); mutate(changed);
    assert.throws(() => formatCometaProgressMessage(changed, options), /REPORT_(QUERY_INCOMPLETE|SOURCE_CHANGED|CELL_DENIED)/);
  }
});

test('the complete 208-order 85-load population fits without omitting individual lines', () => {
  const data = emptyFixture();
  data.lots = Array.from({ length: 7 }, (_, index) => ({ batch_id: `batch-${index}`, general_lot_code: String(27001 + index), planned: 0, completed: 0 }));
  data.orders = Array.from({ length: 208 }, (_, index) => {
    const lot = data.lots[index % 7]; lot.planned += 114; lot.completed += 57;
    return { batch_id: lot.batch_id, order_number: String(810001 + index), load_code: String(920001 + index % 85), planned: 114, completed: 57 };
  });
  data.totals = { planned: 208 * 114, completed: 208 * 57, lot_count: 7, order_count: 208, load_count: 85 };
  const result = formatCometaProgressMessage(data, options);
  assert.equal((result.text.match(/^810\d{3} · Lote /gm) || []).length, 208);
  assert.equal((result.text.match(/^Carga /gm) || []).length, 85);
  assert.equal((result.text.match(/^270\d{2} /gm) || []).length, 7);
  assert.ok(result.text.length <= COMETA_MESSAGE_LIMIT);
  const enormous = structuredClone(data); enormous.sector_name = 'S'.repeat(COMETA_MESSAGE_LIMIT);
  assert.throws(() => formatCometaProgressMessage(enormous, options), /REPORT_MESSAGE_TOO_LONG/);
});
