import * as XLSX from 'xlsx';
import {
  assertSafeImportFile,
  assertWorksheetBounds,
} from '@/lib/spreadsheetSecurity';
import { brNumber } from '@/lib/brNumber';
import { decodeCsv } from '@/lib/csvText';
import { PRODUCTION_UNITS, getProductionMetricRule, getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';
import { buildRawCsv } from '@/lib/reports/reportDataUtils';

export async function readGoalSpreadsheet(file) {
  const extension = assertSafeImportFile(file, ['xlsx', 'xls', 'csv']);
  const bytes = await file.arrayBuffer();
  let workbook;
  if (extension === 'csv') {
    // Decode text before SheetJS reads it. Array input assumes legacy encoding
    // and auto-coerces ISO dates into numeric Excel serials.
    workbook = XLSX.read(decodeCsv(bytes), { type: 'string', raw: true });
  } else {
    workbook = XLSX.read(bytes, { type: 'array' });
  }
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  assertWorksheetBounds(sheet, XLSX.utils);
  return {
    rows: XLSX.utils.sheet_to_json(sheet, { defval: '' }),
    date1904: Boolean(workbook.Workbook?.WBProps?.date1904),
  };
}

export function importedGoalDate(value, fallback, { date1904 = false } = {}) {
  if (value == null || String(value).trim() === '') return fallback;
  let date = String(value).trim();
  if (typeof value === 'number') {
    const parts = XLSX.SSF.parse_date_code(value, { date1904 });
    if (!parts) throw new Error('Data inválida na planilha de metas.');
    date = `${parts.y}-${String(parts.m).padStart(2, '0')}-${String(parts.d).padStart(2, '0')}`;
  } else if (/^\d{2}\/\d{2}\/\d{4}$/.test(date)) {
    date = date.split('/').reverse().join('-');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Informe a data da meta como DD/MM/AAAA ou AAAA-MM-DD.');
  }
  const parsed = new Date(`${date}T12:00:00Z`);
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw new Error('Data inválida na planilha de metas.');
  }
  return date;
}

const SHIFT_NAMES = ['1º Turno', '2º Turno', '3º Turno'];
const UNITS = Object.values(PRODUCTION_UNITS);
const clean = (value) => String(value ?? '').trim().replace(/\s+/g, ' ');
export const plain = (value) => clean(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const pick = (row, aliases) => Object.entries(row).find(([column]) => aliases.includes(plain(column)))?.[1] ?? '';

// Distância de edição curta: só para sugerir a célula certa num nome digitado errado.
function distance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const line = [i];
    for (let j = 1; j <= b.length; j++) line[j] = Math.min(previous[j] + 1, line[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    previous = line;
  }
  return previous[b.length];
}

/**
 * Confere a planilha linha a linha antes de gravar. Devolve as metas prontas e, para cada linha com erro, o que corrigir.
 * Nada é adivinhado: célula inexistente, turno desconhecido e meta em branco ficam de fora com o motivo.
 */
export function goalsFromSheet(rows, { cells = [], date, shift, date1904 = false } = {}) {
  const byName = new Map(cells.map((cell) => [plain(cell.name), cell.name]));
  const byStage = (typed) => { const same = cells.filter((cell) => getCanonicalCellKey(cell.name) === getCanonicalCellKey(typed)); return same.length === 1 ? same[0].name : undefined; };
  const goals = [], problems = [], seen = new Map();
  rows.forEach((row, index) => {
    if (!Object.values(row).some((value) => clean(value))) return;
    const line = (Number.isInteger(row.__rowNum__) ? row.__rowNum__ : index + 1) + 1;
    const problem = (text) => problems.push({ line, text });
    const typedCell = clean(pick(row, ['celula', 'area', 'cell'])), cell = typedCell && (byName.get(plain(typedCell)) ?? byStage(typedCell));
    if (!typedCell) return problem('Falta o nome da célula.');
    if (!cell) {
      const near = cells.map(({ name }) => [distance(plain(name), plain(typedCell)), name]).sort((a, b) => a[0] - b[0])[0];
      return problem(`A célula "${typedCell}" não existe neste setor.${near && near[0] <= 2 ? ` Você quis dizer ${clean(near[1])}?` : ''}`);
    }
    const typedShift = clean(pick(row, ['turno', 'shift'])), rowShift = typedShift ? SHIFT_NAMES[Number(/^t?\s*([123])(?!\d)/i.exec(typedShift)?.[1]) - 1] : shift;
    if (!rowShift) return problem(`O turno "${typedShift}" não existe. Use 1º, 2º ou 3º Turno.`);
    const typedUnit = clean(pick(row, ['unidade', 'unit', 'metric_unit'])), unit = typedUnit ? normalizeProductionUnit(typedUnit, null) : getProductionMetricRule({ cell }).unit;
    if (!UNITS.includes(unit)) return problem(`A unidade "${typedUnit}" não existe. Use peças, chapas, metros ou capas.`);
    const typedTarget = pick(row, ['meta', 'target']), target = brNumber(typedTarget);
    if (!(target > 0)) return problem(clean(typedTarget) === '' ? `A meta de ${clean(cell)} está em branco.` : `A meta "${clean(typedTarget)}" não é um número maior que zero.`);
    const typedCapacity = pick(row, ['capacidade', 'capac', 'capacity']), capacity = brNumber(typedCapacity);
    if (clean(typedCapacity) !== '' && !(capacity >= 0)) return problem(`A capacidade "${clean(typedCapacity)}" não é um número.`);
    let rowDate;
    try { rowDate = importedGoalDate(pick(row, ['data', 'date']), date, { date1904 }); } catch (error) { return problem(error.message); }
    const id = [rowDate, rowShift, plain(cell), unit].join('|'), first = seen.get(id);
    if (first) { if (first.target !== target) problem(`Repete a linha ${first.line} (${clean(cell)}, ${rowShift}) com outra meta. Deixe só uma.`); return; }
    seen.set(id, { line, target });
    goals.push({ date: rowDate, shift: rowShift, cell_name: cell, area_name: cell, metric_unit: unit, metric_unit_label: getUnitLabel(unit),
      metric_name: getProductionMetricRule({ cell, metric_unit: unit }).metricName, capacity: capacity ?? 0, target });
  });
  return { goals, problems };
}

/** Modelo já com as células do setor: é só preencher a meta. */
export function goalSheetTemplate({ cells = [], date, shifts = SHIFT_NAMES.slice(0, 2) }) {
  return buildRawCsv({
    columns: ['Data', 'Turno', 'Célula', 'Unidade', 'Meta', 'Capacidade'].map((label) => ({ key: label, label })),
    rows: cells.flatMap((cell) => shifts.map((shift) => ({ Data: date.split('-').reverse().join('/'), Turno: shift, Célula: clean(cell.name), Unidade: getUnitLabel(getProductionMetricRule({ cell: cell.name }).unit), Meta: '', Capacidade: '' }))),
  });
}
