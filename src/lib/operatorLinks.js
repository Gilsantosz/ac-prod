// Vínculos de posto que o banco aceita gravar. Máquina fora de uso é recusada por ele, e isso travava
// qualquer alteração em quem ainda estava ligado a ela ("Uma máquina selecionada não pertence às células autorizadas").
const active = (rows) => (rows || []).filter((row) => row.active !== false);
const unique = (values) => [...new Set(values.filter(Boolean))];

/** Postos da pessoa que estão fora de uso: saem do cadastro no próximo salvamento. */
export function retiredMachines(operator) {
  const rows = active(operator?.machine_assignments).filter((row) => row.production_machines?.active === false).map((row) => ({ id: row.machine_id, name: row.production_machines.name }));
  const primary = operator?.primary_machine;
  if (operator?.primary_machine_id && primary?.active === false && !rows.some((row) => row.id === operator.primary_machine_id)) rows.push({ id: operator.primary_machine_id, name: primary.name });
  return rows;
}
export function linkedCellIds(operator) {
  return unique([...active(operator?.cell_assignments).map((row) => row.cell_id), operator?.primary_cell_id]);
}
export function linkedMachineIds(operator) {
  const retired = new Set(retiredMachines(operator).map((row) => row.id));
  return unique([...active(operator?.machine_assignments).map((row) => row.machine_id), operator?.primary_machine_id]).filter((id) => !retired.has(id));
}
export function linkedPrimaryMachineId(operator) {
  return retiredMachines(operator).some((row) => row.id === operator?.primary_machine_id) ? null : operator?.primary_machine_id || null;
}
/** A célula de cada posto precisa estar liberada: posto que mudou de célula libera a nova. */
export function withMachineCells(cellIds, machineIds, cellOfMachine = {}) {
  return unique([...cellIds, ...machineIds.map((id) => cellOfMachine[id])]);
}
