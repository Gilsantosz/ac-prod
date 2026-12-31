import { ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { CellIcon } from '@/components/daily/DailyTableElements';
import { hoursFromCapacity } from '@/lib/machineGoals';
import { getCanonicalCellKey } from '@/lib/productionStagePolicyService';
import { getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';
import { cellGoalLines } from './cellGoalLines';
import { fmtNumber, machineCapacity } from './MachineDialog';
import IconAction from './IconAction';

const SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
const key = (value) => getCanonicalCellKey(value);
const hours = (cell, index) => Number(cell[`hoursShift${index}`] ?? 8).toLocaleString('pt-BR');

// Como na lista: real e nominal são os do cadastro de hoje; a meta é a que vale no dia escolhido.
function capacityText(machine, cell, machineGoals, date) {
  const { configured, perHour } = machineCapacity(machine, cell, machineGoals);
  const { target } = machineCapacity(machine, cell, machineGoals, date).perHour;
  const unit = getUnitLabel(normalizeProductionUnit(machine.metric_unit || 'peças'));
  return configured
    ? `Real ${fmtNumber(perHour.capacity)}/h, nominal ${fmtNumber(perHour.nominal)}/h, meta ${fmtNumber(target)}/h ${unit}`
    : `${unit}, capacidade não informada`;
}

/** A mesma lista de células em cartões: cada célula com as suas máquinas, sem abrir nada. */
export default function CellCards({ cells, machines, goals, goalsLoading, machineGoals, machineSearch, goalsLabel, shift, date, canEdit, cellBusy, machineBusy,
  onDetail, onEditCell, onDeleteCell, onToggleCell, onNewMachine, onEditMachine, onDeleteMachine, onToggleMachine }) {
  const query = machineSearch.trim().toLowerCase();
  return <div className="cl-cards">{cells.map((cell) => {
    const all = machines.filter((machine) => key(machine.cell_name) === key(cell.name));
    const shown = all.filter((machine) => !query || [machine.name, machine.station_name, machine.metric_unit].some((value) => String(value || '').toLowerCase().includes(query)));
    const active = cell.active !== false;
    return <article key={cell.id} className="cl-card" data-testid="cell-card" aria-label={`Célula ${cell.name}`} data-inactive={!active}>
      <header>
        <CellIcon cell={cell.name} className="size-9 rounded-lg" iconClassName="size-5" />
        <div><h2>{cell.name}</h2>{cell.description && <p>{cell.description}</p>}</div>
        {!active && <span className="cl-state" data-active="false">Inativa</span>}
      </header>
      <dl>
        <div><dt>Postos</dt><dd>{all.length}</dd></div>
        <div><dt>{goalsLabel}</dt><dd>{goalsLoading ? '—' : cellGoalLines(cell, goals.filter((goal) => key(goal.cell_name || goal.area_name) === key(cell.name)), all, machineGoals, { shift, date }).count}</dd></div>
        <div><dt>Horas por turno</dt><dd className="cl-card-hours">{SHIFTS.map((shift, index) => <span key={shift} aria-label={`${shift}: ${hours(cell, index + 1)} horas`}>{index + 1}º · {hoursFromCapacity(cell) && !cell[`hoursShift${index + 1}`] ? 'inativo' : `${hours(cell, index + 1)}h`}</span>)}</dd></div>
      </dl>
      <div className="cl-card-machines">
        <div className="cl-card-bar"><h3>Máquinas e postos</h3>
          <Button variant="ghost" size="sm" disabled={!canEdit} onClick={() => onNewMachine(cell.name)} aria-label={`Adicionar máquina em ${cell.name}`}><Plus className="size-4" />Máquina/Posto</Button></div>
        {!shown.length ? <p className="cl-well-empty">{all.length ? 'Nenhuma máquina ou posto corresponde à busca' : 'Nenhuma máquina ou posto nesta célula'}</p>
          : <ul>{shown.map((machine) => <li key={machine.id} data-inactive={machine.active === false}>
            <div><strong title={machine.name}>{machine.name}</strong><small>{machine.station_name ? `Posto ${machine.station_name} · ` : ''}{capacityText(machine, cell, machineGoals, date)}</small></div>
            <Switch aria-label={`Máquina ${machine.name} ativa em ${cell.name}`} checked={machine.active !== false} disabled={!canEdit || machineBusy} onCheckedChange={(value) => onToggleMachine(machine, value)} />
            <IconAction disabled={!canEdit} label={`Editar máquina ${machine.name} em ${cell.name}`} onClick={() => onEditMachine(machine)}><Pencil className="size-4" /></IconAction>
            <IconAction disabled={!canEdit} label={`Excluir máquina ${machine.name} em ${cell.name}`} destructive onClick={() => onDeleteMachine(machine)}><Trash2 className="size-4" /></IconAction>
          </li>)}</ul>}
      </div>
      <footer>
        <label className="cl-switch"><Switch aria-label={`Célula ${cell.name} ativa`} checked={active} disabled={!canEdit || cellBusy} onCheckedChange={(value) => onToggleCell(cell, value)} />{active ? 'Ativa' : 'Inativa'}</label>
        <Button variant="ghost" size="sm" onClick={() => onDetail(cell)} aria-label={`Detalhes de ${cell.name}`}>Detalhes<ChevronRight className="size-4" /></Button>
        <IconAction disabled={!canEdit} label={`Editar célula ${cell.name}`} onClick={() => onEditCell(cell)}><Pencil className="size-4" /></IconAction>
        <IconAction disabled={!canEdit} label={`Excluir célula ${cell.name}`} destructive onClick={() => onDeleteCell(cell)}><Trash2 className="size-4" /></IconAction>
      </footer>
    </article>;
  })}</div>;
}
