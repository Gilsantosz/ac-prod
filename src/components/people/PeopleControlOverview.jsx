import { vacationStage, isDefinitiveVacation } from '@/lib/peopleVacationStatus';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { buildPeopleControlImpact } from '@/lib/peopleControlImpact';
import PeopleControlImpact from './PeopleControlImpact';
import { PeoplePageShell, PeopleFilters, PeoplePanel, PeopleTable, PeopleStatus } from './PeopleShared';
import { civilDate } from './peoplePresentation';
import { LazyPeopleCharts, LazyPeopleSupervisorEditor } from './peopleLazy';
import { peopleOriginUrl } from '@/lib/peopleDashboardNavigation';

export default function PeopleControlOverview({ workspace, filters, mode, onMode, onEdit, onNew, onReferences, children }) {
  const data = workspace.data || {};
  const [search, setSearch] = useState('');
  const [showCharts, setShowCharts] = useState(false);
  const [supervisorEditor, setSupervisorEditor] = useState(null);
  const impact = useMemo(() => buildPeopleControlImpact(data, filters), [data, filters.from, filters.to, filters.cells, filters.shifts, filters.employee, filters.operator]);
  const names = new Map((data.employees || []).map(row => [row.id, row.name]));
  const rows = impact.team.filter(row => `${row.name} ${row.corporate_id || ''}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')));
  return <PeoplePageShell title="Pessoas e capacidade" description="Controle da equipe, férias e impacto na cobertura da produção." filters={<PeopleFilters planning filters={filters} cells={data.cells || []} search={mode === 'team' ? search : undefined} onSearch={mode === 'team' ? setSearch : undefined} />}
      workspace={workspace} actions={<><Button variant="outline" onClick={() => onMode('analysis')}>Análise detalhada</Button>{onReferences && <Button variant="ghost" onClick={onReferences}>Referências e configurações</Button>}</>}>

    <div role="tablist" aria-label="Visão de pessoas" className="people-tabs">{[['summary', 'Resumo da equipe'], ['team', 'Colaboradores']].map(([id, label]) => <button type="button" key={id} role="tab" aria-selected={mode === id} onClick={() => onMode(id)}>{label}</button>)}</div>
    <PeopleControlImpact data={data} filters={filters} compact />
    {mode === 'team' ? <PeoplePanel title="Colaboradores" description="O cadastro de Operadores mantém os vínculos usados pelas páginas de controle." actions={<div className="flex gap-2"><Button asChild variant="outline"><Link to="/operadores">Abrir Operadores</Link></Button>{data.permissions?.manage_hr_records && data.permissions?.manage_supervisors !== false && <Button onClick={onNew}>Novo colaborador</Button>}</div>}>
      <PeopleTable rows={rows} columns={[
        { key: 'name', label: 'Colaborador' }, { key: 'corporate_id', label: 'Matrícula' }, { key: 'cell_name', label: 'Célula ou área' }, { key: 'shift', label: 'Turno' },
        { key: 'supervisor', label: 'Supervisor', render: row => data.employees?.find(person => person.id === row.id)?.supervisor_name || 'Sem supervisor atribuído' },
        ...(data.permissions?.manage_supervisors ? [{ key: 'supervisor_actions', label: 'Vínculo', render: row => <Button size="sm" variant="outline" aria-label={`Vincular supervisor de ${row.name}`} onClick={() => setSupervisorEditor(data.employees.find(person => person.id === row.id))}>Vincular supervisor</Button> }] : []),
        ...(data.permissions?.manage_hr_records ? [{ key: 'actions', label: 'Ações', render: row => <Button size="sm" variant="ghost" aria-label={`Editar ${row.name}`} onClick={() => onEdit(data.employees.find(person => person.id === row.id))}>Editar cadastro</Button> }] : []),
      ]} />
    </PeoplePanel> : <div className="people-summary-columns"><PeopleControlImpact data={data} filters={filters} metrics={false} result={impact} /><PeoplePanel title="Férias no período" description="Consulte períodos planejados e confirmados para organizar a equipe." actions={<Button asChild variant="outline"><Link to={`/ferias?${new URLSearchParams(filters.query)}`}>Abrir controle de férias</Link></Button>}>
      <PeopleTable pageSize={8} rows={[...impact.vacations].sort((a, b) => a.start_date.localeCompare(b.start_date))} columns={[
        { key: 'name', label: 'Colaborador', render: row => names.get(row.employee_id) || 'Colaborador' }, { key: 'start_date', label: 'Saída', render: row => civilDate(row.start_date) },
        { key: 'end_date', label: 'Último dia', render: row => civilDate(row.end_date) }, { key: 'status', label: 'Situação', render: row => <PeopleStatus status={isDefinitiveVacation(row) ? row.status : 'draft'}>{vacationStage(row)}</PeopleStatus> },
      ]} empty="Sem férias registradas neste período." />
    </PeoplePanel></div>}
    {mode !== 'team' && <details className="rounded-xl border p-3" onToggle={event => setShowCharts(event.currentTarget.open)}><summary className="cursor-pointer text-sm font-semibold">Gráficos de férias e equipe</summary>{showCharts && <LazyPeopleCharts data={data} filters={filters} dashboard buildOriginUrl={(path, overrides) => peopleOriginUrl(path, { query: new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(filters.query)), from: filters.from, to: filters.to }).toString(), sectorId: data.sector_id, overrides })} />}</details>}
    {mode !== 'team' && <details className="people-secondary-section"><summary>Equipe e capacidade por célula</summary><PeopleTable rows={data.cells || []} columns={[
      { key: 'name', label: 'Célula' },
      { key: 'team', label: 'Equipe cadastrada', numeric: true, render: cell => impact.team.filter(person => person.cell_name === cell.name).length },
      { key: 'active', label: 'Colaboradores ativos', numeric: true, render: cell => impact.team.filter(person => person.cell_name === cell.name && person.active !== false).length },
    ]} /></details>}
    {children}
    {supervisorEditor && data.permissions?.manage_supervisors && <LazyPeopleSupervisorEditor key={supervisorEditor.id} record={supervisorEditor} workspace={workspace} onClose={() => setSupervisorEditor(null)} />}
  </PeoplePageShell>;
}

