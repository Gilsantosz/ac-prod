const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
const label = value => String(value || '').replace(/[\r\n\t*_`<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
const format = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });

/** Facts from the same authorized production/goal snapshot used by the panel. */
export function productionAlertsMessage(snapshot) {
  if (snapshot.coverage?.complete !== true) throw new Error('REPORT_QUERY_INCOMPLETE');
  const allowed = new Set(snapshot.filters.cells);
  const rows = (snapshot.summary.byCell || []).filter(row => allowed.has(row.cell))
    .sort((a, b) => a.cell.localeCompare(b.cell, 'pt-BR') || String(a.metric_unit).localeCompare(String(b.metric_unit)));
  const alerts = [];
  for (const row of rows) {
    const facts = [];
    // No recorded quantity is not proof that a line stopped. Only include
    // measured production rows; never invent activity from a configured goal.
    const recorded = number(row.entries) > 0 || number(row.realized) > 0;
    if (!recorded) continue;
    if (number(row.downtime) > 0) facts.push(`Paradas registradas: ${format(row.downtime)} min.`);
    if (number(row.scrap) > 0) facts.push(`Refugo registrado: ${format(row.scrap)} ${label(row.unitLabel)}.`);
    if (row.missingTargets || !(number(row.target) > 0)) facts.push('Meta comparável indisponível neste recorte.');
    else if (row.measurementPending || number(row.efficiencyTarget) === null || row.efficiencyTarget < 0
      || number(row.realized) === null || row.realized < 0) facts.push('Medição incompleta: atingimento indisponível.');
    else if (row.efficiencyTarget < 100) facts.push(`Atingimento parcial: ${format(row.efficiencyTarget)}% (${format(row.realized)} de ${format(row.target)} ${label(row.unitLabel)}).`);
    if (facts.length) alerts.push(`🔹 *${label(row.cell)} · ${label(row.unitLabel)}*\n${facts.join('\n')}`);
  }
  const lines = ['⚠️ *ALERTAS PRODUTIVOS*', `📅 Data: ${snapshot.productiveDate.split('-').reverse().join('/')}`,
    `Setor: ${label(snapshot.sector.name)}`, `Turnos: ${snapshot.filters.shifts.map(label).join(' · ')}`, ''];
  const shown = alerts.slice(0, 20);
  lines.push(...shown);
  if (alerts.length > shown.length) lines.push(`Mais ${alerts.length - shown.length} célula(s)/unidade(s) com alertas. Reduza as células para detalhar.`);
  if (alerts.length) lines.push('', 'Os valores refletem o recorte consultado. Atingimento parcial não comprova atraso; o período pode estar em andamento. Paradas e refugo só aparecem quando registrados.');
  else lines.push('Nenhum alerta produtivo encontrado nos registros autorizados deste período.');
  return { reportType: 'production_alerts', text: lines.join('\n').trim(), hasProduction: alerts.length > 0,
    ...(!alerts.length ? { emptyReason: 'Nenhum alerta produtivo encontrado nos registros autorizados deste período.' } : {}) };
}
