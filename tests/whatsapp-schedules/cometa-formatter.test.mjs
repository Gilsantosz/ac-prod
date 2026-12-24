import test from 'node:test';
import assert from 'node:assert/strict';
import { cometaProgress, formatCometaProgressMessage, formatLotSummaryMessage, COMETA_MESSAGE_LIMIT } from '../../supabase/functions/_shared/productionReports/lotProgressMessage.mjs';
import { options, fixture, emptyFixture } from './cometa-fixture.mjs';

test('six-block colors match the model and reserve 100% for complete quantities', () => {
  const cases = [[0, '⬜⬜⬜⬜⬜⬜'], [15, '🟥⬜⬜⬜⬜⬜'], [16, '🟥⬜⬜⬜⬜⬜'], [63, '🟥🟥🟨🟨⬜⬜'],
    [81, '🟥🟥🟨🟨🟩⬜'], [86, '🟥🟥🟨🟨🟩⬜'], [89, '🟥🟥🟨🟨🟩⬜'], [100, '🟥🟥🟨🟨🟩🟩']];
  for (const [percent, bar] of cases) assert.deepEqual(cometaProgress(percent, 100), { percent, bar });
  assert.deepEqual(cometaProgress(999, 1000), { percent: 99, bar: '🟥🟥🟨🟨🟩⬜' });
  assert.deepEqual(cometaProgress(0, 0), { percent: null, bar: '⬜⬜⬜⬜⬜⬜' });
  for (const [done, total] of [[1, 0], [-1, 2], [3, 2], [1.5, 2], [NaN, 2], [0, Infinity]]) assert.throws(() => cometaProgress(done, total), /REPORT_QUERY_INCOMPLETE/);
});

test('exact lot snapshot keeps a cross-lot load together and every individual order', () => {
  assert.equal(formatCometaProgressMessage(fixture(), options).text, [
    '☄️ *Andamento dos lotes* | LSM',
    '',
    '*Atendimento geral · 56%*',
    '557 de 1.000 peças concluídas',
    '2 lotes · 3 pedidos · 1 carga',
    '',
    '📦 *Atendimento por lote*',
    '27001 🟥🟥🟨🟨🟩🟩 100% · 114/114 peças',
    '27002 🟥🟥🟨⬜⬜⬜ 50% · 443/886 peças',
    '',
    '*Cargas e seus pedidos*',
    '',
    '🚚 Carga 920001 · 56% · 514/914 peças',
    '📋 810001 · Lote 27001 · 114/114 · 100%',
    '📋 810001 · Lote 27002 · 400/800 · 50%',
    '',
    '*Pedidos sem carga cadastrada*',
    '📋 810003 · Lote 27002 · 43/86 · 50%',
    '',
    'Peças concluídas / previstas. A barra fica totalmente preenchida ao atingir 100%.',
  ].join('\n'));
});

test('overall attendance is weighted and original order identities are counted once', () => {
  const data = fixture();
  const text = formatCometaProgressMessage(data, options).text;
  assert.match(text, /Atendimento geral · 56%/); assert.doesNotMatch(text, /Atendimento geral · 75%/);
  assert.equal((text.match(/^🚚 Carga 920001 · /gm) || []).length, 1);
  assert.equal((text.match(/^📋 810001 · /gm) || []).length, 2);
  assert.equal((text.match(/^📋 810003 · /gm) || []).length, 1);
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
  assert.equal((result.text.match(/^📋 81000\d · /gmu) || []).length, 3);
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
  assert.equal((result.text.match(/^📋 810\d{3} · Lote /gmu) || []).length, 208);
  assert.equal((result.text.match(/^🚚 Carga /gm) || []).length, 85);
  assert.equal((result.text.match(/^270\d{2} /gm) || []).length, 7);
  assert.ok(result.text.length <= COMETA_MESSAGE_LIMIT);
  const enormous = structuredClone(data); enormous.sector_name = 'S'.repeat(COMETA_MESSAGE_LIMIT);
  assert.throws(() => formatCometaProgressMessage(enormous, options), /REPORT_MESSAGE_TOO_LONG/);
});

const summaryOptions = { ...options, reference: '2026-11-16T14:30:48Z' };
test('lot summary shows only what is missing, oldest lot first, with loads and orders', () => {
  const data = fixture();
  data.lots.push({ batch_id: 'batch-c', general_lot_code: '27003', planned: 10, completed: 9 }, { batch_id: 'batch-d', general_lot_code: '27004', planned: 1200, completed: 0 });
  data.orders.push({ batch_id: 'batch-c', order_number: '810004', load_code: '920002', planned: 10, completed: 9 }, { batch_id: 'batch-d', order_number: '810005', load_code: '920003', planned: 1200, completed: 0 });
  data.totals = { planned: 2210, completed: 566, lot_count: 4, order_count: 5, load_count: 3 };
  const dates = [{ batch_id: 'batch-b', started_on: null, imported_on: '2026-11-15' }, { batch_id: 'batch-c', started_on: '2026-11-04', imported_on: '2026-11-01' }, { batch_id: 'batch-d', imported_on: '2026-11-16', status: 'scheduled' }];
  const { text, hasProduction } = formatLotSummaryMessage(data, { ...summaryOptions, dates });
  assert.equal(hasProduction, true);
  assert.equal(text, [
    '☄️ *Andamento dos lotes*', 'LSM · posição de 16/11 às 11:30', '',
    '*Faltam 444 peças para fechar 2 lotes*', '🟩🟩🟩🟩🟩⬜⬜⬜⬜⬜ 50%', '452 de 896 peças prontas', '',
    '📦 *Lote 27003 · falta 1*', 'Aberto há 12 dias · 90% pronto', '📋 Pedido 810004 · 🚚 Carga 920002: 1', '',
    '📦 *Lote 27002 · faltam 443*', 'Aberto há 1 dia · 50% pronto', '📋 Pedido 810001 · 🚚 Carga 920001: 400', '📋 Pedido 810003 · sem carga: 43', '',
    '⏳ *Não iniciados · 1 lote*', '1.200 peças: 27004', '',
    '✅ *Concluídos · 1 lote*', '114 peças: 27001', '',
    '🚚 *3 cargas*', '0 prontas · 2 em andamento · 1 não iniciada', '1 pedido sem carga cadastrada',
  ].join('\n'));
  assert.ok(text.split('\n').every(line => line.length <= 60));
  assert.doesNotMatch(text, /COMETA/i);
});

test('lot summary limits orders and lots without hiding the remainder', () => {
  const data = emptyFixture();
  data.lots = Array.from({ length: 14 }, (_, index) => ({ batch_id: `b${index}`, general_lot_code: String(27001 + index), planned: 0, completed: 0 }));
  data.orders = data.lots.flatMap((lot, index) => Array.from({ length: 8 }, (_, order) => {
    lot.planned += 100; lot.completed += 50 - order;
    return { batch_id: lot.batch_id, order_number: String(810000 + index * 10 + order), load_code: String(920000 + index), planned: 100, completed: 50 - order };
  }));
  data.totals = { planned: 11200, completed: data.lots.reduce((sum, lot) => sum + lot.completed, 0), lot_count: 14, order_count: 112, load_count: 14 };
  const { text } = formatLotSummaryMessage(data, summaryOptions);
  const detailed = (text.match(/^📦 \*Lote /gm) || []).length, hidden = Number(text.match(/\+ (\d+) lotes em andamento/)[1]);
  assert.equal(detailed + hidden, 14); assert.ok(text.length <= 3700);
  assert.equal((text.match(/^\+ 3 pedidos$/gm) || []).length, detailed);
  assert.match(text, /📋 Pedido 810007 · 🚚 Carga 920000: 57\n📋 Pedido 810006/);
});

test('lot summary stays honest at the edges and rejects inconsistent sources', () => {
  assert.match(formatLotSummaryMessage(emptyFixture(), summaryOptions).text, /Nenhum lote com peças disponível/);
  assert.equal(formatLotSummaryMessage(emptyFixture(), summaryOptions).hasProduction, false);
  const idle = fixture(); idle.lots.forEach(row => { row.completed = 0; }); idle.orders.forEach(row => { row.completed = 0; }); idle.totals.completed = 0;
  assert.match(formatLotSummaryMessage(idle, summaryOptions).text, /Nenhum lote em andamento[\s\S]*Sem peça pronta · 2 lotes\*\n1\.000 peças: 27001 e 27002[\s\S]*0 em andamento · 1 sem peça pronta/);
  const mixed = formatLotSummaryMessage(idle, { ...summaryOptions, dates: [{ batch_id: 'batch-a', status: 'in_progress' }, { batch_id: 'batch-b', status: 'scheduled' }] }).text;
  assert.match(mixed, /🔧 \*Iniciados, sem peça pronta · 1 lote\*\n114 peças: 27001\n\n⏳ \*Não iniciados · 1 lote\*\n886 peças: 27002/u);
  assert.match(mixed, /0 prontas · 0 em andamento · 1 sem peça pronta/);
  const done = fixture(); done.lots.forEach(row => { row.completed = row.planned; }); done.orders.forEach(row => { row.completed = row.planned; }); done.totals.completed = 1000;
  assert.match(formatLotSummaryMessage(done, summaryOptions).text, /Todos os lotes estão concluídos/);
  const almost = fixture(); almost.lots = [{ batch_id: 'batch-b', general_lot_code: '27002', planned: 1000, completed: 999 }];
  almost.orders = [{ batch_id: 'batch-b', order_number: '810001', load_code: '920001', planned: 1000, completed: 999 }]; almost.totals = { planned: 1000, completed: 999, lot_count: 1, order_count: 1, load_count: 1 };
  assert.match(formatLotSummaryMessage(almost, summaryOptions).text, /Falta 1 peça para fechar 1 lote\*\n🟩{9}⬜ 99%/u);
  const future = [{ batch_id: 'batch-b', imported_on: '2026-11-20' }];
  assert.doesNotMatch(formatLotSummaryMessage(fixture(), { ...summaryOptions, dates: future }).text, /Aberto/);
  const secret = fixture(); secret.orders[1].customer_name = 'PRIVATE CUSTOMER';
  assert.doesNotMatch(formatLotSummaryMessage(secret, { ...summaryOptions, dates: [{ batch_id: 'batch-b', customer: 'PRIVATE CUSTOMER', imported_on: '2026-11-10' }] }).text, /PRIVATE/);
  const broken = fixture(); broken.totals.planned += 1;
  assert.throws(() => formatLotSummaryMessage(broken, summaryOptions), /REPORT_SOURCE_CHANGED/);
});
