import test from 'node:test';
import assert from 'node:assert/strict';
import { productionAlertsMessage } from '../../supabase/functions/_shared/productionReports/productionAlertsMessage.mjs';
import { buildReportSnapshot } from '../../supabase/functions/_shared/productionReports/reportData.mjs';

const row = (overrides = {}) => ({ cell: 'Corte', metric_unit: 'pieces', unitLabel: 'peças', entries: 1, realized: 50,
  target: 100, efficiencyTarget: 50, downtime: 0, scrap: 0, missingTargets: 0, measurementPending: 0, ...overrides });
const snapshot = (rows = [row()], cells = ['Corte']) => ({ coverage: { complete: true }, filters: { cells, shifts: ['1º Turno'] },
  productiveDate: '2026-11-16', sector: { id: 'sector-a', name: 'Setor de teste' }, summary: { byCell: rows } });

test('limits alerts to recipient-authorized cells and never incorporates private source fields', () => {
  const input = snapshot([row({ notes: 'PRIVATE-NOTE', operator: 'PRIVATE-OPERATOR', phone: '+5511888877777' }), row({ cell: 'Forbidden', realized: 123456, downtime: 98765 })]);
  input.privateReport = 'PRIVATE-REPORT'; input.summary.customer_name = 'PRIVATE-CUSTOMER';
  const result = productionAlertsMessage(input);
  assert.equal(result.reportType, 'production_alerts'); assert.equal(result.hasProduction, true);
  assert.match(result.text, /Corte · peças/); assert.match(result.text, /50% \(50 de 100 peças\)/);
  assert.doesNotMatch(result.text, /PRIVATE|5511888877777|Forbidden|123456|98765/);
});

test('a configured goal without recorded production cannot fabricate a stopped-line or low-production alert', () => {
  for (const target of [100, 0, null, -10]) {
    const result = productionAlertsMessage(snapshot([row({ entries: 0, realized: 0, target, efficiencyTarget: 0 })]));
    assert.equal(result.hasProduction, false); assert.match(result.emptyReason, /Nenhum alerta produtivo/);
    assert.doesNotMatch(result.text, /Atingimento parcial:|Meta comparável indisponível|Paradas registradas|Refugo registrado/);
  }
});

test('measured production with missing, zero or invalid goals reports unavailable comparison without inventing attainment', () => {
  for (const target of [null, undefined, 0, -10, NaN, Infinity, '100']) {
    const result = productionAlertsMessage(snapshot([row({ target })]));
    assert.match(result.text, /Meta comparável indisponível/);
    assert.doesNotMatch(result.text, /Atingimento parcial:|NaN|Infinity|100%/);
  }
  const mixed = productionAlertsMessage(snapshot([row({ target: 100, missingTargets: 1 })]));
  assert.match(mixed.text, /Meta comparável indisponível/); assert.doesNotMatch(mixed.text, /Atingimento parcial:/);
});

test('pending measurement and absent or non-finite attainment remain unavailable', () => {
  for (const input of [row({ measurementPending: 1 }), ...[null, undefined, NaN, Infinity, '50'].map(efficiencyTarget => row({ efficiencyTarget }))]) {
    const result = productionAlertsMessage(snapshot([input]));
    assert.match(result.text, /Medição incompleta/); assert.doesNotMatch(result.text, /Atingimento parcial:|NaN|Infinity/);
  }
});

test('invalid measured quantities or negative attainment must not become factual partial-attainment claims', () => {
  for (const input of [row({ efficiencyTarget: -5 }), row({ realized: null }), row({ realized: NaN }), row({ realized: Infinity }), row({ realized: -1 })]) {
    const result = productionAlertsMessage(snapshot([input]));
    assert.match(result.text, /Medição incompleta|Meta comparável indisponível/);
    assert.doesNotMatch(result.text, /Atingimento parcial:|NaN|Infinity|\(-1 de/);
  }
});

test('downtime and scrap are factual positive quantities with their units, not inferred zeros or stoppages', () => {
  const result = productionAlertsMessage(snapshot([row({ realized: 100, efficiencyTarget: 100, downtime: 12.5, scrap: 3 })]));
  assert.match(result.text, /Paradas registradas: 12,5 min\./); assert.match(result.text, /Refugo registrado: 3 peças\./);
  assert.doesNotMatch(result.text, /Atingimento parcial:/);
  for (const missing of [null, undefined, NaN, -1, '12']) {
    const clean = productionAlertsMessage(snapshot([row({ realized: 100, efficiencyTarget: 100, downtime: missing, scrap: missing })]));
    assert.equal(clean.hasProduction, false);
    assert.doesNotMatch(clean.text, /Paradas registradas|Refugo registrado/);
  }
});

test('different measurement units remain separate and do not produce a combined total', () => {
  const result = productionAlertsMessage(snapshot([row({ metric_unit: 'meters', unitLabel: 'metros', realized: 30, target: 60, efficiencyTarget: 50 }), row()]));
  assert.match(result.text, /30 de 60 metros/); assert.match(result.text, /50 de 100 peças/);
  assert.doesNotMatch(result.text, /80 de 160|TOTAIS|80 peças|80 metros/);
});

test('complete-source proof is required and empty authorized results remain stable', () => {
  for (const coverage of [undefined, {}, { complete: false }]) assert.throws(() => productionAlertsMessage({ ...snapshot(), coverage }), /REPORT_QUERY_INCOMPLETE/);
  const empty = productionAlertsMessage(snapshot([], []));
  const healthy = productionAlertsMessage(snapshot([row({ realized: 100, efficiencyTarget: 100 })]));
  assert.equal(empty.hasProduction, false); assert.equal(healthy.hasProduction, false);
  assert.equal(empty.text, productionAlertsMessage({ ...snapshot([], []), generatedAt: '2099-01-01T00:00:00Z' }).text);
});

test('ordering is deterministic, input is unchanged and more than20 alerts are disclosed', () => {
  const rows = Array.from({ length: 24 }, (_, index) => row({ cell: `Célula ${String(index).padStart(2, '0')}` }));
  const cells = rows.map(item => item.cell); const input = snapshot(rows, cells); const before = structuredClone(input);
  const result = productionAlertsMessage(input);
  assert.deepEqual(input, before);
  assert.equal(result.text, productionAlertsMessage(snapshot([...rows].reverse(), [...cells].reverse())).text);
  assert.equal((result.text.match(/🔹/g) || []).length, 20); assert.match(result.text, /Mais 4 célula\(s\)\/unidade\(s\) com alertas/);
});

test('registry trailing whitespace survives canonical snapshot construction and recipient scope comparison', () => {
  const cell = 'Furação ';
  const context = { id: 'sector-a', name: 'Setor de teste', active: true };
  const period = { date: '2026-11-16', from: '2026-11-16', to: '2026-11-16', timezone: 'America/Sao_Paulo', cells: [cell], shifts: ['1º Turno'], mode: 'current_day' };
  const data = { cells: [{ id: 'cell-a', name: cell, active: true }], calendar: [],
    entries: [{ id: 'entry-a', date: period.date, cell, shift: '1º Turno', produced: 5, metric_unit: 'pieces', approval_status: 'valid', scrap: 0, downtime: 1 }],
    goals: [{ id: 'goal-a', date: period.date, cell_name: cell, shift: '1º Turno', target: 10, capacity: 20, metric_unit: 'pieces' }] };
  const canonical = buildReportSnapshot(data, period, context);
  assert.deepEqual(canonical.filters.cells, [cell]); assert.ok(canonical.summary.byCell.every(item => item.cell === cell));
  const result = productionAlertsMessage(canonical);
  assert.equal(result.hasProduction, true); assert.match(result.text, /Furação · peças/); assert.match(result.text, /Paradas registradas: 1 min/);
});
