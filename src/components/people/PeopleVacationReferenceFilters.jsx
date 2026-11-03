import { DismissibleDetails } from '@/components/ui/dismissible-details';
import { CalendarDays, ArrowRight, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { civilDate } from './peoplePresentation';

export default function PeopleVacationReferenceFilters({ filters, search, onSearch, year = false, fixedRange = false, fixedRangeLabel = 'Histórico completo', children }) {
  const cells = getWorkspaceContext()?.cells || [];
  return <div className="people-reference-filter-row">
    {fixedRange ? <span className="people-reference-period flex items-center gap-2 px-3 text-[11px] font-semibold"><CalendarDays aria-hidden="true" />{fixedRangeLabel}</span> : year ? <label className="people-reference-year"><span>Ano</span><select aria-label="Ano do planejamento" value={filters.year} onChange={event => filters.setFilters({ year:event.target.value, from:`${event.target.value}-01-01`, to:`${event.target.value}-12-31` })}>{[...new Set([filters.year, ...Array.from({length:7},(_,i)=>new Date().getFullYear()-2+i)])].sort((a,b)=>a-b).map(value=><option key={value}>{value}</option>)}</select></label> : <DismissibleDetails className="people-reference-period"><summary><CalendarDays aria-hidden="true" /><span>{civilDate(filters.from)}</span><ArrowRight aria-hidden="true" /><span>{civilDate(filters.to)}</span></summary><div><label>De<Input aria-label="De" type="date" value={filters.from} onChange={event=>filters.setFilter('from',event.target.value)} /></label><label>Até<Input aria-label="Até" type="date" min={filters.from} value={filters.to} onChange={event=>filters.setFilter('to',event.target.value)} /></label></div></DismissibleDetails>}
    <select aria-label="Célula" className="people-field" value={filters.cells?.length>1?'__selection':cells.find(cell=>cell.id===filters.cell)?.name || filters.cell || ''} onChange={event=>filters.setFilter('cell',event.target.value)}><option value="">Todas as células</option>{filters.cells?.length>1&&<option value="__selection" disabled>{filters.cells.length} células selecionadas</option>}{cells.map(cell=><option key={cell.id||cell.name} value={cell.name}>{cell.name}</option>)}</select>
    <select aria-label="Turno" className="people-field" value={filters.shifts?.length>1?'__selection':filters.shift||''} onChange={event=>filters.setFilter('shift',event.target.value)}><option value="">Todos os turnos</option>{filters.shifts?.length>1&&<option value="__selection" disabled>{filters.shifts.length} turnos selecionados</option>}{['1º Turno','2º Turno','3º Turno'].map(shift=><option key={shift}>{shift}</option>)}</select>
    {onSearch&&<label className="people-reference-search"><Search aria-hidden="true" /><Input aria-label="Pesquisar cadastros" placeholder="Buscar colaborador..." value={search} onChange={event=>onSearch(event.target.value)} /></label>}
    {children}
    {!fixedRange&&filters.invalid&&<p role="alert">Escolha um intervalo válido de até 366 dias.</p>}
  </div>;
}
