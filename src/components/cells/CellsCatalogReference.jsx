import { DismissibleDetails } from '@/components/ui/dismissible-details';
import { useEffect, useState } from 'react';
import { ChevronRight, Info, Pencil, Trash2, Factory, Plus, MoreHorizontal, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { CellIcon } from '@/components/daily/DailyTableElements';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';
import ReferencePager from '@/components/design/ReferencePager';
import { machineCapacity, fmtNumber } from './MachineDialog';
import { getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';
import { hoursFromCapacity } from '@/lib/machineGoals';
import { workstationTeam } from '@/lib/workstationTeam';
const key = value => getCanonicalCellKey(value);
// Turno desligado em Capacidade > Configurar: sem horas e fora da meta do dia.
const shiftOff = (cell, value) => hoursFromCapacity(cell) && !(Number(cell[`hoursShift${value}`]) > 0);
// Meta própria por turno em uso, uma linha por unidade: "1º 1.500 · 2º 1.500 peças".
function ownGoals(cell, goals) {
  const byUnit = new Map();
  for (const goal of goals) {
    const index = /^\s*([123])/.exec(String(goal.shift || ''))?.[1];
    if (!index || !(Number(goal.target) > 0) || shiftOff(cell, index)) continue;
    const unit = getUnitLabel(normalizeProductionUnit(goal.metric_unit));
    byUnit.set(unit, [...(byUnit.get(unit) || []), [index, `${index}º ${fmtNumber(goal.target)}`]]);
  }
  return [...byUnit].map(([unit, list]) => `${list.sort((a, b) => a[0] - b[0]).map(item => item[1]).join(' · ')} ${unit}`);
}
/** Célula "por máquinas": a meta é a soma dos postos em uso, a mesma regra do Painel e da Capacidade.
 *  Sem meta de máquina nenhuma, continua valendo a meta própria. */
function cellGoalLines(cell, goals, machines, machineGoals, shift) {
  const fromMachines = cell.goal_mode !== 'machines' ? [] : [...machines.filter(machine => machine.active !== false).reduce((sums, machine) => {
    for (const item of machineCapacity(machine, cell, machineGoals).shifts) {
      if (item.target == null || (shift !== 'all' && item.shift !== shift)) continue;
      const id = `${item.shift}|${normalizeProductionUnit(machine.metric_unit)}`;
      sums.set(id, { shift: item.shift, metric_unit: machine.metric_unit, target: (sums.get(id)?.target || 0) + Number(item.target) });
    }
    return sums;
  }, new Map()).values()];
  return { lines: ownGoals(cell, fromMachines.length ? fromMachines : goals), summed: fromMachines.length > 0 };
}
const initials = (name) => String(name || '').trim().split(/\s+/).filter((part, index, list) => index === 0 || index === list.length - 1).map((part) => part[0]).join('').toUpperCase();
/** Quem trabalha no posto, com a porta para incluir gente ali mesmo. */
function TeamCell({ machine, operators, canEdit, onEdit }) {
  const team = workstationTeam(operators, machine.id), main = team.filter((item) => item.principal);
  const names = team.map(({ operator, principal }) => `${operator.name}${principal ? '' : ' (autorizado)'}`).join(', ');
  if (!team.length) return canEdit ? <button type="button" className="b3-team-add" aria-label={`Incluir equipe em ${machine.name}`} onClick={onEdit}><UserPlus className="size-4" aria-hidden="true" />Incluir equipe</button> : <span className="b3-unavailable-goal">—<i /></span>;
  return <button type="button" className="b3-team" disabled={!canEdit} title={names} aria-label={`Equipe de ${machine.name}: ${names}${canEdit ? '. Abrir para alterar' : ''}`} onClick={onEdit}>
    <span aria-hidden="true">{team.slice(0, 3).map(({ operator, principal }) => <i key={operator.id} data-principal={principal}>{initials(operator.name)}</i>)}{team.length > 3 && <i data-more="true">+{team.length - 3}</i>}</span>
    {main.length === team.length ? `${team.length} ${team.length === 1 ? 'pessoa' : 'pessoas'}` : `${main.length} no posto, ${team.length - main.length} ${team.length - main.length === 1 ? 'autorizada' : 'autorizadas'}`}</button>;
}
export default function CellsCatalogReference({
  cells,
  machines,
  goals,
  goalsLoading,
  machineSearch,
  canEdit,
  onDetail,
  onEditCell,
  onDeleteCell,
  onToggleCell,
  cellBusy,
  onNewMachine,
  onEditMachine,
  onDeleteMachine,
  onToggleMachine,
  machineBusy,
  machineGoals = [],
  operators = [],
  canEditTeam = false,
  openCell = null,
  shift = 'all'
}) {
  const [expanded, setExpanded] = useState({});
  // Depois de salvar uma máquina, a célula dela fica aberta: quem cadastrou vê o resultado.
  useEffect(() => { if (openCell?.id) setExpanded(value => ({ ...value, [openCell.id]: true })); }, [openCell]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const current = Math.min(page, Math.max(1, Math.ceil(cells.length / pageSize)));
  const shown = cells.slice((current - 1) * pageSize, current * pageSize);
  return <><div className="b3-cells-table-scroll" role="region" aria-label="Lista de células" tabIndex={0}><table className="b3-cells-table"><thead><tr>{['Célula / área', 'Situação', '1º Turno', '2º Turno', '3º Turno', 'Máquinas/Postos', 'Metas', 'Ações'].map(title => <th key={title}>{title}</th>)}</tr></thead>{shown.map(cell => {
          const allMachines = machines.filter(machine => key(machine.cell_name) === key(cell.name));
          const visibleMachines = allMachines.filter(machine => !machineSearch.trim() || [machine.name, machine.station_name, machine.metric_unit].some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(machineSearch.trim().toLocaleLowerCase('pt-BR'))));
          const open = expanded[cell.id] ?? cell.id === shown[0]?.id;
          const cellGoals = goals.filter(goal => key(goal.cell_name || goal.area_name) === key(cell.name) && (shift === 'all' || goal.shift === shift));
          const { lines, summed } = cellGoalLines(cell, cellGoals, allMachines, machineGoals, shift);
          return <tbody key={cell.id}><tr className="b3-cell-parent-row"><td><button className="cell-expand-control" type="button" aria-expanded={open} aria-controls={`cell-machines-${cell.id}`} aria-label={`${open ? 'Recolher' : 'Expandir'} máquinas de ${cell.name}`} onClick={() => setExpanded(value => ({
                  ...value,
                  [cell.id]: !open
                }))}><ChevronRight className={open ? 'size-4 rotate-90' : 'size-4'} /><CellIcon cell={cell.name} className="size-9 rounded-lg" iconClassName="size-5" /><span><strong>{cell.name}</strong><small>{cell.description || 'Sem descrição cadastrada'}</small></span></button></td><td><span className="b3-state" data-active={cell.active !== false}>{cell.active !== false ? 'Ativa' : 'Inativa'}</span></td>{[1, 2, 3].map(value => <td className="b3-cell-hours" key={value} title={hoursFromCapacity(cell) ? `Horas produtivas do ${value}º turno, vindas da Capacidade` : `Horas cadastradas para o ${value}º turno`}>{shiftOff(cell, value) ? 'Inativo' : cell[`hoursShift${value}`] == null ? '—' : `${Number(cell[`hoursShift${value}`]).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}h`}</td>)}<td>{allMachines.length}</td><td>{lines.length && !goalsLoading ? lines.map(line => <span key={line} className="block whitespace-nowrap tabular-nums" title={summed ? 'Soma das metas das máquinas em uso, por turno' : 'Meta própria vigente da célula em cada turno'}>{line}</span>) : <span className="b3-cell-goal-pending" title={goalsLoading ? 'Consulta de metas pendente.' : 'Célula sem meta própria vigente.'}>—<i aria-hidden="true" /></span>}</td><td><div className="b3-cell-actions"><DismissibleDetails className="b3-row-menu"><summary aria-label={`Ações da célula ${cell.name}`}><MoreHorizontal className="size-5" /></summary><div><Button variant="ghost" aria-label={`Detalhes de ${cell.name}`} onClick={() => onDetail(cell)}><Info className="size-4" />Detalhes</Button><Button variant="ghost" disabled={!canEdit} aria-label={`Editar célula ${cell.name}`} onClick={() => onEditCell(cell)}><Pencil className="size-4" />Editar célula</Button><Button variant="ghost" disabled={!canEdit} aria-label={`Excluir célula ${cell.name}`} onClick={() => onDeleteCell(cell)}><Trash2 className="size-4" />Excluir célula</Button><label><Switch aria-label={`Célula ${cell.name} ativa`} checked={cell.active !== false} disabled={!canEdit || cellBusy} onCheckedChange={active => onToggleCell(cell, active)} />Célula ativa</label></div></DismissibleDetails><button type="button" aria-label={`${open ? 'Recolher' : 'Expandir'} detalhes de ${cell.name}`} onClick={() => setExpanded(value => ({
                    ...value,
                    [cell.id]: !open
                  }))}><ChevronRight className={open ? 'size-4 rotate-90' : 'size-4'} /></button></div></td></tr>{open && <tr className="b3-cell-machine-expansion"><td colSpan={8}><div id={`cell-machines-${cell.id}`}><header><span><Factory className="size-4" />Máquinas e postos · {cell.name}{cell.goal_mode === 'machines' ? ' · meta = soma das máquinas' : ''}</span><Button size="sm" variant="outline" disabled={!canEdit} aria-label={`Adicionar máquina em ${cell.name}`} onClick={() => onNewMachine(cell.name)}><Plus className="size-3" />Nova máquina/posto</Button></header><table className="b3-nested-machines"><thead><tr>{['Máquina/Posto', 'Equipe', 'Situação', 'Capacidade/h', '1º Turno', '2º Turno', '3º Turno', 'Meta do dia', 'Ações'].map(title => <th key={title}>{title}</th>)}</tr></thead><tbody>{visibleMachines.map(machine => <tr key={machine.id}><td><strong>{machine.name}</strong></td><td><TeamCell machine={machine} operators={operators} canEdit={canEdit && canEditTeam} onEdit={() => onEditMachine(machine)} /></td><td><span className="b3-machine-state" data-active={machine.active !== false}>{machine.active !== false ? 'Ativo' : 'Inativo'}</span></td>{(() => { const cap = machineCapacity(machine, cell, machineGoals); const unit = getUnitLabel(normalizeProductionUnit(machine.metric_unit)); const day = cap.shifts.reduce((sum, item, index) => item.target == null || shiftOff(cell, index + 1) ? sum : (sum ?? 0) + item.target, null);
                  return <><td>{cap.configured ? <span title="Capacidade real / nominal por hora">{fmtNumber(cap.perHour.capacity)} / {fmtNumber(cap.perHour.nominal)} {unit}</span> : <Button size="sm" variant="link" className="h-auto p-0" disabled={!canEdit} onClick={() => onEditMachine(machine)} aria-label={`Informar capacidade de ${machine.name}`}>Informar capacidade</Button>}</td>
                    {cap.shifts.map((item, index) => shiftOff(cell, index + 1) ? <td key={item.shift} title="Turno desligado na Capacidade"><span className="b3-unavailable-goal">—<i /></span></td> : <td key={item.shift} className="tabular-nums" title={item.target == null ? 'Sem meta da máquina neste turno' : `Meta ${fmtNumber(item.target)} · real ${fmtNumber(item.capacity)} · nominal ${fmtNumber(item.nominal)}`}>{fmtNumber(item.target)}</td>)}
                    <td className="tabular-nums" title={day == null ? 'Sem meta individual desta máquina; vale a meta da célula.' : undefined}>{day == null ? <span className="b3-unavailable-goal">—<i /></span> : `${fmtNumber(day)} ${unit}`}</td></>; })()}<td><div className="b3-cell-actions"><DismissibleDetails className="b3-row-menu"><summary aria-label={`Ações da máquina ${machine.name}`}><MoreHorizontal className="size-4" /></summary><div><Button variant="ghost" disabled={!canEdit} aria-label={`Editar máquina ${machine.name} em ${cell.name}`} onClick={() => onEditMachine(machine)}><Pencil className="size-4" />Editar máquina</Button><Button variant="ghost" disabled={!canEdit} aria-label={`Excluir máquina ${machine.name} em ${cell.name}`} onClick={() => onDeleteMachine(machine)}><Trash2 className="size-4" />Excluir máquina</Button></div></DismissibleDetails><Switch aria-label={`Máquina ${machine.name} ativa em ${cell.name}`} checked={machine.active !== false} disabled={!canEdit || machineBusy} onCheckedChange={active => onToggleMachine(machine, active)} /></div></td></tr>)}</tbody></table>{!visibleMachines.length && <p className="b3-reference-empty">{allMachines.length ? 'Nenhuma máquina corresponde à busca.' : 'Nenhuma máquina ou posto nesta célula. Use “Nova máquina/posto” para cadastrar e informar a capacidade.'}</p>}</div></td></tr>}</tbody>;
        })}</table></div><ReferencePager count={cells.length} page={current} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={value => {
      setPageSize(value);
      setPage(1);
    }} label="células" /></>;
}
