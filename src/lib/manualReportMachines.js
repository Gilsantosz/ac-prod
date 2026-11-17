import { REPORT_FIELDS, REPORT_UNITS, normalizedName } from '@/lib/manualDailyReport';

// Seções do relatório manual que são máquinas de produção. Embalagem registra
// totais (peças, capas), não máquinas; ATR e Linha Evidência são detalhes.
const spaced = (value) => normalizedName(String(value || '').replace(/\s+/g, ' '));
const MACHINE_SECTIONS = new Set(['Coladeira', 'Seccionadora', 'Usinagem']);

/** Máquinas do relatório manual na célula correspondente do setor, indicando as
 * que ainda não existem no cadastro (mesmo nome e célula, sem acento/maiúscula). */
export function manualReportMachineCandidates(cells = [], machines = []) {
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
