import { useMemo } from 'react';
import { Factory, Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { manualReportMachineCandidates } from '@/lib/manualReportMachines';
import { getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';
import { MACHINE_SHIFTS, fmtNumber, machineCapacity } from './MachineDialog';

const spaced = (value) => String(value || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');

/** Resumo das máquinas da célula no modal "Editar célula". Cadastrar, editar,
 * mover e informar capacidade acontecem na janela única de máquina. */
export default function CellMachinesEditor({ cell, machines = [], goals = [], canEdit, onNewMachine, onEditMachine }) {
  const own = machines.filter((machine) => spaced(machine.cell_name) === spaced(cell.name));
  const fromReport = useMemo(() => manualReportMachineCandidates([cell], machines).filter((item) => !item.existing), [cell, machines]);
  const totals = MACHINE_SHIFTS.map(([shift]) => own.filter((machine) => machine.active !== false)
    .reduce((sum, machine) => sum + (machineCapacity(machine, cell, goals).shifts.find((item) => item.shift === shift)?.target || 0), 0));
  return <section className="space-y-3 border-t pt-4" aria-label={`Máquinas de ${cell.name}`}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h3 className="flex items-center gap-2 text-sm font-semibold"><Factory className="size-4" aria-hidden="true" />Máquinas e postos desta célula ({own.length})</h3>
        <p className="text-xs text-muted-foreground">Soma das metas em uso: {MACHINE_SHIFTS.map(([shift], index) => `${shift.replace(' Turno', '')} ${fmtNumber(totals[index])}`).join(' · ')}{cell.goal_mode === 'machines' ? ' — usada como meta da célula.' : '.'}</p></div>
      {canEdit && <Button type="button" size="sm" onClick={() => onNewMachine({ cell: cell.name })}><Plus className="size-3.5" aria-hidden="true" />Nova máquina/posto nesta célula</Button>}
    </div>
    {!own.length ? <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">Nenhuma máquina ou posto nesta célula. Use “Nova máquina/posto nesta célula” para cadastrar e informar a capacidade.</p>
      : <ul className="divide-y rounded-lg border">{own.map((machine) => {
        const cap = machineCapacity(machine, cell, goals);
        const unit = getUnitLabel(normalizeProductionUnit(machine.metric_unit));
        return <li key={machine.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5 text-sm" aria-label={`Máquina ${machine.name}`}>
          <span><strong>{machine.name}</strong>{machine.active === false && <span className="ml-2 text-xs text-muted-foreground">inativa</span>}
            <small className="block text-xs text-muted-foreground">{cap.configured ? `Real ${fmtNumber(cap.perHour.capacity)}/h · nominal ${fmtNumber(cap.perHour.nominal)}/h · meta ${fmtNumber(cap.perHour.target)}/h ${unit}` : `${unit} · capacidade não informada`}</small></span>
          {canEdit && <Button type="button" size="sm" variant="outline" onClick={() => onEditMachine(machine)} aria-label={`Editar máquina ${machine.name}`}><Pencil className="size-3.5" aria-hidden="true" />{cap.configured ? 'Editar' : 'Informar capacidade'}</Button>}
        </li>;
      })}</ul>}
    {canEdit && fromReport.length > 0 && <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-xs font-medium">Máquinas do relatório manual desta célula:</span>
      {fromReport.map((item) => <Button key={item.key} type="button" size="sm" variant="outline" onClick={() => onNewMachine({ cell: cell.name, name: item.name, unit: item.metric_unit })}><Plus className="size-3.5" aria-hidden="true" />{item.name}</Button>)}</div>}
  </section>;
}
