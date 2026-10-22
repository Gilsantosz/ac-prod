// Fields ported from the validated LSM production HTML; no vacation application is embedded.
export const REPORT_SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
export const ABSENCE_TYPES = { falta: 'Falta', parcial: 'Falta parcial', afastamento: 'Afastamento' };
export const REPORT_UNITS = { meters: 'metros', sheets: 'chapas', pieces: 'peças', covers: 'capas', units: 'un' };
const group = (section, cellAliases, unit, names) => names.map(([key, label, kind = 'production']) => ({ key, label, section, cellAliases, unit, kind }));
export const REPORT_FIELDS = [
  ...group('Coladeira', ['Bordo', 'Borda', 'Coladeira'], 'meters', [['c_homag1','Homag 1'],['c_homag2','Homag 2'],['c_stefani','Stefani'],['c_nanxing','Nanxing'],['c_biesse5','Biesse 5'],['c_giben','Giben'],['c_scm','SCM']]),
  ...group('Seccionadora', ['Corte', 'Seccionadora'], 'sheets', [['s1','Biesse 1'],['s1_sob','Biesse 1 — Sobra','detail'],['s2','Biesse 2'],['s2_sob','Biesse 2 — Sobra','detail'],['s3','Biesse 3'],['s3_sob','Biesse 3 — Sobra','detail'],['sn','Nesting'],['sn_sob','Nesting — Sobra','detail'],['sl','Biesse 4 — Leroy'],['sl_sob','Biesse 4 — Sobra','detail'],['ev_chapas','Linha Evidência — Chapas','detail']]),
  ...group('Linha Evidência', [], 'units', [['ev_caixote','Caixotes','detail']]),
  ...group('Usinagem', ['Usinagem CNC', 'Usinagem'], 'pieces', [['ur','Rover A'],['ub','BHX'],['un','Nanxing'],['uz','Z1'],['usk1','Skipper 1'],['usk2','Skipper 2']]),
  ...group('ATR', [], 'pieces', [['atr_sec','Sec. Matic','detail'],['atr_col','Coladeira SCM','detail'],['atr_fur','Furadeira BHX','detail']]),
  ...group('ATR', [], 'covers', [['atr_cap','Quantidade de capas','detail']]),
  ...group('Embalagem', ['Embalagem'], 'pieces', [['emb','Peças embaladas']]),
  ...group('Embalagem', ['Embalagem'], 'covers', [['emb_capas','Capas fechadas','product']]),
  ...group('Embalagem', ['Embalagem'], 'units', [['emb_leomob','Leo Mob embalado','detail']]),
];
export const normalizedName = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
export function newDailyReport(date, cells = [], preferences = {}) {
  return { date, shift: REPORT_SHIFTS.includes(preferences.shift) ? preferences.shift : REPORT_SHIFTS[0], supervisors: preferences.supervisors || { '1º Turno':'Jader', '2º Turno':'Cristiano', '3º Turno':'' }, notes: '', evidencePattern: '', atrLots: '', absences: [],
    rows: REPORT_FIELDS.map(field => ({ ...field, cell_id: cells.find(c => field.cellAliases.some(alias => normalizedName(alias) === normalizedName(c.name)))?.id || '', values: {}, total: '' })) };
}
export function quantity(value) { return value === '' || value == null ? null : Number(value); }
export function rowTotal(row) { return row.total !== '' && row.total != null ? Number(row.total) : Object.values(row.values || {}).reduce((sum, value) => sum + (Number(value) || 0), 0); }
// Recalculate on edits, never on render. Clearing a field remains an actual edit.
export function editPackaging(row, key, value) {
  const next = { ...row, values: { ...row.values }, total: row.total ?? '' };
  if (key === 'total') {
    next.total = value;
    if (value !== '') {
      const missing = REPORT_SHIFTS.slice(0, 2).filter(s => next.values[s] === '' || next.values[s] == null);
      if (missing.length === 1 && !Number(next.values[REPORT_SHIFTS[2]] || 0)) {
        const other = REPORT_SHIFTS.slice(0, 2).find(s => s !== missing[0]);
        const remainder = Number(value) - Number(next.values[other] || 0);
        if (remainder >= 0) next.values[missing[0]] = String(remainder);
      }
    }
  } else {
    next.values[key] = value;
    if (value !== '' && next.total !== '' && !Number(next.values[REPORT_SHIFTS[2]] || 0)) {
      const other = REPORT_SHIFTS.slice(0, 2).find(s => s !== key);
      if (other && (next.values[other] == null || next.values[other] === '') && Number(next.total) >= Number(value)) next.values[other] = String(Number(next.total) - Number(value));
    }
    next.total = Object.values(next.values).some(v => v !== '' && v != null) ? String(Object.values(next.values).reduce((sum, v) => sum + Number(v || 0), 0)) : '';
  }
  return next;
}
export function validateDailyReport(report) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(report.date || '')) throw new Error('Selecione a data do relatório.');
  for (const row of report.rows || []) {
    for (const value of [...Object.values(row.values || {}), row.total]) {
      if (value == null || value === '') continue;
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0 || n > 999999999 || (row.unit !== 'meters' && !Number.isInteger(n))) throw new Error(`Confira a quantidade de ${row.label}.`);
    }
    const sum = Object.values(row.values || {}).reduce((a,v) => a + Number(v || 0), 0);
    if (row.total !== '' && row.total != null && Object.values(row.values || {}).some(v => v !== '' && v != null) && Math.abs(Number(row.total) - sum) > .001) throw new Error(`O total de ${row.label} precisa corresponder à soma dos turnos.`);
  }
  const people = new Set();
  for (const absence of report.absences || []) {
    if (!absence.name?.trim() || !absence.reason?.trim() || !ABSENCE_TYPES[absence.type] || !REPORT_SHIFTS.includes(absence.shift) || !absence.cell_name?.trim()) throw new Error('Informe pessoa, célula, turno, tipo e justificativa em cada ausência.');
    const key = `${absence.employee_id || absence.operator_id || normalizedName(absence.name)}|${absence.shift}`;
    const nameKey = `${normalizedName(absence.name)}|${absence.shift}`;
    if (people.has(key) || people.has(nameKey)) throw new Error(`${absence.name} já está na lista deste turno.`);
    people.add(key); people.add(nameKey);
    if (absence.type === 'parcial' && !(Number(absence.hours) > 0 && Number(absence.hours) <= 24)) throw new Error(`Informe as horas de falta parcial de ${absence.name}.`);
    if (absence.ended_on && absence.ended_on < absence.started_on) throw new Error(`Confira o retorno de ${absence.name}.`);
  }
  return report;
}
export function reportProductionRows(report, cells = []) {
  return (report.rows || []).filter(r => r.cell_id && ['production','product'].includes(r.kind)).flatMap(row => REPORT_SHIFTS.filter(shift => Number(row.values?.[shift]) > 0).map(shift => ({ date: report.date, shift, cell: cells.find(c => c.id === row.cell_id)?.name || '', machine_name: row.kind === 'product' || (row.key.startsWith('custom-') && !row.machine_id) ? '' : row.label, product_name: row.kind === 'product' ? row.label : '', metric_unit: row.unit, realized_quantity: Number(row.values[shift]), produced: row.unit === 'meters' ? 0 : Number(row.values[shift]), edge_meters: row.unit === 'meters' ? Number(row.values[shift]) : 0, approval_status: 'valid' })));
}
export function buildManualReportText(report, { cells = [], sectorName = '', goals = [], withGoals = false } = {}) {
  const fmt = value => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  const lines = ['📊 RELATÓRIO DE PRODUÇÃO', `📅 ${report.date.split('-').reverse().join('/')} · ${sectorName}`, ''];
  for (const shift of REPORT_SHIFTS) {
    const rows = report.rows.filter(r => r.values?.[shift] !== '' && r.values?.[shift] != null);
    const absences = report.absences.filter(a => a.shift === shift);
    if (!rows.length && !absences.length) continue;
    lines.push(`🔄 ${shift} · Supervisor: ${report.supervisors?.[shift] || '—'}`);
    for (const section of [...new Set(rows.map(r => r.section))]) {
      lines.push(`🔹 ${section}`);
      rows.filter(r => r.section === section).forEach(r => lines.push(`▪️ ${r.label}: ${fmt(r.values[shift])} ${REPORT_UNITS[r.unit]}`));
    }
    if (withGoals) for (const goal of goals.filter(g => g.shift === shift && g.target != null)) lines.push(`🎯 ${goal.cell} · Meta: ${fmt(goal.target)} ${REPORT_UNITS[goal.metric_unit]} · Atingimento: ${goal.efficiencyTarget == null ? '—' : fmt(goal.efficiencyTarget) + '%'}`);
    if (absences.length) lines.push('🔴 Absenteísmo', ...absences.map(a => `▪️ ${a.name} · ${a.cell_name} · ${ABSENCE_TYPES[a.type]}${a.type === 'parcial' ? ` (${fmt(a.hours)} h)` : ''} · ${a.reason}${a.ended_on ? ` · Retorno: ${a.ended_on.split('-').reverse().join('/')}` : a.type === 'afastamento' ? ' · Em andamento' : ''}`));
    lines.push('');
  }
  const packaging = report.rows.filter(r => r.section === 'Embalagem' && (Object.values(r.values).some(v => v !== '') || r.total !== ''));
  if (packaging.length) lines.push('📦 Embalagem — Total do dia', ...packaging.map(r => `▪️ ${r.label}: ${fmt(rowTotal(r))} ${REPORT_UNITS[r.unit]}`), '');
  if (report.evidencePattern) lines.push(`🟣 Linha Evidência · Padrão: ${report.evidencePattern}`);
  if (report.atrLots) lines.push(`📋 ATR · Lotes em operação: ${report.atrLots}`);
  if (report.notes) lines.push(`📝 Observações: ${report.notes}`);
  return lines.join('\n').trim();
}
