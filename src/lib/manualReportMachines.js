import { plainCellName } from '@/lib/cellNames';
import { flowStageRank } from '@/lib/flowTotals';
import { REPORT_FIELDS, REPORT_UNITS, hydrateDailyReport, normalizedName } from '@/lib/manualDailyReport';
import { getGoalUnitForCell, getProductionUnitForCell, normalizeProductionUnit } from '@/lib/productionUnitRules';

// Seções do relatório manual que são máquinas de produção. Embalagem registra
// totais (peças, capas), não máquinas; ATR e Linha Evidência são detalhes.
const spaced = (value) => normalizedName(String(value || '').replace(/\s+/g, ' '));
const MACHINE_SECTIONS = new Set(['Coladeira', 'Seccionadora', 'Usinagem']);
/** Linha fixa que é uma máquina de verdade. No ATR, as três posições de trabalho são detalhe do
 * relatório (não somam na produção), mas são equipamentos e também vão para o cadastro. */
export const isMachineField = (field) => (field?.kind === 'production' && MACHINE_SECTIONS.has(field.section)) || (field?.section === 'ATR' && field.unit === 'pieces');

/** Máquinas do relatório manual na célula correspondente do setor, indicando as
 * que ainda não existem no cadastro (mesmo nome e célula, sem acento/maiúscula).
 * A lista fixa é do LSM: só é oferecida ao setor que já tem alguma dessas máquinas.
 * `reported` são as máquinas e postos digitados nos relatórios salvos, em qualquer setor. */
export function manualReportMachineCandidates(cells = [], machines = [], reported = []) {
  const ownsFixedMachine = REPORT_FIELDS.some((field) => field.kind === 'production' && MACHINE_SECTIONS.has(field.section)
    && machines.some((machine) => spaced(machine.name) === spaced(field.label) && field.cellAliases.some((alias) => spaced(alias) === spaced(machine.cell_name))));
  const seen = new Set();
  const result = [];
  const add = (cell, name, section, unit) => {
    if (!cell) return;
    const key = normalizedName(cell.name) + '|' + spaced(name);
    if (seen.has(key)) return;
    seen.add(key);
    const existing = machines.find((machine) => spaced(machine.cell_name) === spaced(cell.name) && spaced(machine.name) === spaced(name));
    result.push({ key, name, cell_name: cell.name, section, metric_unit: REPORT_UNITS[unit] || REPORT_UNITS.pieces, existing: existing || null });
  };
  for (const field of ownsFixedMachine ? REPORT_FIELDS.filter(isMachineField) : []) {
    add(cells.find((item) => item.active !== false && field.cellAliases.some((alias) => normalizedName(alias) === normalizedName(item.name))), field.label, field.section, field.unit);
  }
  for (const row of reported) add(cells.find((item) => item.active !== false && spaced(item.name) === spaced(row.cell_name)), row.name, plainCellName(row.cell_name), row.unit);
  return result;
}

const machineKey = (value) => normalizedName(String(value || '').replace(/\s+/g, ' '));

/** Máquina cadastrada da linha: o ID salvo ou o mesmo nome na mesma célula. */
export function machineForReportRow(row, machines = [], cellName) {
  if (!row) return null;
  if (row.machine_id) return machines.find((machine) => machine.id === row.machine_id) || null;
  if (!cellName || row.machine_choice === 'none' || !['production', 'detail'].includes(row.kind)) return null;
  const matches = machines.filter((machine) => machine.active !== false
    && machineKey(machine.cell_name) === machineKey(cellName) && machineKey(machine.name) === machineKey(row.label));
  return matches.length === 1 ? matches[0] : null;
}

/** Linha que lança o total da célula ("Peças embaladas") numa célula com uma única máquina: é essa máquina. */
function onlyMachineOfTotalRow(row, cellName, machines, rows) {
  if (row.kind !== 'production' || (row.key !== 'emb' && machineKey(row.label) !== machineKey(plainCellName(cellName)))) return null;
  const own = machines.filter((machine) => machine.active !== false && machineKey(machine.cell_name) === machineKey(cellName));
  return own.length === 1 && reportUnitForMachine(own[0], cellName) === row.unit && !rows.some((item) => item.machine_id === own[0].id) ? own[0] : null;
}

/** Grava na linha o vínculo encontrado; o banco confere célula, setor e máquina ativa. */
export function linkReportMachines(report, cells = [], machines = []) {
  if (!report?.rows) return report;
  let changed = false;
  const rows = report.rows.map((row) => {
    if (row.machine_id || row.machine_choice === 'none' || row.kind === 'product' || !row.cell_id) return row;
    const cellName = cells.find((cell) => cell.id === row.cell_id)?.name;
    const machine = machineForReportRow(row, machines, cellName) || (cellName ? onlyMachineOfTotalRow(row, cellName, machines, report.rows) : null);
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
  const hidden = new Set(report.hiddenMachines || []);
  for (const machine of [...machines].sort((a, b) => String(a.name).localeCompare(String(b.name), 'pt-BR', { numeric: true }))) {
    if (rows.length >= 100) break;
    if (machine.active === false || !machine.id || hidden.has(machine.id) || !String(machine.name || '').trim()) continue;
    const cell = cells.find((item) => item.active !== false && machineKey(item.name) === machineKey(machine.cell_name));
    if (!cell) continue;
    const fixed = !fixedRows ? [] : REPORT_FIELDS.filter((field) => field.kind === 'production' && field.cellAliases.some((alias) => normalizedName(alias) === normalizedName(cell.name)));
    if (fixed.length && !MACHINE_SECTIONS.has(fixed[0].section)) continue;
    const taken = rows.some((row) => row.machine_id === machine.id
      || (row.cell_id === cell.id && row.kind !== 'product' && machineKey(row.label) === machineKey(machine.name)));
    if (taken) continue;
    const section = fixed[0]?.section || plainCellName(cell.name);
    const row = { key: 'custom-' + machine.id, label: machine.name, section, cellAliases: [], unit: reportUnitForMachine(machine, cell.name),
      kind: 'production', cell_id: cell.id, machine_id: machine.id, values: {}, total: '' };
    // Junto das irmãs, em ordem de nome entre as que vieram do cadastro.
    const next = rows.findIndex((item) => item.section === section && item.key.startsWith('custom-') && String(item.label).localeCompare(String(machine.name), 'pt-BR', { numeric: true }) > 0);
    const last = rows.map((item) => item.section).lastIndexOf(section);
    rows.splice(next >= 0 ? next : last < 0 ? rows.length : last + 1, 0, row);
  }
  if (!fixedRows) {
    for (const cell of cells) {
      if (rows.length >= 100 || cell.active === false || hidden.has(cell.id) || rows.some((row) => row.cell_id === cell.id)) continue;
      rows.push({ key: 'custom-' + cell.id, label: plainCellName(cell.name), section: plainCellName(cell.name), cellAliases: [], unit: reportUnitForMachine(null, cell.name),
        kind: 'production', cell_id: cell.id, machine_id: null, values: {}, total: '' });
    }
    // Ordem do fluxo produtivo (corte, coladeira... embalagem), não a alfabética das máquinas.
    const flow = new Map(cells.map((cell) => [cell.id, flowStageRank(plainCellName(cell.name))]));
    rows.sort((a, b) => (flow.get(a.cell_id) ?? 99) - (flow.get(b.cell_id) ?? 99));
  }
  return rows.length === report.rows.length ? report : { ...report, rows };
}

const isBlank = (value) => value === '' || value == null;
const isUntouched = (row) => isBlank(row.total) && Object.values(row.values || {}).every(isBlank);

/** Espelha o cadastro num relatório que já existe (salvo ou rascunho do aparelho): entram as máquinas
 * cadastradas depois, saem as desativadas e as renomeadas mudam de nome. Só mexe em linha sem
 * lançamento; a que tem quantidade fica exatamente como foi salva. Máquina que a pessoa tirou deste
 * relatório (hiddenMachines) não volta sozinha. */
export function syncReportMachines(report, data = {}) {
  if (!report?.rows) return report;
  const cells = data.cells || [], machines = data.machines || [];
  const active = new Set(machines.filter((machine) => machine.active !== false).map((machine) => machine.id));
  const rows = report.rows.flatMap((row) => {
    const field = row.kind === 'detail' && !row.cell_id ? REPORT_FIELDS.find((item) => item.key === row.key) : null;
    const cell = field && cells.find((item) => item.active !== false && field.cellAliases.some((alias) => normalizedName(alias) === normalizedName(item.name)));
    const current = cell ? { ...row, cell_id: cell.id } : row;
    if (!isUntouched(row)) return [current];
    // Linha criada a partir do cadastro: sai e volta com o nome, a célula e a unidade de agora.
    if (row.key === 'custom-' + row.machine_id || (!row.machine_id && row.key === 'custom-' + row.cell_id)) return [];
    if (row.machine_id && !active.has(row.machine_id)) return row.key.startsWith('custom-') ? [] : [{ ...current, machine_id: null }];
    return [current];
  });
  const mirrored = withRegisteredMachines({ ...report, rows }, cells, machines, { fixedRows: data.fixed_rows !== false });
  // As linhas que saíram e voltaram não mudam a ordem das seções que a pessoa já conhece.
  const sections = [...new Set(report.rows.map((row) => row.section))];
  const place = (row) => { const index = sections.indexOf(row.section); return index < 0 ? sections.length : index; };
  return linkReportMachines({ ...mirrored, rows: [...mirrored.rows].sort((a, b) => place(a) - place(b)) }, cells, machines);
}

/** Relatório da data como ele abre: o salvo ou, num dia novo, as linhas do setor para apontar,
 * sempre com as máquinas e os postos do cadastro de agora. */
export function openDailyReport(date, data) {
  return syncReportMachines(hydrateDailyReport(date, data), data);
}
