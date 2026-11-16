import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchLotProgressMessage } from '../../supabase/functions/_shared/productionReports/lotProgressMessage.mjs';

const options = { cells: ['Corte'], sector: { id: 'sector-a', name: 'Setor de teste' }, reference: '2026-11-16T14:30:48Z' };
const lot = (index = 1, extra = {}) => ({ id: `lot-${String(index).padStart(4, '0')}`, lot_code: `LT-${String(index).padStart(4, '0')}`, current_cell: 'Corte', current_stage: 'cut', status: 'in_progress', planned_quantity: 10, updated_at: '2026-11-16T12:30:42Z', ...extra });
const fact = (index = 1, extra = {}) => ({ reading_id: `read-${String(index).padStart(5, '0')}`, lot_id: 'lot-0001', cell_name: 'Corte', step_code_canonico: 'cut', quantity: 2, unit_of_measure: 'pecas', read_at: '2026-11-16T12:32:59Z', status: 'approved', ...extra });
function client(lots = [lot()], facts = [fact()], config = {}) {
  const calls = [];
  return { calls, rpc() { throw new Error('No batch-wide RPC is allowed'); }, from(table) {
    assert.ok(['production_lots', 'collection_stage_facts'].includes(table));
    const filters = []; const orders = []; let columns;
    const query = {
      select(value) { columns = value; return query; },
      in(key, values) { filters.push(row => values.includes(row[key])); calls.push({ table, key, values }); return query; },
      eq(key, value) { filters.push(row => row[key] === value); return query; },
      not(key, operator, value) { assert.equal(operator, 'in'); const values = value.slice(1, -1).split(','); filters.push(row => !values.includes(row[key])); return query; },
      order(key) { orders.push(key); return query; },
      async range(from, to) {
        calls.push({ table, from, to, columns });
        if (config.fail?.(table, from)) return { error: new Error('synthetic database error'), data: null };
        if (config.nullData) return { error: null, data: null };
        const records = (table === 'production_lots' ? lots : facts).filter(row => filters.every(filter => filter(row))).sort((a, b) => {
          for (const key of orders) { if (a[key] < b[key]) return -1; if (a[key] > b[key]) return 1; } return 0;
        });
        let data = records.slice(from, to + 1);
        if (config.mutate) data = config.mutate(table, from, data);
        return { error: null, data, count: config.missingCount ? null : records.length };
      },
    }; return query;
  } };
}

test('current lots and approved reading volumes stay inside authorized cells without global percentages or personal data', async () => {
  const db = client([lot(1, { progress_percent: 99, customer_name: 'Private customer', notes: 'Private note' }), lot(2, { current_cell: 'Other' }), lot(3, { status: 'shipped' })],
    [fact(), fact(2, { quantity: 3 }), fact(3, { cell_name: 'Other', quantity: 999 }), fact(4, { status: 'rejected', quantity: 800 }), fact(5, { lot_id: 'other-sector-lot', quantity: 700 })]);
  const result = await fetchLotProgressMessage(db, options);
  assert.equal(result.reportType, 'lot_progress'); assert.equal(result.hasProduction, true);
  assert.match(result.text, /Lote LT-0001 • Em andamento/);
  assert.match(result.text, /Célula atual: Corte • Etapa: Corte/);
  assert.match(result.text, /Leituras aprovadas • Corte \/ Corte: 5 peças/);
  assert.match(result.text, /não representam peças únicas nem avanço completo/);
  assert.doesNotMatch(result.text, /Private|LT-0002|LT-0003|999|800|700|99%/);
  assert.ok(db.calls.some(call => call.table === 'production_lots' && call.key === 'current_cell' && call.values[0] === 'Corte'));
  assert.ok(db.calls.some(call => call.table === 'collection_stage_facts' && call.key === 'cell_name' && call.values[0] === 'Corte'));
  for (const call of db.calls.filter(call => call.columns)) assert.doesNotMatch(call.columns, /customer|operator|notes|progress_percent/);
});

test('uses source timestamps to minute precision and remains stable across preview/send clocks', async () => {
  const first = await fetchLotProgressMessage(client(), options);
  const later = await fetchLotProgressMessage(client(), { ...options, reference: '2026-12-01T00:00:00Z' });
  assert.equal(first.text, later.text); assert.match(first.text, /16\/11\/2026,? 09:32/); assert.doesNotMatch(first.text, /09:32:59/);
  const noTimestamp = await fetchLotProgressMessage(client([lot(1, { updated_at: null })], []), options);
  assert.doesNotMatch(noTimestamp.text, /2026/);
});

test('empty scope is denied and an empty result remains explanatory and clock-independent', async () => {
  await assert.rejects(fetchLotProgressMessage(client(), { ...options, cells: [] }), /REPORT_RECIPIENT_CELL_DENIED/);
  const empty = await fetchLotProgressMessage(client([], []), options);
  const later = await fetchLotProgressMessage(client([], []), { ...options, reference: '2099-01-01' });
  assert.equal(empty.hasProduction, false); assert.equal(empty.text, later.text); assert.match(empty.text, /Nenhum lote ativo/);
});

test('paginates all eligible lots, renders at most20 and reports the exact remaining count', async () => {
  const db = client(Array.from({ length: 401 }, (_, index) => lot(index + 1)), []);
  const result = await fetchLotProgressMessage(db, options);
  assert.equal((result.text.match(/^Lote /gm) || []).length, 20);
  assert.match(result.text, /Exibidos 20 de 401 lotes.*381 não exibidos/);
  assert.deepEqual(db.calls.filter(call => call.table === 'production_lots' && call.from !== undefined).map(call => call.from), [0, 200, 400]);
  assert.ok(result.text.length < 12000);
});

test('distinguishes exactly1000 rows from truncation and labels the query ceiling', async () => {
  const exact = await fetchLotProgressMessage(client(Array.from({ length: 1000 }, (_, i) => lot(i + 1)), []), options);
  assert.doesNotMatch(exact.text, /há outros lotes além desse limite/);
  const truncated = await fetchLotProgressMessage(client(Array.from({ length: 1005 }, (_, i) => lot(i + 1)), []), options);
  assert.match(truncated.text, /Exibidos 20 de 1\.005 lotes.*985 não exibidos/);
  assert.match(truncated.text, /primeiros 1.000 lotes/);
});

test('a truncated reading query omits totals instead of presenting an incomplete sum as production', async () => {
  const rows = Array.from({ length: 1001 }, (_, i) => fact(i + 1));
  const result = await fetchLotProgressMessage(client([lot()], rows), options);
  assert.equal(result.hasProduction, true); assert.match(result.text, /mais de 1.000 leituras; totais por etapa não exibidos/);
  assert.doesNotMatch(result.text, /Leituras aprovadas •|2\.000 peças/);
});

test('the sentinel proves truncation without inventing a total when count metadata is unavailable', async () => {
  const result = await fetchLotProgressMessage(client(Array.from({ length: 1005 }, (_, i) => lot(i + 1)), [], { missingCount: true }), options);
  assert.match(result.text, /pelo menos 981 outros não exibidos/);
  assert.match(result.text, /Total exato indisponível/);
  assert.doesNotMatch(result.text, /de 1\.005 lotes/);
});

test('separates recorded units and treats unknown/invalid volumes as unavailable without inventing progress', async () => {
  const separate = await fetchLotProgressMessage(client([lot()], [fact(), fact(2, { quantity: 3, unit_of_measure: 'chapas' })]), options);
  assert.match(separate.text, /2 peças/); assert.match(separate.text, /3 chapas/); assert.doesNotMatch(separate.text, /5 peças|5 chapas|%/);
  const invalid = await fetchLotProgressMessage(client([lot(1, { planned_quantity: null })], [fact(1, { quantity: null })]), options);
  assert.match(invalid.text, /Volume indisponível/); assert.doesNotMatch(invalid.text, /Quantidade planejada|0 peças|%/);
});

test('query failures, null responses, overlapping pages and out-of-scope rows fail closed', async () => {
  await assert.rejects(fetchLotProgressMessage(client([], [], { nullData: true }), options), /REPORT_QUERY_INCOMPLETE/);
  await assert.rejects(fetchLotProgressMessage(client([lot()], [], { fail: table => table === 'collection_stage_facts' }), options), /REPORT_QUERY_INCOMPLETE/);
  const lots = Array.from({ length: 201 }, (_, index) => lot(index + 1));
  await assert.rejects(fetchLotProgressMessage(client(lots, [], { fail: (table, from) => table === 'production_lots' && from === 200 }), options), /REPORT_QUERY_INCOMPLETE/);
  await assert.rejects(fetchLotProgressMessage(client(lots, [], { mutate: (table, from, data) => table === 'production_lots' && from === 200 ? [lot(1)] : data }), options), /REPORT_QUERY_INCOMPLETE/);
  await assert.rejects(fetchLotProgressMessage(client([lot()], [fact()], { mutate: (table, _from, data) => table === 'collection_stage_facts' ? data.map(row => ({ ...row, cell_name: 'Forbidden' })) : data }), options), /REPORT_CELL_DENIED/);
});
