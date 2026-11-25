import { vacationStage, isDefinitiveVacation } from '@/lib/peopleVacationStatus';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { BarChart3, Settings2, CalendarDays, UsersRound } from 'lucide-react';
import PeopleCapacityFilters from './PeopleCapacityFilters';
import './peopleCapacityReferences.css';
import { buildPeopleControlImpact } from '@/lib/peopleControlImpact';
import PeopleControlImpact from './PeopleControlImpact';
import { PeoplePageShell, PeoplePanel, PeopleTable, PeopleStatus } from './PeopleShared';
import { civilDate } from './peoplePresentation';
import { LazyPeopleCharts, LazyPeopleSupervisorEditor } from './peopleLazy';
import { peopleOriginUrl } from '@/lib/peopleDashboardNavigation';
import PeopleDayOutlook, { PeopleEmployeeProfile } from './PeopleDayOutlook';

export default function PeopleControlOverview({ workspace, filters, mode, onMode, onEdit, onNew, configurable = false, references = null, deadlines = null, children }) {
  const data = workspace.data || {};
  const [search, setSearch] = useState('');
  const [showCharts, setShowCharts] = useState(false);
  const [supervisorEditor, setSupervisorEditor] = useState(null);
  const [profile, setProfile] = useState(null);
  const impact = useMemo(() => buildPeopleControlImpact(data, filters), [data, filters.from, filters.to, filters.cells, filters.shifts, filters.employee, filters.operator]);
  const teamIds = useMemo(() => new Set(impact.team.map(row => row.id)), [impact.team]);
  const names = new Map((data.employees || []).map(row => [row.id, row.name]));
  const analysisQuery = (() => { const next = new URLSearchParams(filters.query); for (const key of ['view', 'tab', 'detail']) next.delete(key); return next.toString(); })();
  const rows = impact.team.filter(row => `${row.name} ${row.corporate_id || ''}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')));
  return <PeoplePageShell title="Pessoas e capacidade" icon={UsersRound} className="people-capacity-reference people-control-reference" description="Controle da equipe, férias e impacto na cobertura da produção." filters={<PeopleCapacityFilters filters={filters} cells={data.cells || []} />}
      workspace={workspace} actions={<Button asChild variant="outline"><Link to={`/pessoas-analise?${analysisQuery}`}><BarChart3 className="size-4" />Análise detalhada</Link></Button>}>

    <div role="tablist" aria-label="Visão de pessoas" className="people-tabs">{[['summary', 'Resumo da equipe'], ['team', 'Colaboradores'], ...(configurable ? [['references', 'Configurações']] : [])].map(([id, label]) => <button type="button" key={id} role="tab" aria-selected={mode === id} onClick={() => onMode(id)}>{id === 'references' && <Settings2 aria-hidden="true" className="mr-1 inline size-3.5" />}{label}</button>)}</div>
    {mode === 'references' ? references : <>
    {mode === 'summary' && <PeopleDayOutlook data={data} deadlines={deadlines} filters={filters} teamIds={teamIds} onPerson={setProfile} />}
    <PeopleControlImpact data={data} filters={filters} compact result={impact} />
    {mode === 'team' ? <PeoplePanel title="Colaboradores" description="O cadastro de Operadores mantém os vínculos usados pelas páginas de controle." actions={<div className="flex gap-2"><Button asChild variant="outline"><Link to="/operadores">Abrir Operadores</Link></Button>{data.permissions?.manage_hr_records && data.permissions?.manage_supervisors !== false && <Button onClick={onNew}>Novo colaborador</Button>}</div>}>
      <div className="p-3"><label htmlFor="people-control-search" className="sr-only">Pesquisar cadastros</label><input id="people-control-search" className="people-field" placeholder="Nome ou matrícula" value={search} onChange={event => setSearch(event.target.value)} /></div>
      <PeopleTable rows={rows} columns={[
        { key: 'name', label: 'Colaborador', render: row => <button type="button" className="people-profile-link" onClick={() => setProfile(row.id)}>{row.name}</button> }, { key: 'corporate_id', label: 'Matrícula' }, { key: 'cell_name', label: 'Célula ou área' }, { key: 'shift', label: 'Turno' },
        { key: 'supervisor', label: 'Gestor', render: row => data.employees?.find(person => person.id === row.id)?.supervisor_name || 'Sem gestor atribuído' },
        ...(data.permissions?.manage_supervisors ? [{ key: 'supervisor_actions', label: 'Vínculo', render: row => <Button size="sm" variant="outline" aria-label={`Vincular gestor de ${row.name}`} onClick={() => setSupervisorEditor(data.employees.find(person => person.id === row.id))}>Vincular gestor</Button> }] : []),
        ...(data.permissions?.manage_hr_records ? [{ key: 'actions', label: 'Ações', render: row => <Button size="sm" variant="ghost" aria-label={`Editar ${row.name}`} onClick={() => onEdit(data.employees.find(person => person.id === row.id))}>Editar cadastro</Button> }] : []),
      ]} />
    </PeoplePanel> : <div className="people-summary-columns"><PeopleControlImpact data={data} filters={filters} metrics={false} result={impact} reference /><PeoplePanel title="Férias no período" description="Colaboradores com saída de férias no período selecionado." actions={<Button asChild variant="outline"><Link to={`/ferias?${new URLSearchParams(filters.query)}`}><CalendarDays className="size-4" />Abrir controle de férias</Link></Button>}>
      <PeopleTable pageSize={8} rows={[...impact.vacations].sort((a, b) => a.start_date.localeCompare(b.start_date))} columns={[
        { key: 'name', label: 'Colaborador', render: row => <button type="button" className="people-profile-link" onClick={() => setProfile(row.employee_id)}>{names.get(row.employee_id) || 'Colaborador'}</button> }, { key: 'start_date', label: 'Saída', render: row => civilDate(row.start_date) },
        { key: 'end_date', label: 'Último dia', render: row => civilDate(row.end_date) }, { key: 'status', label: 'Situação', render: row => <PeopleStatus status={isDefinitiveVacation(row) ? row.status : 'draft'}>{vacationStage(row)}</PeopleStatus> },
      ]} empty="Sem férias registradas neste período." />
    </PeoplePanel></div>}
    {mode !== 'team' && <details className="people-secondary-section" onToggle={event => setShowCharts(event.currentTarget.open)}><summary>Gráfico de férias por período</summary>{showCharts && <LazyPeopleCharts data={data} filters={filters} dashboard buildOriginUrl={(path, overrides) => peopleOriginUrl(path, { query: new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(filters.query)), from: filters.from, to: filters.to }).toString(), sectorId: data.sector_id, overrides })} />}</details>}
    {mode !== 'team' && <details className="people-secondary-section"><summary>Equipe e capacidade por célula</summary><PeopleTable rows={data.cells || []} columns={[
      { key: 'name', label: 'Célula' },
      { key: 'team', label: 'Equipe cadastrada', numeric: true, render: cell => impact.team.filter(person => person.cell_name === cell.name).length },
      { key: 'active', label: 'Colaboradores ativos', numeric: true, render: cell => impact.team.filter(person => person.cell_name === cell.name && person.active !== false).length },
    ]} /></details>}
    </>}
    {children}
    {profile && <PeopleEmployeeProfile data={data} deadlineData={deadlines?.data} employeeId={profile} team={impact.team} onClose={() => setProfile(null)} onEdit={onEdit ? person => { setProfile(null); onEdit(person); } : null} />}
    {supervisorEditor && data.permissions?.manage_supervisors && <LazyPeopleSupervisorEditor key={supervisorEditor.id} record={supervisorEditor} workspace={workspace} onClose={() => setSupervisorEditor(null)} />}
  </PeoplePageShell>;
}
