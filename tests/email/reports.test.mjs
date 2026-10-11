import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchReportDataForType } from '../../supabase/functions/send-scheduled-reports/reportFetcher.ts';
import { renderReportFragmentHtml } from '../../supabase/functions/send-scheduled-reports/reportRenderer.ts';
import { generateReportCsv } from '../../supabase/functions/send-scheduled-reports/excelGenerator.ts';
import { emailReportGenerationFailure } from '../../supabase/functions/_shared/emailReportErrors.mjs';

function database({ failOrders = false } = {}) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const tables = {
    production_lots: [
      { id: 'late', lot_code: 'LATE', current_cell: 'Corte LSM', status: 'in_progress', production_order_id: 'past' },
      { id: 'today', current_cell: 'Corte LSM', status: 'in_progress', production_order_id: 'today' },
      { id: 'done', current_cell: 'Corte LSM', status: 'completed', production_order_id: 'past' },
      { id: 'cancelled', current_cell: 'Corte LSM', status: 'cancelled', production_order_id: 'past' },
      { id: 'stage-done', current_cell: 'Corte LSM', status: 'in_progress', current_stage: 'completed', production_order_id: 'past' },
      { id: 'no-date', current_cell: 'Corte LSM', status: 'in_progress', production_order_id: 'undated' },
      { id: 'legacy', lot_code: 'LEGACY', current_cell: 'Corte LSM', status: 'in_progress', order_id: 'legacy-order' },
      { id: 'other-sector', current_cell: 'Corte CS', status: 'in_progress', production_order_id: 'cs-order' },
    ],
    production_orders: [
      { id: 'past', order_code: 'ORDER-PAST', delivery_date: '2020-01-01', finalization_date: null },
      { id: 'today', delivery_date: today },
      { id: 'undated', delivery_date: null },
      { id: 'legacy-order', order_code: 'ORDER-LEGACY', delivery_date: null, finalization_date: '2020-02-01' },
      { id: 'cs-order', order_code: 'SECRET-CS', delivery_date: '2020-01-01' },
    ],
    occurrences: [{ id: 'lsm', cell: 'Corte LSM', status: 'open' }, { id: 'cs', cell: 'Corte CS', status: 'open' }],
  };
  const calls = [];
  const client = { from(table) {
    const filters = []; let columns = '*'; let range = [0, 999];
    const q = {
      select(value) { columns = value; return q; }, order() { return q; },
      in(field, values) { filters.push({ field, values }); return q; },
      eq(field, value) { filters.push({ field, values: [value] }); return q; },
      range(a, b) { range = [a, b]; return q; },
      // Model the real schema: delivery_date is not a production_lots column.
      lt(field) { assert.notEqual(`${table}.${field}`, 'production_lots.delivery_date'); return q; },
      then(resolve) {
        calls.push({ table, columns, filters });
        assert.equal(columns.includes('production_orders('), false, 'ambiguous relation must not be embedded');
        const rows = tables[table].filter(row => filters.every(f => f.values.includes(row[f.field]))).slice(range[0], range[1] + 1);
        return resolve({ data: rows, error: failOrders && table === 'production_orders' ? { code: '42703' } : null });
      },
    }; return q;
  } };
  return { client, calls };
}

test('executive email uses the order deadline and excludes due-today, completed and other-sector lots', async () => {
  const { client, calls } = database();
  const summary = await fetchReportDataForType(client, 'executive_summary', { cell_filter: ['Corte LSM'] });
  assert.equal(summary.delayedCount, 2);
  assert.deepEqual(summary.activeOccurrences.map(o => o.id), ['lsm']);
  assert.ok(calls.some(c => c.table === 'production_orders'));
  assert.ok(calls.filter(c => c.table === 'production_orders').every(c => !c.filters[0].values.includes('cs-order')));
  assert.match(renderReportFragmentHtml('executive_summary', summary), /Lotes em Atraso Ativos/);
});

test('delayed lots preserve both real order links and display the same deadline in HTML and CSV', async () => {
  const { client } = database();
  const lots = await fetchReportDataForType(client, 'lots_delayed', { cell_filter: ['Corte LSM'] });
  assert.deepEqual(lots.map(l => l.id), ['late', 'legacy']);
  assert.deepEqual(lots.map(l => l.delivery_date), ['2020-01-01', '2020-02-01']);
  assert.match(renderReportFragmentHtml('lots_delayed', lots), /ORDER-LEGACY/);
  assert.match(generateReportCsv('lots_delayed', lots, {}), /2020-02-01/);
});

test('order-query failure aborts generation and is recorded as a failure, preserving permission blocks separately', async () => {
  const { client } = database({ failOrders: true });
  let failure;
  try { await fetchReportDataForType(client, 'executive_summary', { cell_filter: ['Corte LSM'] }); }
  catch (error) { failure = emailReportGenerationFailure(error); }
  assert.equal(failure.status, 'failed');
  assert.equal(failure.delivery_state, 'failed');
  assert.match(failure.error_message, /REPORT_QUERY_INCOMPLETE/);
  const denied = emailReportGenerationFailure(new Error('REPORT_RECIPIENT_CELL_DENIED'));
  assert.equal(denied.status, 'blocked');
  assert.equal(denied.delivery_state, 'failed');
  assert.match(denied.error_message, /não tem acesso/);
  assert.equal(emailReportGenerationFailure(new Error('credential=secret-private')).error_message.includes('secret-private'), false);
});
