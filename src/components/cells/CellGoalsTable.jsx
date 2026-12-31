import { Pencil, Trash2 } from 'lucide-react';
import { CellIcon } from '@/components/daily/DailyTableElements';
import { getUnitLabel, normalizeProductionUnit } from '@/lib/productionUnitRules';
import { stageRankForCell } from '@/lib/shiftCenter';
import IconAction from './IconAction';

const fmt = (value) => Number(value ?? 0).toLocaleString('pt-BR');
const cellOf = (goal) => goal.cell_name || goal.area_name;
const day = (goal) => String(goal.date || goal.inherited_from_date || '').split('-').reverse().join('/');

/** Junta as metas da mesma célula, na ordem do fluxo da peça e dos turnos. */
export function goalsByCell(goals) {
  const groups = new Map();
  for (const goal of goals) groups.set(cellOf(goal), [...(groups.get(cellOf(goal)) || []), goal]);
  return [...groups].map(([cell, list]) => [cell, [...list].sort((a, b) => String(a.shift).localeCompare(String(b.shift), 'pt-BR'))])
    .sort(([a], [b]) => stageRankForCell(a) - stageRankForCell(b) || a.localeCompare(b, 'pt-BR'));
}

/** Metas vigentes no dia: uma célula por grupo, um turno por linha. */
export default function CellGoalsTable({ goals, canEdit, onEdit, onRemove }) {
  return <div className="cl-table-scroll" role="region" aria-label="Metas vigentes por célula e turno" tabIndex={0}>
    <table className="cl-table cl-goals" role="table">
      <thead role="rowgroup"><tr role="row">
        <th role="columnheader" scope="col">Célula</th><th role="columnheader" scope="col">Turno</th><th role="columnheader" scope="col" className="cl-num">Meta</th><th role="columnheader" scope="col">Unidade</th>
        <th role="columnheader" scope="col" className="cl-num">Capacidade</th><th role="columnheader" scope="col">Uso da capacidade</th><th role="columnheader" scope="col">Vigente desde</th><th role="columnheader" scope="col"><span className="sr-only">Ações</span></th>
      </tr></thead>
      {goalsByCell(goals).map(([cell, list]) => <tbody role="rowgroup" key={cell}>{list.map((goal, index) => {
        const use = goal.capacity > 0 ? Math.round((goal.target / goal.capacity) * 100) : null;
        return <tr role="row" key={`${goal.id}-${goal.effective_date}`}>
          {index === 0 && <th role="rowheader" scope="rowgroup" rowSpan={list.length}><span className="cl-group"><CellIcon cell={cell} /><span>{cell}</span></span></th>}
          <td role="cell" className="cl-g-shift">{goal.shift}</td>
          <td role="cell" className="cl-num cl-g-target"><strong>{fmt(goal.target)}</strong></td>
          <td role="cell" className="cl-g-unit">{goal.metric_unit_label || getUnitLabel(normalizeProductionUnit(goal.metric_unit))}</td>
          <td role="cell" className="cl-num cl-g-capacity" data-label="Capacidade">{fmt(goal.capacity)}</td>
          <td role="cell" className="cl-g-use" data-label="Uso">{use == null ? <span className="cl-none">Sem capacidade</span> : <span className="cl-use" data-over={use > 100} title={use > 100 ? 'A meta passa da capacidade informada.' : undefined}><i aria-hidden="true"><b style={{ '--use': `${Math.min(use, 100)}%` }} /></i>{use}% da cap.</span>}</td>
          <td role="cell" className="cl-g-since" data-label="Desde">{day(goal)}</td>
          <td role="cell" className="cl-g-actions"><span>
            <IconAction disabled={!canEdit} label={`Editar meta de ${cell}, ${goal.shift}`} onClick={() => onEdit(goal)}><Pencil className="size-4" /></IconAction>
            <IconAction disabled={!canEdit} label={`Remover meta de ${cell}, ${goal.shift}`} destructive onClick={() => onRemove(goal)}><Trash2 className="size-4" /></IconAction>
          </span></td>
        </tr>;
      })}</tbody>)}
    </table>
  </div>;
}
