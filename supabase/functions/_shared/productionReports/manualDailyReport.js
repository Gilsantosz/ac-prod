// Fields ported from the validated LSM production HTML; no vacation application is embedded.
import { countsInUnitTotal, finalPiecesStage } from './flowTotals.js';

export const REPORT_SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
export const REPORT_MESSAGE_MODES = { day: 'Dia consolidado', shift: 'Somente o turno selecionado', custom: 'Nova mensagem digitada' };
export const ABSENCE_TYPES = { falta: 'Falta', parcial: 'Falta parcial', afastamento: 'Afastamento', ausencia: 'Ausência cadastrada' };
export const REPORT_UNITS = { meters: 'metros', sheets: 'chapas', pieces: 'peças', covers: 'capas', volumes: 'volumes', units: 'un' };
// fallbackAliases: célula usada só quando o setor não tem nenhuma das cellAliases.
const group = (section, cellAliases, unit, names, fallbackAliases = []) => names.map(([key, label, kind = 'production']) => ({ key, label, section, cellAliases, unit, kind, ...(fallbackAliases.length ? { fallbackAliases } : {}) }));
export const REPORT_FIELDS = [
  ...group('Coladeira', ['Bordo', 'Borda', 'Coladeira'], 'meters', [['c_homag1','Homag 1'],['c_homag2','Homag 2'],['c_stefani','Stefani'],['c_nanxing','Nanxing'],['c_biesse5','Biesse 5'],['c_giben','Giben'],['c_scm','SCM']]),
  ...group('Seccionadora', ['Corte', 'Seccionadora'], 'sheets', [['s1','Biesse 1'],['s1_sob','Biesse 1 — Sobra','detail'],['s2','Biesse 2'],['s2_sob','Biesse 2 — Sobra','detail'],['s3','Biesse 3'],['s3_sob','Biesse 3 — Sobra','detail'],['sn','Nesting'],['sn_sob','Nesting — Sobra','detail'],['sl','Biesse 4 — Leroy'],['sl_sob','Biesse 4 — Sobra','detail'],['ev_chapas','Linha Evidência — Chapas','detail']]),
  ...group('Linha Evidência', [], 'units', [['ev_caixote','Caixotes','detail']]),
  ...group('Usinagem', ['Usinagem CNC', 'Usinagem'], 'pieces', [['ur','Rover A'],['ub','BHX'],['un','Nanxing'],['uz','Z1'],['usk1','Skipper 1'],['usk2','Skipper 2']]),
  ...group('ATR', [], 'pieces', [['atr_sec','Sec. Matic','detail'],['atr_col','Coladeira SCM','detail'],['atr_fur','Furadeira BHX','detail']]),
  ...group('ATR', [], 'covers', [['atr_cap','Quantidade de capas','detail']]),
  ...group('Embalagem', ['Embalagem'], 'pieces', [['emb','Peças embaladas']]),
  // As capas fechadas contam na célula Capas Fechadas. A linha continua no cartão da Embalagem,
  // onde é digitada; setor sem essa célula segue contando em Embalagem. Cada capa fechada é um
  // volume, para o realizado encontrar a meta cadastrada em volumes.
  ...group('Embalagem', ['Capas Fechadas'], 'volumes', [['emb_capas','Capas fechadas','product']], ['Embalagem']),
  ...group('Embalagem', ['Embalagem'], 'units', [['emb_leomob','Leo Mob embalado','detail']]),
];
export const normalizedName = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
export const isRegisteredReportAbsence = row => row?.source === 'hr_absence' && row.type === 'ausencia'
  && row.temporal_basis === 'registered_schedule' && Array.isArray(row.source_refs) && row.source_refs.length > 0
  && row.source_refs.every(ref => ref?.id && Number.isInteger(ref.revision) && ref.revision > 0);
const identity = value => String(value || '').trim().toLowerCase();
function sameRegisteredPerson(manual, registered) {
  if (manual.employee_id) return identity(manual.employee_id) === identity(registered.employee_id);
  if (manual.operator_id) return !!registered.operator_id && identity(manual.operator_id) === identity(registered.operator_id);
  return normalizedName(manual.name) === normalizedName(registered.name);
}
const fieldCell = (aliases = [], cells = []) => cells.find(c => aliases.some(alias => normalizedName(alias) === normalizedName(c.name)));
export function newDailyReport(date, cells = [], preferences = {}) {
  return { date, shift: REPORT_SHIFTS.includes(preferences.shift) ? preferences.shift : REPORT_SHIFTS[0], supervisors: Object.fromEntries(REPORT_SHIFTS.map(shift => [shift, preferences.supervisors?.[shift] || ''])), customMessages: {}, notes: '', evidencePattern: '', atrLots: '', absences: [],
    rows: REPORT_FIELDS.map(({ fallbackAliases, ...field }) => ({ ...field, cell_id: fieldCell(field.cellAliases, cells)?.id || fieldCell(fallbackAliases, cells)?.id || '', values: {}, total: '' })) };
}
export function quantity(value) { return value === '' || value == null ? null : Number(value); }
export function rowTotal(row) { return row.total !== '' && row.total != null ? Number(row.total) : Object.values(row.values || {}).reduce((sum, value) => sum + (Number(value) || 0), 0); }
// Recalculate on edits, never on render. Clearing a field remains an actual edit.
// autoShift remembers the T1/T2 value the system derived from the typed total:
// clearing the total clears that derived value, a new total recalculates it, and
// typing in it hands the field back to the user. Typed values are never replaced.
const empty = value => value === '' || value == null;
export function editPackaging(row, key, value) {
  const next = { ...row, values: { ...row.values }, total: row.total ?? '' };
  const [first, second, third] = REPORT_SHIFTS;
  const thirdEmpty = !Number(next.values[third] || 0);
  const derive = (target, total) => {
    const other = target === first ? second : first;
    const remainder = Number(total) - Number(next.values[other] || 0);
    if (remainder >= 0) { next.values[target] = String(remainder); next.autoShift = target; return true; }
    return false;
  };
  if (key === 'total') {
    next.total = value;
    if (empty(value)) {
      if (next.autoShift) next.values[next.autoShift] = '';
      delete next.autoShift;
      return next;
    }
    if (!thirdEmpty) { delete next.autoShift; return next; }
    const missing = [first, second].filter(shift => empty(next.values[shift]));
    const target = next.autoShift && [first, second].includes(next.autoShift) ? next.autoShift : missing.length === 1 ? missing[0] : null;
    if (!target || !derive(target, value)) {
      if (next.autoShift) next.values[next.autoShift] = '';
      delete next.autoShift;
    }
    return next;
  }
  next.values[key] = value;
  // Clearing a shift never recalculates the other one; the total becomes the sum.
  if (key === next.autoShift || empty(value)) delete next.autoShift;
  if (!empty(value) && !empty(next.total) && thirdEmpty && [first, second].includes(key)) {
    const other = key === first ? second : first;
    // Keep the typed total: recompute the derived shift, or derive the empty one.
    if (next.autoShift === other || (empty(next.values[other]) && !empty(value))) {
      if (!derive(other, next.total)) { next.values[other] = next.autoShift === other ? '' : next.values[other]; delete next.autoShift; }
      else return next;
    }
  }
  next.total = Object.values(next.values).some(v => !empty(v)) ? String(Object.values(next.values).reduce((sum, v) => sum + Number(v || 0), 0)) : '';
  return next;
}
export function validateDailyReport(report) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(report.date || '')) throw new Error('Selecione a data do relatório.');
  if (report.productionLots !== undefined && (!Array.isArray(report.productionLots) || report.productionLots.length > MAX_PRODUCTION_LOTS
    || report.productionLots.some(item => !item || typeof item !== 'object' || !oneLine(item.code) || String(item.code).length > 40
      || (item.batch_id != null && (typeof item.batch_id !== 'string' || item.batch_id.length > 64))))) {
    throw new Error(`Marque até ${MAX_PRODUCTION_LOTS} lotes com produção no dia.`);
  }
  if ((report.rows || []).length > 100 || (report.absences || []).length > 200) throw new Error('O relatório permite até 100 linhas e 200 ausências por data.');
  if (report.customMessages !== undefined && (report.customMessages === null || typeof report.customMessages !== 'object' || Array.isArray(report.customMessages)
    || Object.entries(report.customMessages).some(([shift, message]) => !REPORT_SHIFTS.includes(shift) || typeof message !== 'string' || message.length > 10000))) {
    throw new Error('Cada mensagem deve pertencer a um turno e ter até 10.000 caracteres.');
  }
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
  const registered = new Set();
  for (const absence of report.absences || []) {
    if (absence.source === 'hr_absence' && absence.type === 'ausencia') {
      if (!absence.id || !absence.employee_id || !absence.cell_id || !absence.name?.trim() || !absence.cell_name?.trim()
        || absence.type !== 'ausencia' || !REPORT_SHIFTS.includes(absence.shift) || absence.temporal_basis !== 'registered_schedule'
        || !Array.isArray(absence.source_refs) || !absence.source_refs.length || absence.source_refs.some(ref => !ref.id || !Number.isInteger(ref.revision) || ref.revision < 1)
        || registered.has(absence.id)) throw new Error('Atualize as ausências cadastradas para conferir suas referências.');
      if ((report.absences || []).some(item => !isRegisteredReportAbsence(item) && item.shift === absence.shift && sameRegisteredPerson(item, absence))) {
        throw new Error(`Há possível duplicidade com a ausência cadastrada de ${absence.name} neste turno. Confira o vínculo da pessoa antes de salvar.`);
      }
      registered.add(absence.id);
      continue; // The server verifies the read-only projection, including provenance.
    }
    if (!absence.name?.trim() || !absence.reason?.trim() || !ABSENCE_TYPES[absence.type] || !REPORT_SHIFTS.includes(absence.shift) || !absence.cell_name?.trim()) throw new Error('Informe pessoa, célula, turno, tipo e justificativa em cada ausência.');
    if (absence.type === 'ausencia') throw new Error('Uma ausência cadastrada precisa vir de sua página de origem.');
    const keys = [absence.employee_id && 'employee:' + absence.employee_id, absence.operator_id && 'operator:' + absence.operator_id, 'name:' + normalizedName(absence.name)].filter(Boolean);
    if (keys.some(key => people.has(key))) throw new Error(`${absence.name} já está na lista desta data.`);
    keys.forEach(key => people.add(key));
    if (absence.type === 'parcial' && !(Number(absence.hours) > 0 && Number(absence.hours) <= 24)) throw new Error(`Informe as horas de falta parcial de ${absence.name}.`);
    if (absence.ended_on && absence.ended_on < absence.started_on) throw new Error(`Confira o retorno de ${absence.name}.`);
  }
  return report;
}
export function reportProductionRows(report, cells = []) {
  return (report.rows || []).filter(r => r.cell_id && ['production','product'].includes(r.kind)).flatMap(row => REPORT_SHIFTS.filter(shift => Number(row.values?.[shift]) > 0).map(shift => ({ date: report.date, shift, cell: cells.find(c => c.id === row.cell_id)?.name || '', machine_name: row.kind === 'product' || (row.key.startsWith('custom-') && !row.machine_id) ? '' : row.label, product_name: row.kind === 'product' ? row.label : '', metric_unit: row.unit, realized_quantity: Number(row.values[shift]), produced: row.unit === 'meters' ? 0 : Number(row.values[shift]), edge_meters: row.unit === 'meters' ? Number(row.values[shift]) : 0, approval_status: 'valid' })));
}
export function informedReportShifts(report) {
  return REPORT_SHIFTS.filter(shift => (report.rows || []).some(row => row.values?.[shift] !== '' && row.values?.[shift] != null)
    || (report.absences || []).some(absence => absence.shift === shift));
}
export function hydrateDailyReport(date, data) {
  if (data.report) return data.report; // Saved names are historical facts, including intentional blanks.
  const defaults = { ...data.preferences, supervisors: { ...data.preferences?.supervisors, ...data.supervisor_defaults } };
  return { ...newDailyReport(date, data.cells || [], defaults), absences: [...(data.leaves || []), ...(data.registered_absences?.rows || [])] };
}
// A document scope never edits the saved daily quantities or another shift.
export function manualReportDocument(report, { messageMode = 'day', shift = report.shift } = {}) {
  if (!Object.hasOwn(REPORT_MESSAGE_MODES, messageMode) || !REPORT_SHIFTS.includes(shift)) throw new Error('Confira o formato e o turno da mensagem.');
  if (messageMode !== 'shift') return report;
  return { ...report, shift, rows: (report.rows || []).map(row => {
    const value = row.values?.[shift];
    const informed = value !== '' && value != null;
    return { ...row, values: informed ? { [shift]: value } : {}, total: informed ? value : '' };
  }), absences: (report.absences || []).filter(absence => absence.shift === shift) };
}
const dateBR = value => String(value).split('-').reverse().join('/');
const oneLine = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const ABSENCE_PLURALS = { falta: 'faltas', parcial: 'faltas parciais', afastamento: 'afastamentos', ausencia: 'ausências cadastradas' };
const countLabel = (count, type) => `${count} ${count === 1 ? ABSENCE_TYPES[type].toLowerCase() : ABSENCE_PLURALS[type]}`;
// Metas: uma célula por tópico e um turno por linha curta, para não quebrar no celular.
export function goalBlockLines(goals = [], fmt = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 })) {
  const entries = goals.filter(goal => Number(goal.target) > 0);
  if (!entries.length) return [];
  const lines = ['🎯 *METAS*'];
  for (const key of [...new Set(entries.map(goal => `${goal.cell}|${goal.metric_unit}`))]) {
    const group = entries.filter(goal => `${goal.cell}|${goal.metric_unit}` === key);
    const repeated = entries.filter(goal => goal.cell === group[0].cell).some(goal => goal.metric_unit !== group[0].metric_unit);
    lines.push(`▪️ *${oneLine(group[0].cell)}${repeated ? ` (${REPORT_UNITS[group[0].metric_unit]})` : ''}*`);
    for (const goal of group) lines.push(goal.efficiencyTarget == null
      ? `  ${goal.shift}: meta de ${fmt(goal.target)} ${REPORT_UNITS[goal.metric_unit]}`
      : `  ${goal.shift}: ${fmt(goal.efficiencyTarget)}% de ${fmt(goal.target)} ${REPORT_UNITS[goal.metric_unit]}`);
  }
  return [...lines, ''];
}
// Absenteísmo e afastamentos ficam em blocos separados, uma pessoa por tópico e um dado por
// linha. A data de retorno só aparece no afastamento: a falta do dia não tem "retorno".
// Linha sem nome é um agregado (fonte sem autorização para detalhes individuais).
export function absenceBlockLines(absences = [], { summaryOnly = false, fmt = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) } = {}) {
  const valid = absences.filter(absence => Number(absence.count ?? 1) > 0);
  if (!valid.length) return [];
  const named = summaryOnly ? [] : valid.filter(absence => oneLine(absence.name));
  const aggregates = new Map();
  for (const absence of valid.filter(item => !named.includes(item))) {
    const key = JSON.stringify([absence.cell_name, absence.shift]);
    aggregates.set(key, { cell_name: absence.cell_name, shift: absence.shift, count: (aggregates.get(key)?.count || 0) + Number(absence.count ?? 1) });
  }
  const lines = [];
  const person = absence => [`▪️ *${oneLine(absence.name)}*`, `  ${absence.cell_name} · ${absence.shift}`];
  const dayOff = named.filter(absence => absence.type !== 'afastamento');
  const counted = [...aggregates.values()];
  if (dayOff.length || counted.length) {
    const total = dayOff.length + counted.reduce((sum, item) => sum + item.count, 0);
    lines.push(`🔴 *ABSENTEÍSMO* — ${total} ${total === 1 ? 'ocorrência' : 'ocorrências'}`);
    for (const absence of dayOff) {
      const type = absence.type === 'parcial' ? `Falta parcial${Number(absence.hours) > 0 ? ` (${fmt(absence.hours)} h)` : ''}` : ABSENCE_TYPES[absence.type] || ABSENCE_TYPES.falta;
      const reason = oneLine(absence.reason);
      lines.push(...person(absence), `  ${type}${reason ? ` · ${reason}` : ''}`);
    }
    for (const item of counted) lines.push(`▪️ ${item.cell_name} · ${item.shift}: ${item.count} ${item.count === 1 ? 'ocorrência' : 'ocorrências'}`);
    if (dayOff.length) {
      const breakdown = ['falta', 'parcial', 'ausencia'].map(type => [type, dayOff.filter(absence => absence.type === type).length]).filter(([, count]) => count);
      if (breakdown.length > 1) lines.push(`📋 ${breakdown.map(([type, count]) => countLabel(count, type)).join(' · ')}`);
    }
    lines.push('');
  }
  const leaves = named.filter(absence => absence.type === 'afastamento');
  if (leaves.length) {
    lines.push(`🟠 *AFASTAMENTOS* — ${leaves.length} ${leaves.length === 1 ? 'pessoa' : 'pessoas'}`);
    for (const absence of leaves) {
      const reason = oneLine(absence.reason);
      lines.push(...person(absence));
      if (reason) lines.push(`  Motivo: ${reason}`);
      lines.push(absence.ended_on ? `  Retorno: ${dateBR(absence.ended_on)}` : '  Retorno: sem data registrada');
    }
    lines.push('');
  }
  return lines;
}
export const MAX_REPORT_LOTS = 12;
// Lotes em que houve produção no dia: escolhidos no relatório (a Coleta não grava lote há semanas).
// Guarda o id e o código: o código continua na mensagem mesmo que o lote saia da lista de abertos.
export const MAX_PRODUCTION_LOTS = 30;
const lotKey = lot => (lot?.batch_id ? `id:${lot.batch_id}` : `code:${oneLine(lot?.code)}`);
export const productionLots = report => (Array.isArray(report?.productionLots) ? report.productionLots : []).filter(item => oneLine(item?.code));
export const isProductionLot = (report, lot) => productionLots(report).some(item => (item.batch_id && lot?.batch_id ? item.batch_id === lot.batch_id : oneLine(item.code) === oneLine(lot?.code)));
export function toggleProductionLot(report, lot, on) {
  const others = productionLots(report).filter(item => !(item.batch_id && lot.batch_id ? item.batch_id === lot.batch_id : oneLine(item.code) === oneLine(lot.code)));
  return { ...report, productionLots: on ? [...others, { batch_id: lot.batch_id || null, code: oneLine(lot.code) }] : others };
}
/** Peças do lote: concluídas, as que faltam e o percentual das operações. null sem peças planejadas. */
export function lotProgress(lot) {
  const planned = Number(lot?.planned), completed = Math.max(0, Number(lot?.completed) || 0);
  if (!(planned > 0)) return null;
  return { planned, completed, remaining: Math.max(0, planned - completed), percent: Number(lot.percent) || 0 };
}
const LOT_STATUS = { completed: 'Concluído', closed: 'Encerrado' };
const lotDay = value => /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? dateBR(value) : '';
// Lotes do dia, prontos para exibir. O lote é do setor: não some por falta de leitura. As
// células são as que tiveram leitura no dia (em mensagem de um turno, as daquele turno) e
// podem faltar, porque o andamento também vem do arquivo de faltantes, sem leitura por peça.
export function reportLots(lots = [], shift = null) {
  const list = [];
  for (const lot of Array.isArray(lots) ? lots : []) {
    const code = oneLine(lot?.code);
    if (!code) continue;
    const cells = [...new Set((lot.cells || []).filter(item => oneLine(item?.cell) && (!shift || (item.shifts || []).includes(shift))).map(item => oneLine(item.cell)))];
    list.push({ ...lot, code, cells });
  }
  return list;
}
// Lotes em operação: um lote por tópico e um dado por linha. O percentual é o das operações
// do lote; as peças concluídas vão em linha própria para os dois números não se confundirem.
// Lote programado (importado, ainda sem baixa) não tem andamento para contar: vai numa lista
// curta, com o tamanho do lote.
export function lotBlockLines(lots = [], { shift = null, production = [], fmt = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) } = {}) {
  const all = reportLots(lots, shift);
  const chosen = new Set((production || []).filter(item => oneLine(item?.code)).map(lotKey));
  const isChosen = lot => chosen.has(lotKey(lot)) || chosen.has(`code:${lot.code}`);
  // Lote marcado que saiu da lista de abertos continua na mensagem só com o código.
  const known = new Set(all.flatMap(lot => [lotKey(lot), `code:${lot.code}`]));
  const produced = [...all.filter(isChosen), ...(production || []).filter(item => oneLine(item?.code) && !known.has(lotKey(item)) && !known.has(`code:${oneLine(item.code)}`))
    .map(item => ({ code: oneLine(item.code), cells: [] }))];
  const list = all.filter(lot => !isChosen(lot));
  if (!list.length && !produced.length) return [];
  const count = (items) => `${items.length} ${items.length === 1 ? 'lote' : 'lotes'}`;
  const more = (items) => { const rest = items.length - MAX_REPORT_LOTS; return rest > 0 ? [`… e mais ${rest} ${rest === 1 ? 'lote' : 'lotes'}.`] : []; };
  const scheduled = list.filter(lot => lot.status === 'scheduled');
  const active = list.filter(lot => lot.status !== 'scheduled');
  const lines = [];
  if (produced.length) {
    lines.push(`🏭 *LOTES COM PRODUÇÃO* — ${count(produced)}`);
    for (const lot of produced.slice(0, MAX_PRODUCTION_LOTS)) {
      const progress = lotProgress(lot);
      lines.push(`▪️ *Lote ${lot.code}*`);
      const pieces = value => `${fmt(value)} ${Number(value) === 1 ? 'peça' : 'peças'}`;
      if (progress) lines.push(`  Andamento: ${fmt(progress.percent)}%`, `  Produzidas: ${fmt(progress.completed)} de ${pieces(progress.planned)}`, `  Faltam: ${progress.remaining > 0 ? pieces(progress.remaining) : 'nenhuma peça'}`);
      else if (lot.status) lines.push('  Andamento: sem peças planejadas');
    }
    if (active.length || scheduled.length) lines.push('');
  }
  if (active.length) {
    lines.push(`📦 *LOTES EM OPERAÇÃO* — ${count(active)}`);
    for (const lot of active.slice(0, MAX_REPORT_LOTS)) {
      lines.push(`▪️ *Lote ${lot.code}*`);
      if (lot.cells.length) lines.push(`  ${shift ? 'Leitura no turno' : 'Leitura no dia'}: ${lot.cells.join(', ')}`);
      if (Number(lot.planned) > 0) lines.push(`  Andamento: ${fmt(Number(lot.percent) || 0)}%`, `  Peças concluídas: ${fmt(Number(lot.completed) || 0)} de ${fmt(lot.planned)}`);
      else lines.push('  Andamento: sem peças planejadas');
      const scope = [Number(lot.customers) > 0 ? `Clientes: ${fmt(lot.customers)}` : '', Number(lot.orders) > 0 ? `Pedidos: ${fmt(lot.orders)}` : ''].filter(Boolean);
      if (scope.length) lines.push(`  ${scope.join(' · ')}`);
      if (lotDay(lot.started_on)) lines.push(`  Início: ${lotDay(lot.started_on)}`);
      else if (lotDay(lot.imported_on)) lines.push(`  Importado em ${lotDay(lot.imported_on)}`);
      if (LOT_STATUS[lot.status]) lines.push(`  ${LOT_STATUS[lot.status]}${lotDay(lot.completed_on) ? ` em ${lotDay(lot.completed_on)}` : ''}`);
    }
    lines.push(...more(active));
  }
  if (scheduled.length) {
    if (active.length) lines.push('');
    lines.push(`⏳ *LOTES PROGRAMADOS* — ${count(scheduled)}`);
    for (const lot of scheduled.slice(0, MAX_REPORT_LOTS)) lines.push(`  ${lot.code}${Number(lot.planned) > 0 ? ` · ${fmt(lot.planned)} peças` : ''}`);
    lines.push(...more(scheduled));
  }
  return [...lines, ''];
}
export const REPORT_LAYOUTS = { machines: 'Por máquina', cells: 'Resumo por célula e setor' };
const UNIT_TITLES = { meters: 'Metros', sheets: 'Chapas', pieces: 'Peças', covers: 'Capas', volumes: 'Volumes', units: 'Unidades' };
// Resumo por célula e setor: soma as linhas de produção de cada célula (os detalhes, como
// sobras e Leo Mob, não entram) e fecha com o total do setor por unidade de medida.
// Unidades diferentes nunca são somadas entre si. Quando a mensagem cobre só parte das células,
// o fecho diz "células selecionadas" em vez de "setor".
export function cellSummaryLines(rows = [], { cells = [], flowCells = [], scope = 'DO DIA', totalTitle = 'TOTAL DO SETOR', fmt = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) } = {}) {
  const groups = new Map();
  for (const row of rows) {
    if (!['production', 'product'].includes(row.kind)) continue;
    // O cadastro tem nomes com espaço no fim; "*Furação *" não vira negrito no WhatsApp.
    const cell = oneLine(row.cell || cells.find(item => item.id === row.cell_id)?.name || row.section);
    if (!cell) continue;
    const key = JSON.stringify([cell, row.unit]);
    const group = groups.get(key) || { cell, unit: row.unit, values: {} };
    for (const shift of REPORT_SHIFTS) if (Number(row.values?.[shift]) > 0) group.values[shift] = (group.values[shift] || 0) + Number(row.values[shift]);
    groups.set(key, group);
  }
  const list = [...groups.values()].filter(group => Object.keys(group.values).length);
  if (!list.length) return [];
  const block = (title, group) => {
    const shifts = REPORT_SHIFTS.filter(shift => group.values[shift] > 0);
    const unit = REPORT_UNITS[group.unit];
    const lines = [`▪️ *${title}*`, ...shifts.map(shift => `  ${shift}: ${fmt(group.values[shift])} ${unit}`)];
    if (shifts.length > 1) lines.push(`  Total: ${fmt(shifts.reduce((sum, shift) => sum + group.values[shift], 0))} ${unit}`);
    return lines;
  };
  const lines = [`🏭 *PRODUÇÃO POR CÉLULA — ${scope}*`];
  for (const group of list) {
    const shared = list.filter(item => item.cell === group.cell).length > 1;
    lines.push(...block(shared ? `${group.cell} (${REPORT_UNITS[group.unit]})` : group.cell, group));
  }
  lines.push('');
  // O fecho só existe quando a unidade tem mais de uma célula: senão ele repetiria os tópicos.
  // Em peças ele é o que saiu da última etapa do fluxo; a mesma peça passa por todas (flowTotals.js).
  if (list.some(group => list.some(other => other !== group && other.unit === group.unit))) {
    const stage = finalPiecesStage(list.map(group => ({ cell: group.cell, metric_unit: group.unit })), flowCells);
    const totals = new Map();
    for (const group of list) {
      const total = totals.get(group.unit) || { unit: group.unit, values: {} };
      totals.set(group.unit, total);
      if (!countsInUnitTotal({ cell: group.cell, metric_unit: group.unit }, stage)) { total.stage = stage.label; continue; }
      for (const [shift, value] of Object.entries(group.values)) total.values[shift] = (total.values[shift] || 0) + value;
    }
    lines.push(`🧮 *${totalTitle}*`);
    for (const total of totals.values()) {
      const [title, ...details] = block(UNIT_TITLES[total.unit] || REPORT_UNITS[total.unit], total);
      lines.push(title, ...(total.stage ? [`  Última etapa: ${total.stage}`] : []), ...(details.length ? details : ['  Sem apontamento']));
    }
    lines.push('');
  }
  return lines;
}
export function buildManualReportText(source, { sectorName = '', goals = [], withGoals = false, messageMode = 'day', shift = source.shift, absenceSummaryOnly = false, layout = 'machines', cells = [], flowCells = [], lots = source.lots } = {}) {
  const report = manualReportDocument(source, { messageMode, shift });
  if (messageMode === 'custom') {
    const message = report.customMessages?.[shift];
    if (typeof message !== 'string' || !message.trim() || message.length > 10000) throw new Error('Digite uma mensagem de até 10.000 caracteres para este turno.');
    return message;
  }
  const fmt = value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  // Rendering never writes back to the report. Explicit zero values remain in
  // the saved document but do not occupy a line or turn in the message.
  const rows = (report.rows || []).filter(row => rowTotal(row) > 0).map(row => ({ ...row,
    values: Object.fromEntries(Object.entries(row.values || {}).filter(([,value]) => Number(value) > 0)),
  }));
  const shifts = messageMode === 'shift' ? [shift] : informedReportShifts({ ...report, rows });
  const lines = ['📊 *RELATÓRIO DE PRODUÇÃO*', `📅 Data: ${report.date.split('-').reverse().join('/')}`];
  if (sectorName) lines.push(`Setor: ${sectorName}`);
  shifts.forEach(shift => { lines.push(`🔄 Turno: ${shift.replace(/\s*Turno$/, '')}`); if (report.supervisors?.[shift]?.trim()) lines.push(`👤 Supervisor: ${report.supervisors[shift]}`); });
  lines.push('');
  if (!Object.hasOwn(REPORT_LAYOUTS, layout)) throw new Error('Confira o formato da mensagem.');
  if (layout === 'cells') lines.push(...cellSummaryLines(rows, { cells, flowCells, scope: messageMode === 'shift' ? 'DO TURNO' : 'DO DIA', totalTitle: report.partialScope ? 'TOTAL DAS CÉLULAS SELECIONADAS' : 'TOTAL DO SETOR', fmt }));
  for (const section of layout === 'cells' ? [] : [...new Set(rows.map(row => row.section))]) {
    const productionScope = messageMode === 'shift' ? 'DO TURNO' : 'DO DIA';
    lines.push(section === 'Embalagem' ? `📦 *EMBALAGEM — PRODUÇÃO ${productionScope}*` : `🔹 *${section.toUpperCase()} — PRODUÇÃO ${productionScope}*`);
    for (const row of rows.filter(item => item.section === section)) {
      const values = REPORT_SHIFTS.filter(shift => row.values?.[shift] !== '' && row.values?.[shift] != null)
        .map(shift => `${shift}: ${fmt(row.values[shift])} ${REPORT_UNITS[row.unit]}`);
      lines.push(`▪️ *${row.label}*`, ...values.map(value => `  ${value}`), `  Total: ${fmt(rowTotal(row))} ${REPORT_UNITS[row.unit]}`);
    }
    lines.push('');
  }
  if (withGoals) lines.push(...goalBlockLines(goals.filter(goal => messageMode !== 'shift' || goal.shift === shift), fmt));
  lines.push(...lotBlockLines(lots, { shift: messageMode === 'shift' ? shift : null, production: productionLots(report), fmt }));
  lines.push(...absenceBlockLines(report.absences || [], { summaryOnly: absenceSummaryOnly, fmt }));
  if (report.evidencePattern?.trim() && report.evidencePattern.trim()!=='0') lines.push(`🟣 Linha Evidência · Padrão: ${report.evidencePattern}`);
  if (report.atrLots?.trim() && report.atrLots.trim()!=='0') lines.push(`📋 ATR · Lotes em operação: ${report.atrLots}`);
  if (report.notes?.trim() && report.notes.trim()!=='0') lines.push(`📝 Observações: ${report.notes}`);
  return lines.join('\n').trim();
}
