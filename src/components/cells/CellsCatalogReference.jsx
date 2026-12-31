import { DismissibleDetails } from '@/components/ui/dismissible-details';
import { useEffect, useState } from 'react';
import { ChevronRight, Info, Pencil, Trash2, Plus, MoreHorizontal, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { CellIcon } from '@/components/daily/DailyTableElements';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';
import ReferencePager from '@/components/design/ReferencePager';
import { machineCapacity, fmtNumber } from './MachineDialog';
import { cellGoalLines, shiftOff } from './cellGoalLines';
import { getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';
import { hoursFromCapacity } from '@/lib/machineGoals';
import { stageRankForCell } from '@/lib/shiftCenter';
import { workstationTeam } from '@/lib/workstationTeam';

const SHIFTS = [1, 2, 3];
const OUTSIDE_FLOW = 99;
const key = value => getCanonicalCellKey(value);
const initials = (name) => String(name || '').trim().split(/\s+/).filter((part, index, list) => index === 0 || index === list.length - 1).map((part) => part[0]).join('').toUpperCase();
const hoursText = (cell, value) => {
  if (shiftOff(cell, value)) return 'Inativo';
  const hours = cell[`hoursShift${value}`];
  return hours == null ? '—' : `${Number(hours).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}h`;
};

/** Quem trabalha no posto, com a porta para incluir gente ali mesmo. */
function TeamCell({ machine, operators, canEdit, onEdit }) {
  const team = workstationTeam(operators, machine.id), main = team.filter((item) => item.principal);
  const names = team.map(({ operator, principal }) => `${operator.name}${principal ? '' : ' (autorizado)'}`).join(', ');
  if (!team.length) return canEdit ? <button type="button" className="cl-team cl-team-add" aria-label={`Incluir equipe em ${machine.name}`} onClick={onEdit}><UserPlus className="size-4" aria-hidden="true" />Incluir equipe</button> : <span className="cl-none">Sem equipe</span>;
  return <button type="button" className="cl-team" disabled={!canEdit} title={names} aria-label={`Equipe de ${machine.name}: ${names}${canEdit ? '. Abrir para alterar' : ''}`} onClick={onEdit}>
    <span className="cl-team-faces" aria-hidden="true">{team.slice(0, 3).map(({ operator, principal }) => <i key={operator.id} data-principal={principal}>{initials(operator.name)}</i>)}{team.length > 3 && <i data-more="true">+{team.length - 3}</i>}</span>
    <span>{main.length === team.length ? `${team.length} ${team.length === 1 ? 'pessoa' : 'pessoas'}` : `${main.length} no posto, ${team.length - main.length} ${team.length - main.length === 1 ? 'autorizada' : 'autorizadas'}`}</span></button>;
}

function MachineRow({ machine, cell, machineGoals, date, operators, canEdit, canEditTeam, busy, onEdit, onDelete, onToggle }) {
  // Capacidade por hora: o cadastro de hoje. Meta de cada turno: a que vale no dia escolhido.
  const { configured, perHour } = machineCapacity(machine, cell, machineGoals);
  const { shifts } = machineCapacity(machine, cell, machineGoals, date);
  const unit = getUnitLabel(normalizeProductionUnit(machine.metric_unit));
  const day = shifts.reduce((sum, item, index) => item.target == null || shiftOff(cell, index + 1) ? sum : (sum ?? 0) + item.target, null);
  const active = machine.active !== false;
  return <tr role="row" data-inactive={!active}>
    <td role="cell" className="cl-m-name"><strong>{machine.name}</strong>{machine.station_name && <small>Posto {machine.station_name}</small>}</td>
    <td role="cell" className="cl-m-team"><TeamCell machine={machine} operators={operators} canEdit={canEdit && canEditTeam} onEdit={() => onEdit(machine)} /></td>
    <td role="cell" className="cl-m-state"><span className="cl-switch"><Switch aria-label={`Máquina ${machine.name} ativa em ${cell.name}`} checked={active} disabled={!canEdit || busy} onCheckedChange={value => onToggle(machine, value)} /><span aria-hidden="true">{active ? 'Ativo' : 'Inativo'}</span></span></td>
    <td role="cell" className="cl-m-capacity" data-label="Capacidade por hora">{configured
      ? <span title="Capacidade real / nominal por hora">{fmtNumber(perHour.capacity)} / {fmtNumber(perHour.nominal)} {unit}</span>
      : <button type="button" className="cl-link" disabled={!canEdit} onClick={() => onEdit(machine)} aria-label={`Informar capacidade de ${machine.name}`}>Informar capacidade</button>}</td>
    {shifts.map((item, index) => {
      const off = shiftOff(cell, index + 1);
      return <td role="cell" key={item.shift} className="cl-num cl-m-shift" data-label={`${index + 1}º turno`} title={off ? 'Turno desligado na Capacidade' : item.target == null ? 'Sem meta da máquina neste turno' : `Meta ${fmtNumber(item.target)}, real ${fmtNumber(item.capacity)}, nominal ${fmtNumber(item.nominal)}`}>{off ? <span className="cl-none">Inativo</span> : fmtNumber(item.target)}</td>;
    })}
    <td role="cell" className="cl-num cl-m-day" data-label="Meta do dia" title={day == null ? 'Sem meta individual desta máquina; vale a meta da célula.' : undefined}>{day == null ? <span className="cl-none b3-unavailable-goal">—</span> : <strong>{fmtNumber(day)} {unit}</strong>}</td>
    <td role="cell" className="cl-m-actions"><DismissibleDetails className="b3-row-menu"><summary aria-label={`Ações da máquina ${machine.name}`}><MoreHorizontal className="size-4" /></summary><div>
      <Button variant="ghost" disabled={!canEdit} aria-label={`Editar máquina ${machine.name} em ${cell.name}`} onClick={() => onEdit(machine)}><Pencil className="size-4" />Editar máquina</Button>
      <Button variant="ghost" disabled={!canEdit} aria-label={`Excluir máquina ${machine.name} em ${cell.name}`} onClick={() => onDelete(machine)}><Trash2 className="size-4" />Excluir máquina</Button>
    </div></DismissibleDetails></td>
  </tr>;
}

/** O livro da linha: as células na ordem em que a peça passa, ligadas por um trilho, com as máquinas de cada uma dentro. */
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
  shift = 'all',
  date
}) {
  const [expanded, setExpanded] = useState({});
  // Depois de salvar uma máquina, a célula dela fica aberta: quem cadastrou vê o resultado.
  useEffect(() => { if (openCell?.id) setExpanded(value => ({ ...value, [openCell.id]: true })); }, [openCell]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const current = Math.min(page, Math.max(1, Math.ceil(cells.length / pageSize)));
  const shown = cells.slice((current - 1) * pageSize, current * pageSize);
  const query = machineSearch.trim().toLocaleLowerCase('pt-BR');
  // Trilho: só as etapas do fluxo da peça; a primeira e a última são as pontas.
  const flow = cells.filter(cell => stageRankForCell(cell.name) < OUTSIDE_FLOW);
  const place = cell => {
    const index = flow.indexOf(cell);
    if (index < 0 || flow.length < 2) return undefined;
    return index === 0 ? 'start' : index === flow.length - 1 ? 'end' : 'middle';
  };
  return <><div className="b3-cells-table-scroll cl-ledger" role="region" aria-label="Lista de células" tabIndex={0}><table className="b3-cells-table" role="table">
    <thead role="rowgroup">
      <tr role="row"><th role="columnheader" scope="col" rowSpan={2}>Célula, na ordem do fluxo</th><th role="columnheader" scope="col" rowSpan={2}>Situação</th><th role="columnheader" scope="colgroup" colSpan={3} className="cl-span">Horas por turno</th><th role="columnheader" scope="col" rowSpan={2} className="cl-num">Máquinas</th><th role="columnheader" scope="col" rowSpan={2}>Meta por turno</th><th role="columnheader" scope="col" rowSpan={2}><span className="sr-only">Ações</span></th></tr>
      <tr role="row">{SHIFTS.map(value => <th role="columnheader" scope="col" key={value} className="cl-num">{value}º</th>)}</tr>
    </thead>
    {shown.map(cell => {
      const allMachines = machines.filter(machine => key(machine.cell_name) === key(cell.name));
      const visibleMachines = allMachines.filter(machine => !query || [machine.name, machine.station_name, machine.metric_unit].some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(query)));
      const open = expanded[cell.id] ?? cell.id === shown[0]?.id;
      const cellGoals = goals.filter(goal => key(goal.cell_name || goal.area_name) === key(cell.name) && (shift === 'all' || goal.shift === shift));
      const { lines, summed } = cellGoalLines(cell, cellGoals, allMachines, machineGoals, { shift, date });
      const active = cell.active !== false;
      return <tbody role="rowgroup" key={cell.id} data-flow={place(cell)} data-open={open}>
        <tr role="row" className="b3-cell-parent-row" data-inactive={!active}>
          <td role="cell" className="cl-c-name"><button className="cl-expand" type="button" aria-expanded={open} aria-controls={`cell-machines-${cell.id}`} aria-label={`${open ? 'Recolher' : 'Expandir'} máquinas de ${cell.name}`} onClick={() => setExpanded(value => ({ ...value, [cell.id]: !open }))}>
            <ChevronRight className="cl-chevron size-4" aria-hidden="true" /><CellIcon cell={cell.name} className="cl-station size-9 rounded-lg" iconClassName="size-5" /><span><strong>{cell.name}</strong>{cell.description && <small>{cell.description}</small>}</span></button></td>
          <td role="cell" className="cl-c-state"><span className="cl-state" data-active={active}>{active ? 'Ativa' : 'Inativa'}</span></td>
          {SHIFTS.map(value => <td role="cell" className="cl-num cl-c-hours" key={value} data-label={`${value}º`} data-off={shiftOff(cell, value)} title={hoursFromCapacity(cell) ? `Horas produtivas do ${value}º turno, vindas da Capacidade` : `Horas cadastradas para o ${value}º turno`}>{hoursText(cell, value)}</td>)}
          <td role="cell" className="cl-num cl-c-count" data-label="Máquinas">{allMachines.length}</td>
          <td role="cell" className="cl-c-goal" data-label="Meta">{lines.length && !goalsLoading
            ? lines.map(line => <span key={line} className="cl-goal" title={summed ? 'Soma das metas das máquinas em uso, por turno' : 'Meta própria vigente da célula em cada turno'}>{line}</span>)
            : <span className="cl-none" title={goalsLoading ? 'Consulta de metas pendente.' : 'Célula sem meta própria vigente.'}>—</span>}</td>
          <td role="cell" className="cl-c-actions"><DismissibleDetails className="b3-row-menu"><summary aria-label={`Ações da célula ${cell.name}`}><MoreHorizontal className="size-5" /></summary><div>
            <Button variant="ghost" aria-label={`Detalhes de ${cell.name}`} onClick={() => onDetail(cell)}><Info className="size-4" />Detalhes</Button>
            <Button variant="ghost" disabled={!canEdit} aria-label={`Editar célula ${cell.name}`} onClick={() => onEditCell(cell)}><Pencil className="size-4" />Editar célula</Button>
            <Button variant="ghost" disabled={!canEdit} aria-label={`Excluir célula ${cell.name}`} onClick={() => onDeleteCell(cell)}><Trash2 className="size-4" />Excluir célula</Button>
            <label><Switch aria-label={`Célula ${cell.name} ativa`} checked={active} disabled={!canEdit || cellBusy} onCheckedChange={value => onToggleCell(cell, value)} />Célula ativa</label>
          </div></DismissibleDetails></td>
        </tr>
        {open && <tr role="row" className="cl-machines"><td role="cell" colSpan={8}><div id={`cell-machines-${cell.id}`} className="cl-well">
          <header><strong>Máquinas e postos</strong>{cell.goal_mode === 'machines' && <p>A meta da célula é a soma das máquinas em uso.</p>}<Button size="sm" variant="outline" disabled={!canEdit} aria-label={`Adicionar máquina em ${cell.name}`} onClick={() => onNewMachine(cell.name)}><Plus className="size-4" />Nova máquina/posto</Button></header>
          {visibleMachines.length > 0 && <table className="cl-machine-table" role="table" aria-label={`Máquinas e postos de ${cell.name}`}>
            <thead role="rowgroup">
              <tr role="row"><th role="columnheader" scope="col" rowSpan={2}>Máquina ou posto</th><th role="columnheader" scope="col" rowSpan={2}>Equipe</th><th role="columnheader" scope="col" rowSpan={2}>Situação</th><th role="columnheader" scope="col" rowSpan={2}>Capacidade por hora<small>real / nominal</small></th><th role="columnheader" scope="colgroup" colSpan={3} className="cl-span">Meta por turno</th><th role="columnheader" scope="col" rowSpan={2} className="cl-num">Meta do dia</th><th role="columnheader" scope="col" rowSpan={2}><span className="sr-only">Ações</span></th></tr>
              <tr role="row">{SHIFTS.map(value => <th role="columnheader" scope="col" key={value} className="cl-num">{value}º</th>)}</tr>
            </thead>
            <tbody role="rowgroup">{visibleMachines.map(machine => <MachineRow key={machine.id} machine={machine} cell={cell} machineGoals={machineGoals} date={date} operators={operators} canEdit={canEdit} canEditTeam={canEditTeam} busy={machineBusy} onEdit={onEditMachine} onDelete={onDeleteMachine} onToggle={onToggleMachine} />)}</tbody>
          </table>}
          {!visibleMachines.length && <p className="cl-well-empty">{allMachines.length ? 'Nenhuma máquina corresponde à busca.' : 'Nenhuma máquina ou posto nesta célula. Use “Nova máquina/posto” para cadastrar e informar a capacidade.'}</p>}
        </div></td></tr>}
      </tbody>;
    })}
  </table></div><ReferencePager count={cells.length} page={current} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={value => {
    setPageSize(value);
    setPage(1);
  }} label="células" /></>;
}
