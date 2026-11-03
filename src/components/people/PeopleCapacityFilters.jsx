import { DismissibleDetails } from '@/components/ui/dismissible-details';
import { CalendarDays } from 'lucide-react';
import { peoplePlanningWindow, peopleDashboardWindow } from '@/lib/peopleDashboardNavigation';
import { addCivilDays } from '@/lib/peopleCapacityDomain';
import { civilDate, civilToday, monthLast } from './peoplePresentation';

function CivilDateField({ id, label, value, min, onChange }) {
  return <div className="people-reference-date-field"><span aria-hidden="true">{civilDate(value)}</span><input id={id} aria-label={label} type="date" value={value} min={min}
    onClick={event=>event.currentTarget.showPicker?.()} onChange={event=>onChange(event.target.value)} /></div>;
}

/** The two civil dates remain independently editable and keep the existing URL
 * filters, including multi-cell/shift deep links. */
export default function PeopleCapacityFilters({ filters, cells = [], employees, capacity = false }) {
  const today = civilToday();
  return <div className={`people-capacity-reference-filters${capacity ? ' is-capacity' : ''}`}>
    <div className="people-capacity-period"><label htmlFor="people-filter-from">Período</label><div>
      <DismissibleDetails className="people-reference-period-shortcuts"><summary aria-label="Escolher período"><CalendarDays aria-hidden="true" /></summary><div onClick={event => { if (event.target.closest('button')) event.currentTarget.closest('details').open = false; }}>
        <button type="button" aria-pressed={filters.from === today && filters.to === today} onClick={()=>filters.setFilters({...peopleDashboardWindow(today,'today'),window:'today',detail:'',source_revision:''})}>Hoje</button>
        <button type="button" onClick={()=>filters.setFilters({from:civilToday(),to:addCivilDays(civilToday(),6),year:'',window:'week'})}>Semana</button>
        <button type="button" onClick={()=>filters.setFilters({from:`${civilToday().slice(0,7)}-01`,to:monthLast(civilToday()),year:'',window:'month'})}>Mês atual</button>
        <button type="button" onClick={()=>filters.setFilters({...peoplePlanningWindow(civilToday()),year:'',window:''})}>Próximos 12 meses</button>
      </div></DismissibleDetails><CivilDateField id="people-filter-from" label="De" value={filters.from} onChange={value=>filters.setFilter('from',value)} />
      <span aria-hidden="true">–</span><CivilDateField id="people-filter-to" label="Até" min={filters.from} value={filters.to} onChange={value=>filters.setFilter('to',value)} />
    </div></div>
    <div><label htmlFor="people-filter-cell">Célula</label><select id="people-filter-cell" value={filters.cells?.length > 1 ? '__selection' : cells.find(row => row.id === filters.cell)?.name || filters.cell}
      onChange={event => filters.setFilter('cell', event.target.value)}><option value="">Todas as células</option>
      {filters.cells?.length > 1 && <option value="__selection" disabled>{filters.cells.length} células selecionadas</option>}
      {cells.map(row => <option key={row.id || row.name} value={row.name}>{row.name}</option>)}
    </select></div>
    <div><label htmlFor="people-filter-shift">Turno</label><select id="people-filter-shift" value={filters.shifts?.length > 1 ? '__selection' : filters.shift}
      onChange={event => filters.setFilter('shift', event.target.value)}><option value="">Todos os turnos</option>
      {filters.shifts?.length > 1 && <option value="__selection" disabled>{filters.shifts.length} turnos selecionados</option>}
      {['1º Turno','2º Turno','3º Turno'].map(value => <option key={value}>{value}</option>)}
    </select></div>
    {employees && <div><label htmlFor="people-reference-employee">Colaborador</label><select id="people-reference-employee" value={filters.employee || ''} onChange={event => filters.setFilter('employee', event.target.value)}><option value="">Todos os colaboradores</option>{employees.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></div>}
    {filters.invalid && <p role="alert">Escolha um período válido de até 366 dias.</p>}
  </div>;
}
