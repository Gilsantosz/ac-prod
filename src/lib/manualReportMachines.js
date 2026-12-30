import { plainCellName } from '@/lib/cellNames';
import { flowStageRank } from '@/lib/flowTotals';
import { REPORT_FIELDS, REPORT_UNITS, hydrateDailyReport, normalizedName } from '@/lib/manualDailyReport';
import { getGoalUnitForCell, getProductionUnitForCell, normalizeProductionUnit } from '@/lib/productionUnitRules';

// Seções do relatório manual que são máquinas de produção. Embalagem registra
// totais (peças, capas), não máquinas; ATR e Linha Evidência são detalhes.
const spaced = (value) => normalizedName(String(value || '').replace(/\s+/g, ' '));
const MACHINE_SECTIONS = new Set(['Coladeira', 'Seccionadora', 'Usinagem']);

/** Máquinas do relatório manual na célula correspondente do setor, indicando as
 * que ainda não existem no cadastro (mesmo nome e célula, sem acento/maiúscula).
 * A lista fixa é do LSM: só é oferecida ao setor que já tem alguma dessas máquinas. */
export function manualReportMachineCandidates(cells = [], machines = []) {
  const ownsFixedMachine = REPORT_FIELDS.some((field) => field.kind === 'production' && MACHINE_SECTIONS.has(field.section)
    && machines.some((machine) => spaced(machine.name) === spaced(field.label) && field.cellAliases.some((alias) => spaced(alias) === spaced(machine.cell_name))));
  if (!ownsFixedMachine) return [];
  const seen = new Set();
  const result = [];
  for (const field of REPORT_FIELDS) {
    if (field.kind !== 'production' || !MACHINE_SECTIONS.has(field.section)) continue;
    const cell = cells.find((item) => item.active !== false && field.cellAliases.some((alias) => normalizedName(alias) === normalizedName(item.name)));
    if (!cell) continue;
    const key = normalizedName(cell.name) + '|' + normalizedName(field.label);
    if (seen.has(key)) continue;
    seen.add(key);
    const existing = machines.find((machine) => spaced(machine.cell_name) === spaced(cell.name) && spaced(machine.name) === spaced(field.label));
    result.push({ key, name: field.label, cell_name: cell.name, section: field.section, metric_unit: REPORT_UNITS[field.unit], existing: existing || null });
  }
  return result;
}

const machineKey = (value) => normalizedName(String(value || '').replace(/\s+/g, ' '));

/** Máquina cadastrada da linha: o ID salvo ou o mesmo nome na mesma célula. */
export function machineForReportRow(row, machines = [], cellName) {
  if (!row) return null;
  if (row.machine_id) return machines.find((machine) => machine.id === row.machine_id) || null;
  if (!cellName || row.kind !== 'production') return null;
  const matches = machines.filter((machine) => machine.active !== false
    && machineKey(machine.cell_name) === machineKey(cellName) && machineKey(machine.name) === machineKey(row.label));
  return matches.length === 1 ? matches[0] : null;
}

/** Grava na linha o vínculo encontrado; o banco confere célula, setor e máquina ativa. */
export function linkReportMachines(report, cells = [], machines = []) {
  if (!report?.rows) return report;
  let changed = false;
  const rows = report.rows.map((row) => {
    if (row.machine_id || row.kind !== 'production' || !row.cell_id) return row;
    const machine = machineForReportRow(row, machines, cells.find((cell) => cell.id === row.cell_id)?.name);
    if (!machine) return row;
    changed = true;
    return { ...row, machine_id: machine.id };
  });
  return changed ? { ...report, rows } : report;
}

/** Unidade da linha de uma máquina. O cadastro guarda "peças/metros/chapas" e o relatório
 * usa códigos; o banco só aceita a unidade da célula, capas ou volumes. Com outra unidade no
 * cadastro da máquina, ou sem máquina, vale a unidade sugerida para a célula. */
export function reportUnitForMachine(machine, cellName) {
  const suggested = getGoalUnitForCell(cellName);
  const unit = machine?.metric_unit ? normalizeProductionUnit(machine.metric_unit, suggested) : suggested;
  return ['covers', 'volumes', getProductionUnitForCell(cellName)].includes(unit) ? unit : suggested;
}

/** Num relatório novo, cada máquina ativa cadastrada no setor já aparece como linha para
 * apontar, sem precisar incluí-la à mão todo dia. Vale para as células que apontam por
 * máquina (Coladeira, Seccionadora, Usinagem) e para as que não têm linha fixa (Furação,
 * Marcenaria...). Células que apontam por total, como a Embalagem, ficam como estão.
 * Com fixedRows = false (setor sem a lista fixa do LSM) entram as máquinas de todas as
 * células, com o nome da célula como seção; célula sem máquina recebe uma linha única. */
export function withRegisteredMachines(report, cells = [], machines = [], { fixedRows = true } = {}) {
  if (!report?.rows) return report;
  const rows = [...report.rows];
  for (const machine of [...machines].sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR', { numeric: true }))) {
    if (rows.length >= 100) break;
    if (machine.active === false || !machine.id || !String(machine.name || '').trim()) continue;
    const cell = cells.find((item) => item.active !== false && machineKey(item.name) === machineKey(machine.cell_name));
    if (!cell) continue;
    const fixed = !fixedRows ? [] : REPORT_FIELDS.filter((field) => field.kind === 'production' && field.cellAliases.some((alias) => normalizedName(alias) === normalizedName(cell.name)));
    if (fixed.length && !MACHINE_SECTIONS.has(fixed[0].section)) continue;
    const taken = rows.some((row) => row.machine_id === machine.id
      || (row.cell_id === cell.id && row.kind === 'production' && machineKey(row.label) === machineKey(machine.name)));
    if (taken) continue;
    const section = fixed[0]?.section || plainCellName(cell.name);
    const row = { key: 'custom-' + machine.id, label: machine.name, section, cellAliases: [], unit: reportUnitForMachine(machine, cell.name),
      kind: 'production', cell_id: cell.id, machine_id: machine.id, values: {}, total: '' };
    const last = rows.map((item) => item.section).lastIndexOf(section);
    rows.splice(last < 0 ? rows.length : last + 1, 0, row);
  }
  if (!fixedRows) {
    for (const cell of cells) {
      if (rows.length >= 100 || cell.active === false || rows.some((row) => row.cell_id === cell.id)) continue;
      rows.push({ key: 'custom-' + cell.id, label: plainCellName(cell.name), section: plainCellName(cell.name), cellAliases: [], unit: reportUnitForMachine(null, cell.name),
        kind: 'production', cell_id: cell.id, machine_id: null, values: {}, total: '' });
    }
    // Ordem do fluxo produtivo (corte, coladeira... embalagem), não a alfabética das máquinas.
    const flow = new Map(cells.map((cell) => [cell.id, flowStageRank(plainCellName(cell.name))]));
    rows.sort((a, b) => (flow.get(a.cell_id) ?? 99) - (flow.get(b.cell_id) ?? 99));
  }
  return rows.length === report.rows.length ? report : { ...report, rows };
}

/** Relatório da data como ele abre: o salvo ou, num dia novo, as linhas do setor para apontar. */
export function openDailyReport(date, data) {
  const report = hydrateDailyReport(date, data);
  return data.report ? report : withRegisteredMachines(report, data.cells || [], data.machines || [], { fixedRows: data.fixed_rows !== false });
}
