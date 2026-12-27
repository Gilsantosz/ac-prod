import { updateOperator } from '@/lib/operatorAdminService';
import { friendlyErrorMessage } from '@/lib/friendlyErrors';
import { linkedCellIds, linkedMachineIds, linkedPrimaryMachineId, withMachineCells } from '@/lib/operatorLinks';

// Equipe de um posto, a partir da célula: o mesmo cadastro da tela Operadores (posto principal e postos
// autorizados), que o banco leva para a escala da Capacidade e para a coleta.
const active = (rows) => (rows || []).filter((row) => row.active !== false);
const machineIds = (operator) => active(operator.machine_assignments).map((row) => row.machine_id);
const unique = (values) => [...new Set(values.filter(Boolean))];

/** Quem trabalha no posto: principal = o posto é o dele; os demais só estão autorizados a usar. */
export function workstationTeam(operators = [], machineId) {
  if (!machineId) return [];
  return operators.filter((operator) => operator.active !== false && (operator.primary_machine_id === machineId || machineIds(operator).includes(machineId)))
    .map((operator) => ({ operator, principal: operator.primary_machine_id === machineId }))
    .sort((a, b) => b.principal - a.principal || String(a.operator.shift).localeCompare(String(b.operator.shift), 'pt-BR') || a.operator.name.localeCompare(b.operator.name, 'pt-BR'));
}

/** Cadastro completo do operador, como a tela Operadores envia, com o que muda por cima. */
export function operatorSavePayload(operator, changes = {}, cellOfMachine = {}) {
  const payload = {
    name: operator.name,
    login_name: operator.login_name,
    shift: operator.shift,
    shift_start_time: operator.shift_start_time,
    shift_end_time: operator.shift_end_time,
    timezone: operator.timezone,
    replacement_enabled: operator.replacement_enabled === true,
    active: operator.active !== false,
    primary_cell_id: operator.primary_cell_id || null,
    primary_machine_id: linkedPrimaryMachineId(operator),
    cell_ids: linkedCellIds(operator),
    machine_ids: linkedMachineIds(operator),
    // Com cadastro de pessoas, a gravação passa pelo mesmo vínculo e atualiza a célula em Pessoas.
    ...(operator.employee_id ? { employee_id: operator.employee_id, employee_revision: operator.employee_revision, employee_request_id: crypto.randomUUID(), corporate_id: operator.corporate_id } : {}),
    ...changes,
  };
  return { ...payload, cell_ids: withMachineCells(payload.cell_ids, payload.machine_ids, cellOfMachine) };
}

export function linkChanges(operator, { cellId, machineId, principal }) {
  const cells = unique([...linkedCellIds(operator), cellId]);
  const machines = unique([...linkedMachineIds(operator), machineId]);
  return principal || !operator.primary_cell_id
    ? { primary_cell_id: cellId, primary_machine_id: principal ? machineId : null, cell_ids: cells, machine_ids: machines }
    : { cell_ids: cells, machine_ids: machines };
}

export function unlinkChanges(operator, machineId) {
  return { primary_machine_id: operator.primary_machine_id === machineId ? null : linkedPrimaryMachineId(operator),
    machine_ids: linkedMachineIds(operator).filter((id) => id !== machineId) };
}

/** Grava uma pessoa por vez; quem falhar volta em `failed` com o motivo, sem desfazer as outras. */
export async function saveWorkstationTeam({ operators = [], cellId, machineId, add = [], remove = [], cellOfMachine = {}, save = updateOperator }) {
  const byId = new Map(operators.map((operator) => [operator.id, operator]));
  const saved = [], failed = [];
  const run = async (operator, changes) => {
    try { await save(operator.id, operatorSavePayload(operator, changes, { ...cellOfMachine, [machineId]: cellId })); saved.push(operator); }
    catch (error) { failed.push({ operator, message: friendlyErrorMessage(error) }); }
  };
  for (const id of remove) if (byId.has(id)) await run(byId.get(id), unlinkChanges(byId.get(id), machineId));
  for (const item of add) if (byId.has(item.id)) await run(byId.get(item.id), linkChanges(byId.get(item.id), { cellId, machineId, principal: item.principal !== false }));
  return { saved, failed };
}
