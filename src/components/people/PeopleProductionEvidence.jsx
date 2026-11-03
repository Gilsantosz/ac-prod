import { useMemo, useState } from 'react';
import { usePeopleDashboardSources } from '@/hooks/usePeopleDashboardSources';
import { usePeopleCapacityResources } from '@/hooks/usePeopleCapacityResources';
import { addCivilDays } from '@/lib/peopleCapacityDomain';
import { normalizeProductionUnit, getUnitLabel } from '@/lib/productionUnitRules';
import { validPeopleDateRange } from '@/lib/peopleDashboardNavigation';
import { PeopleTable } from './PeopleShared';
import { civilToday, civilDate, fmtNumber } from './peoplePresentation';

export default function PeopleProductionEvidence({ filters, workspace }) {
  const today = civilToday();
  const last = addCivilDays(filters.from < today ? filters.from : today, -1);
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(addCivilDays(last, -29));
  const [to, setTo] = useState(last);
  const [scope, setScope] = useState('cell');
  const valid = validPeopleDateRange(from, to) && to < today && to < filters.from;
  const source = usePeopleDashboardSources({ from, to, enabled: open && valid && !filters.invalid && !filters.sectorMismatch, includePcp: false }).production;
  const resources = usePeopleCapacityResources({ from, to, user: workspace?.user, enabled: open && valid && scope === 'resource' });
  const rows = useMemo(() => {
    if (!valid || source?.state !== 'ready' || source.complete !== true) return [];
    const groups = new Map();
    for (const row of (scope === 'resource' ? source.resourceRows || [] : source.rows || [])) {
      if (filters.cells.length && !filters.cells.some(value => value === row.cell_id || value === row.cell)) continue;
      if (filters.shifts.length && !filters.shifts.includes(row.shift)) continue;
      const unit = normalizeProductionUnit(row.metric_unit, null);
      const key = JSON.stringify([row.cell_id, row.shift, row.machine_id, unit]);
      const group = groups.get(key) || { id: key, cell: row.cell, shift: row.shift, machine_id: row.machine_id, unit, days: new Set(), measurements: 0, quantity: null, pending: 0 };
      if (row.observed && typeof row.realized_quantity === 'number') { group.quantity = (group.quantity ?? 0) + row.realized_quantity; group.days.add(row.date); group.measurements += row.count; }
      else group.pending++;
      groups.set(key, group);
    }
    return [...groups.values()];
  }, [source, scope, valid, filters.cells, filters.shifts]);
  return <details className="people-secondary-section people-production-evidence" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Produção observada · período histórico separado</summary>
    {open && <section aria-label="Produção observada para referência" className="p-4 space-y-3">
      <p className="text-xs text-muted-foreground">Amostra histórica encerrada. A janela de capacidade permanece {civilDate(filters.from)} a {civilDate(filters.to)}. Produção observada não é uma taxa por pessoa-hora e não altera o modelo validado.</p>
      <div className="people-production-evidence-controls"><label>Observado de<input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label><label>Observado até<input type="date" value={to} max={last} onChange={event => setTo(event.target.value)} /></label><label>Recorte<select value={scope} onChange={event => setScope(event.target.value)}><option value="cell">Células</option><option value="resource">Máquinas identificadas</option></select></label></div>
      {!valid ? <p role="alert">Use um período histórico encerrado antes da janela de capacidade, com início anterior ao fim.</p> : source?.state === 'loading' ? <p role="status">Consultando a produção observada…</p> : source?.state !== 'ready' ? <p role="alert">A produção histórica não foi confirmada. Sem referência não significa produção igual a zero.</p> : <>
        <PeopleTable rows={rows} columns={[
          {key:'cell',label:'Célula'}, {key:'shift',label:'Turno'},
          ...(scope === 'resource' ? [{key:'machine_id',label:'Máquina',render:row=>resources.rows.find(resource=>resource.id===row.machine_id)?.name || 'Cadastro da máquina a confirmar'}] : []),
          {key:'unit',label:'Unidade',render:row=>row.unit ? getUnitLabel(row.unit) : 'Pendente'},
          {key:'quantity',label:'Produção observada',numeric:true,render:row=>fmtNumber(row.quantity)},
          {key:'days',label:'Dias observados',numeric:true,render:row=>row.days.size}, {key:'measurements',label:'Apontamentos',numeric:true},
          {key:'pending',label:'Recortes sem medição confirmada',numeric:true},
        ]} empty="Sem observações confirmadas neste recorte. Isso não comprova produção igual a zero." />
        <p className="text-xs text-muted-foreground">Célula e máquina são visões alternativas do mesmo volume. Unidades, recursos e etapas seriais permanecem separados.</p>
      </>}
    </section>}
  </details>;
}
