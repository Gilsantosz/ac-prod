import { isDefinitiveVacation, vacationStage, vacationTiming, vacationMatchesTab } from '@/lib/peopleVacationStatus';
import { peoplePlanningWindow } from '@/lib/peopleDashboardNavigation';
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import PeopleVacationReferenceFilters from "@/components/people/PeopleVacationReferenceFilters";
import PeopleVacationStatus from '@/components/people/PeopleVacationStatus';
import { vacationCoverage } from "@/lib/peopleVacationReferenceData";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import "@/components/people/peopleVacationReferences.css";
import { LazyPeopleControlVacationEditor as PeopleControlVacationEditor, LazyPeopleVacationAutoPlanner as PeopleVacationAutoPlanner } from '@/components/people/peopleLazy';
import { Umbrella, Plus, Pencil, Trash2, CalendarCheck, Share2, Users, CalendarDays, CheckCircle2, AlertTriangle, MoreHorizontal, BarChart3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { usePeopleLsmSource, excludeLsmIntention } from "@/hooks/usePeopleLsmSource";
import PeopleDeleteDialog from "@/components/people/PeopleDeleteDialog";
import { LazyPeopleRecordEditor as PeopleRecordEditor, LazyPeopleTransitionDialog as PeopleTransitionDialog, LazyPeopleVacationWorkflowEditor as PeopleVacationWorkflowEditor, LazyPeopleVacationShare as PeopleVacationShare } from "@/components/people/peopleLazy";
import { registeredPeopleTeam } from '@/lib/peopleRegisteredTeam';
import { isImportedVacationSchedule } from '@/lib/vacationSchedule';
import {
  PeopleScope,
  PeoplePageShell,
  PeoplePanel,
  PeopleTable,
  PeopleStatus,
  PeopleStatCard,
  Notice,
  usePeopleFilters,
} from "@/components/people/PeopleShared";
import LegacyAbsenceNotice from "@/components/people/capacity/LegacyAbsenceNotice";
import {
  civilDate,
  fmtNumber,
  personForEmployment,
  employmentMatches,
  vacationDays,
  civilToday,
} from "@/components/people/peoplePresentation";

export default function VacationPlanning() {
  return <PeopleScope component={Planning} />;
}
function Planning() {
  const filters = usePeopleFilters({ planning: true });
  const requestedTab = new URLSearchParams(filters.query).get('tab');
  const history = requestedTab === 'history';
  const fixedRange = history || requestedTab === 'ongoing';
  const queryRange = fixedRange ? peoplePlanningWindow(civilToday()) : { from: filters.from, to: filters.to };
  const [editor, setEditor] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [selectedRows, setSelectedRows] = useState([]);
  const [controlEditor, setControlEditor] = useState(null);
  const [vacationEditor, setVacationEditor] = useState(null);
  const [savedMessage, setSavedMessage] = useState('');
  const [sharing, setSharing] = useState(null);
  const [sourceExpanded, setSourceExpanded] = useState(false);
  const workspace = usePeopleWorkspace({
    from: queryRange.from,
    to: queryRange.to,
    cell: filters.cells,
    shift: filters.shifts,
    capacity: false, goals: false, detail: !!editor || !!vacationEditor || new URLSearchParams(filters.query).get('tab') === 'periods',
    enabled: (fixedRange || !filters.invalid) && !filters.sectorMismatch,
  });
  const data = workspace.data || {};
  const [search, setSearch] = useState("");
  const defaultTab = data.vacations?.some(row => ['draft', 'requested', 'in_review', 'under_review'].includes(row.status) && !row.control_confirmed) ? 'planning' : data.vacations?.some(row => isDefinitiveVacation(row) && ['approved', 'in_progress'].includes(row.status)) ? 'approved' : data.vacations?.some(row => (row.control_confirmed || isImportedVacationSchedule(row)) && row.end_date >= civilToday()) ? 'reserved' : 'planning';
  const tab = ["planning", "requests", "reserved", "approved", "ongoing", "history", "periods", "generator"].includes(requestedTab) ? requestedTab : defaultTab;
  const setTab = (value) => filters.setFilter("tab", value);
  const [transition, setTransition] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const manage = data.permissions?.manage_hr_records === true || data.permissions?.manage_vacations === true;
  const controlManage = manage || data.permissions?.manage_schedules === true;
  const lsm = usePeopleLsmSource(sourceExpanded && manage && !filters.invalid && !filters.sectorMismatch);
  const undated = (lsm.data?.data?.plans || []).filter(p => !p.start_date && !lsm.data?.excluded_intentions?.includes(p.key) && !data.vacations?.some(v => v.source === `LSM intention/${p.key}`));
  const canApprove = manage && data.permissions?.approve_vacations === true;
  const official = canApprove && (data.permissions?.manage_vacations || data.config?.official_approvals_enabled === true);
  // Atalho "Planejar férias" (?novo=ferias): abre o planejamento direto, com o colaborador do filtro.
  const requestedNew = new URLSearchParams(filters.query).get('novo') === 'ferias';
  const loaded = !!workspace.data;
  // Pessoa vinda da Capacidade que não está entre os colaboradores que este usuário acompanha aqui.
  const operatorOutsideTeam = loaded && !!filters.operator && !filters.employee && !(data.employees || []).some(row => row.operator_id === filters.operator);
  useEffect(() => {
    if (!requestedNew || !loaded) return;
    // A página Capacidade conhece o operador: o cadastro do RH ligado a ele vem pré-selecionado.
    const presetEmployee = filters.employee || (filters.operator && data.employees?.find(row => row.operator_id === filters.operator)?.id);
    if (controlManage && !operatorOutsideTeam) { setSavedMessage(''); setControlEditor(presetEmployee ? { preset: { employee_id: presetEmployee } } : {}); }
    filters.setFilters({ novo: '' });
  }, [requestedNew, loaded, controlManage]);
  const beginVacation = (value = {}) => { setSavedMessage(''); setVacationEditor(value); };
  const savedSchedule = row => {
    if (Array.isArray(row)) {
      const from = row.map(item => item.start_date).sort()[0];
      const to = row.map(item => item.end_date).sort().at(-1);
      const allApproved = row.every(isDefinitiveVacation);
      const fitsRange = (Date.parse(to) - Date.parse(from)) / 86400000 < 366;
      filters.setFilters(fitsRange ? { tab: allApproved ? 'approved' : 'planning', year: '', from, to } : { tab: 'history' });
      setSavedMessage(`${row.length} ${allApproved ? 'férias aprovadas' : 'planejamentos salvos'}.`);
      return;
    }
    const history = row.end_date < civilToday() || ['completed', 'cancelled', 'rejected'].includes(row.status);
    filters.setFilters({ tab: history ? 'history' : isDefinitiveVacation(row) ? 'approved' : row.control_confirmed || isImportedVacationSchedule(row) ? 'reserved' : 'planning', ...(row.start_date < filters.from || row.end_date > filters.to ? { year: '', from: row.start_date, to: row.end_date } : {}) });
    setSavedMessage(isDefinitiveVacation(row) ? 'Férias aprovadas.' : 'Planejamento salvo. Aprove quando a prévia estiver adequada.');
  };
  const found = row => {
    const employee = personForEmployment(data, row.employment_id, row.employee_id);
    return `${employee.name} ${employee.person?.corporate_id || ''}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')) &&
      employmentMatches(data, row.employment_id, { ...filters, ...queryRange }, { employee_id: row.employee_id });
  };
  const scopedVacations = (data.vacations || []).filter(row => found(row) &&
    (fixedRange || row.start_date <= filters.to && row.end_date >= filters.from));
  const rows = scopedVacations.filter(row => vacationMatchesTab(row, tab, civilToday()))
    .sort((a, b) => (history ? b.start_date.localeCompare(a.start_date) : a.start_date.localeCompare(b.start_date)) || a.id.localeCompare(b.id));
  const team = registeredPeopleTeam(data, { ...filters, ...queryRange }).filter(person =>
    (!filters.employee || filters.employee === person.id) &&
    (!filters.operator || data.employees?.some(employee => employee.id === person.id && employee.operator_id === filters.operator)) &&
    `${person.name} ${person.corporate_id || ''}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')));
  const directory = new Map(team.map(person => [person.id, person]));
  const count = predicate => workspace.data ? scopedVacations.filter(predicate).length : null;
  const periods = (data.vacation_periods || []).filter(found);
  const coverageById = useMemo(() => new Map(scopedVacations.filter(row=>!['cancelled','rejected'].includes(row.status)).map(row=>[row.id,vacationCoverage(data,row,filters)])), [workspace.data,filters.from,filters.to,filters.query,search]);
  const coverage = workspace.data ? {clear:[...coverageById.values()].filter(item=>item.status==='clear').length,conflict:[...coverageById.values()].filter(item=>item.status==='conflict').length,pending:[...coverageById.values()].filter(item=>item.status==='pending').length} : null;
  const transitionOptions = (row) => {
    const options = [];
    if (row.status === "draft")
      options.push(["requested", "Enviar para análise"]);
    if (row.status === "requested")
      options.push(["under_review", "Iniciar análise"]);
    if (
      ["draft", "requested", "in_review", "under_review"].includes(row.status)
    )
      options.push(["cancelled", "Cancelar"]);
    if (official && ["in_review", "under_review"].includes(row.status))
      options.push(["rejected", "Rejeitar"]);
    return options;
  };
  return (
    <PeoplePageShell
      title={<><span className="people-reference-eyebrow" aria-hidden="true">{tab==='generator'?'PLANEJAMENTO':'GESTÃO DE PESSOAS'}</span>Férias e planejamento</>}
      description="Planeje os períodos de férias da equipe, identifique conflitos e encaminhe para o responsável."
      icon={tab==='generator'?CalendarDays:Umbrella}
      className={`people-vacation-reference ${tab === 'generator' ? 'people-vacation-generator-page' : ''}`}
      filters={<PeopleVacationReferenceFilters filters={filters} search={tab==='generator'?undefined:search} onSearch={tab==='generator'?undefined:setSearch} year={tab==='generator'} fixedRange={fixedRange} fixedRangeLabel={history?'Histórico completo':'Férias em andamento'} />}
      workspace={workspace}
      actions={
        controlManage && (<>
          {manage && <Button className="people-button" variant="outline" onClick={() => beginVacation({ group: true })}><Users className="size-4" />Planejar férias em grupo</Button>}
          <Button
            className="people-button"
            onClick={() => { setSavedMessage(''); setControlEditor({ defaultConfirmed: false }); }}
          >
            <CalendarCheck className="size-4" />
            Planejar férias
          </Button></>
        )
      }
    >
      <LegacyAbsenceNotice />

      {tab !== 'generator' && <div className="people-kpis people-vacation-kpis">
        <PeopleStatCard label="Colaboradores" icon={CalendarDays} value={workspace.data ? team.length : null} hint="Na equipe e busca selecionadas" />
        <PeopleStatCard label="Planejamentos" icon={CalendarDays} value={count(row => vacationMatchesTab(row, 'planning', civilToday()))} hint="No período consultado" />
        <PeopleStatCard label="Sem conflitos" icon={CheckCircle2} value={coverage?.pending ? null : coverage?.clear ?? null} hint={coverage?.pending ? `${coverage.pending} períodos com cobertura a conferir` : "No período consultado"} />
        <PeopleStatCard label="Com conflitos" icon={AlertTriangle} value={coverage?.pending ? null : coverage?.conflict ?? null} hint={coverage?.pending ? `${coverage.pending} períodos com cobertura a conferir` : "De cobertura validada"} />
        <PeopleStatCard label="Aguardando aprovação" icon={Users} value={count(row => ['requested', 'in_review', 'under_review'].includes(row.status) && !isDefinitiveVacation(row))} hint="Decisão do responsável pendente" />
      </div>
      }
      {coverage?.pending>0&&tab!=='generator'&&<p className="people-vacation-coverage-pending">Cobertura a conferir em {coverage.pending} períodos. Confirme as jornadas e os mínimos cadastrados antes de classificar conflitos.</p>}
      {savedMessage && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{savedMessage}</p>}
      {operatorOutsideTeam && (
        <Notice warning title="Essa pessoa não está na equipe que você acompanha aqui">
          <p>A Capacidade mostra todo o setor, mas o Planejamento de férias mostra só os colaboradores da sua equipe. Peça o planejamento ao gestor da equipe dessa pessoa ou a um administrador.</p>
          <Button variant="link" className="h-auto p-0" onClick={() => filters.setFilters({ operator: '' })}>Ver as férias de toda a equipe</Button>
        </Notice>
      )}
      {tab === 'generator' ? <nav className="people-generator-tabs" aria-label="Planejamento de férias"><button onClick={()=>setTab('planning')}>Visão geral</button><Link to={`/calendario-pessoas?${filters.query}`}>Calendário</Link><button aria-current="page">Gerador automático de férias</button><button onClick={()=>setTab('history')}>Histórico</button></nav> : <div role="tablist" aria-label="Férias" className="people-tabs">
        {[
          ["planning", "Planejamentos"],
          ["reserved", "Reservas da equipe"],
          ["approved", "Férias definitivas"],
          ["ongoing", "Em andamento"],
          ["history", "Histórico"],
        ].map(([value, label]) => (
          <button
            type="button"
            role="tab"
            aria-selected={tab === value}
            key={value}
            onClick={() => setTab(value)}
          >
            {label}
          </button>
        ))}
      </div>}
      {selectedRows.length>0&&tab!=='generator'&&<div className="people-vacation-selection" role="status"><span>{selectedRows.length} planejamentos selecionados</span>{selectedRows.length===1&&<Button variant="outline" onClick={()=>setViewing(rows.find(row=>row.id===selectedRows[0])||null)}>Visualizar selecionado</Button>}<Button variant="ghost" onClick={()=>setSelectedRows([])}>Limpar seleção</Button></div>}



      {tab === 'planning' && manage && undated.map(plan => {
        const person = data.employees?.find(e => e.corporate_id === plan.corporate_id);
        const employment = data.employments?.find(e => e.employee_id === person?.id);
        const period = data.vacation_periods?.find(p => p.employment_id === employment?.id && p.acquisition_start === plan.acquisition_start);
        if (!person || !employment) return null;
        return <Notice key={plan.key} warning title={`Planejamento sem data · ${person.name}`} text={`${plan.days ?? 'Não informado'} dias na origem. Informe a data para incluir este planejamento no calendário e nos gráficos.`}>
          <Button className="mt-2" onClick={() => beginVacation({preset:{employment_id:employment.id,period_id:period?.id || '',source:`LSM intention/${plan.key}`}})}>Definir datas de férias</Button>
          <Button className="mt-2 ml-2" variant="outline" onClick={() => setDeleting({...plan,source_intention:true})}>Excluir planejamento sem data</Button>
        </Notice>;
      })}
      {tab === "generator" ? <PeopleVacationAutoPlanner standalone canSaveAll={controlManage} key={`${filters.from}/${filters.to}`} filters={filters} onUse={suggestion => manage && suggestion.employment_id ? beginVacation({ preset: { employment_id: suggestion.employment_id, period_id: suggestion.period_id || '', start_date: suggestion.start_date, end_date: suggestion.end_date, source: 'people_auto_planner' } }) : setControlEditor({ preset: suggestion })} /> : tab === "periods" ? (
        <PeoplePanel
          title="Períodos aquisitivos"
          description="Saldo desconhecido permanece desconhecido; direito zero permanece zero."
          actions={
            manage && (
              <Button
                className="people-button-outline"
                variant="outline"
                onClick={() => setEditor({ entity: "vacation_period" })}
              >
                <Plus className="size-4" />
                Novo período
              </Button>
            )
          }
        >
          <PeopleTable
            rows={periods}
            columns={[
              {key:'person',label:'Colaborador',render:row=>personForEmployment(data,row.employment_id,row.employee_id).name},
              {
                key: "acquisition",
                label: "Aquisitivo",
                render: (row) =>
                  `${civilDate(row.acquisition_start)} a ${civilDate(row.acquisition_end)}`,
              },
              {
                key: "concession_end",
                label: "Vencimento concessivo",
                render: (row) => civilDate(row.concession_end),
              },
              {
                key: "entitlement_days",
                label: "Direito",
                numeric: true,
                render: (row) => fmtNumber(row.entitlement_days),
              },
              {
                key: "available_days",
                label: "Disponível",
                numeric: true,
                render: (row) => fmtNumber(row.available_days),
              },
              {
                key: "reserved_days",
                label: "Reservado",
                numeric: true,
                render: (row) => fmtNumber(row.reserved_days),
              },
              {
                key: "consumed_days",
                label: "Gozado",
                numeric: true,
                render: (row) => fmtNumber(row.consumed_days),
              },
              {
                key: "validation_status",
                label: "Validação",
                render: (row) => (
                  <PeopleStatus status={row.validation_status} />
                ),
              },
              ...(manage
                ? [
                    {
                      key: "actions",
                      label: "Ações",
                      render: (row) => (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setEditor({
                              entity: "vacation_period",
                              record: row,
                            })
                          }
                        >
                          Editar período
                        </Button>
                      ),
                    },
                  ]
                : []),
            ]}
            empty="Nenhum período cadastrado. Confira a fonte laboral e os direitos antes de preencher."
          />
        </PeoplePanel>
      ) : (
        <PeoplePanel
          className="people-vacation-register"
          title={
            {
              planning: "Planejamentos de férias",
              requests: "Solicitações em análise",
              approved: "Férias definitivas",
              reserved: "Reservas e importações a conferir",
              ongoing: "Férias em andamento",
              history: "Histórico de férias",
            }[tab]
          }
          description={history ? 'Todos os períodos salvos da equipe autorizada: planejamentos, reservas, férias em andamento e encerradas, em qualquer data.' : 'As datas apresentadas incluem o último dia de gozo. O retorno depende do próximo horário autorizado na escala.'}
        >
          <PeopleTable
            rows={rows}
            columns={[
              { key:'selection', label:<input type="checkbox" aria-label="Selecionar planejamentos" checked={rows.length>0&&rows.every(row=>selectedRows.includes(row.id))} onChange={event=>setSelectedRows(event.target.checked?rows.map(row=>row.id):[])} />, render:row=><input type="checkbox" aria-label={'Selecionar férias de '+personForEmployment(data,row.employment_id,row.employee_id).name} checked={selectedRows.includes(row.id)} onChange={event=>setSelectedRows(previous=>event.target.checked?[...previous,row.id]:previous.filter(id=>id!==row.id))} /> },
              {
                key: "person",
                label: "Colaborador(a)",
                render: (row) => { const person=personForEmployment(data,row.employment_id,row.employee_id); return <span className="people-vacation-table-person"><i aria-hidden="true">{person.name.split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join('')}</i><strong>{person.name}</strong></span>; },
              },
              {
                key: "corporate_id",
                label: "Matrícula",
                render: row => personForEmployment(data, row.employment_id, row.employee_id).person?.corporate_id || 'Não informada',
              },
              {
                key: "cell",
                label: "Célula",
                render: row => directory.get(personForEmployment(data, row.employment_id, row.employee_id).person?.id)?.cell_name || 'A definir',
              },
              {
                key: "start_date",
                label: "Início do período",
                render: (row) => civilDate(row.start_date),
              },
              {
                key: "end_date",
                label: "Último dia de gozo",
                render: (row) => civilDate(row.end_date),
              },
              {
                key: "days",
                label: "Dias corridos",
                numeric: true,
                render: (row) => <div>{fmtNumber(vacationDays(row))}{Number(row.abono_days)>0&&<span className="block text-xs text-muted-foreground">Venda: {fmtNumber(row.abono_days)} dias</span>}</div>,
              },
              {
                key: "status",
                label: "Situação",
                render: row => <div><PeopleVacationStatus row={row} />{!isDefinitiveVacation(row)&&coverageById.get(row.id)?.status==='conflict'&&<span className="mt-1 block text-xs text-amber-700 dark:text-amber-200">Conflito na equipe</span>}{isImportedVacationSchedule(row)&&<span className="mt-1 block text-xs text-muted-foreground">Importadas · conferir</span>}{(row.approval_kind || row.legal_validation?.approval_kind) === 'emergency' && <span className="mt-1 block text-xs font-medium text-orange-700 dark:text-orange-300">Aprovação emergencial</span>}</div>,
              },
              ...(controlManage
                ? [
                    {
                      key: "actions",
                      label: "Ações",
                      render: (row) => (
                        <div className="people-vacation-actions">
                          {canApprove && ['draft','requested','in_review','under_review'].includes(row.status) ? <Button variant="outline" className="people-vacation-primary-action" onClick={()=>{ setSavedMessage(''); setControlEditor({record:row,approve:true}); }}>{coverageById.get(row.id)?.status==='conflict'?'Revisar e aprovar':'Aprovar'}</Button> : <Button variant="outline" className="people-vacation-primary-action" onClick={()=>setViewing(row)}>Visualizar</Button>}
                          <DropdownMenu modal={false}><DropdownMenuTrigger asChild><button type="button" className="people-vacation-action-menu" aria-label={'Mais ações de '+personForEmployment(data,row.employment_id,row.employee_id).name}><MoreHorizontal aria-hidden="true" /></button></DropdownMenuTrigger><DropdownMenuContent align="end" side="top" collisionPadding={12} className="people-vacation-action-popover" aria-labelledby={undefined} aria-label={'Ações de '+personForEmployment(data,row.employment_id,row.employee_id).name}>
                          {manage && row.status === 'draft' && !row.control_confirmed && <DropdownMenuItem className="text-destructive" onSelect={() => setDeleting(row)}><Trash2 className="mr-1 size-3.5" />Excluir planejamento</DropdownMenuItem>}
                          {!['cancelled', 'rejected'].includes(row.status) && (manage || !['approved', 'in_progress', 'completed'].includes(row.status)) && (
                            <DropdownMenuItem
                              onSelect={() =>
                                setControlEditor({ record: row })
                              }
                            >
                              <Pencil className="mr-1 size-3.5" />
                              {['approved', 'in_progress', 'completed'].includes(row.status) && !isImportedVacationSchedule(row) ? 'Editar lançamento' : 'Editar agendamento'}
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuItem onSelect={() => {
                            const employee = personForEmployment(data, row.employment_id, row.employee_id);
                            setSharing({ id: row.id, revision: row.revision, name: employee.name, corporate_id: employee.person?.corporate_id, start: row.start_date, end: row.end_date, label: ['cancelled', 'rejected'].includes(row.status) ? 'Agendamento cancelado' : row.control_confirmed || ['approved', 'in_progress', 'completed'].includes(row.status) ? 'Agendamento de férias' : 'Planejamento de férias' });
                          }}><Share2 className="mr-1 size-3.5" />Compartilhar calendário</DropdownMenuItem>
                          {manage && transitionOptions(row).length > 0 && (
                            <DropdownMenuItem
                              onSelect={() => setTransition(row)}
                            >
                              Alterar situação
                            </DropdownMenuItem>
                          )}
                        <span className="people-vacation-record-meta">{vacationTiming(row,civilToday())} · Revisão {row.revision}</span></DropdownMenuContent></DropdownMenu></div>
                      ),
                    },
                  ]
                : []),
            ]}
            empty="Nenhum período de férias nesta situação e nos filtros selecionados."
          />
        </PeoplePanel>
      )}
      {tab === 'planning' && controlManage && <PeopleVacationAutoPlanner canSaveAll={controlManage} onOpenStandalone={()=>setTab('generator')} filters={filters} onUse={suggestion => manage && suggestion.employment_id ? beginVacation({ preset: { employment_id: suggestion.employment_id, period_id: suggestion.period_id || '', start_date: suggestion.start_date, end_date: suggestion.end_date, source: 'people_auto_planner' } }) : setControlEditor({ preset: suggestion })} />}
      {manage && <details className="rounded-xl border p-3"><summary className="people-vacation-disclosure-title"><BarChart3 aria-hidden="true" /><span><strong>Saldos e registros anteriores</strong><small>Consulte o saldo de férias de cada colaborador e os períodos já usufruídos.</small></span></summary><div className="mt-2 flex flex-wrap gap-2"><Button variant="ghost" onClick={() => beginVacation()}>Simulação detalhada</Button><Button variant="ghost" onClick={() => setTab('periods')}>Períodos aquisitivos</Button><Button variant="ghost" onClick={() => setTab('requests')}>Solicitações anteriores</Button>{data.permissions?.manage_hr_records && <Button variant="ghost" onClick={() => setSourceExpanded(value => !value)}>Planos importados sem data</Button>}</div></details>}
      {tab !== 'generator' && <details className="people-vacation-guidance"><summary>Orientações e atualização</summary><p>Planeje as datas e confira o impacto na equipe. Pendências de referência geram avisos; o superior pode aprovar em caráter emergencial quando necessário.</p><Button variant="outline" onClick={()=>filters.setFilters({...peoplePlanningWindow(civilToday()),year:'',source_revision:''})}>Próximos 12 meses</Button></details>}
      {viewing && <Dialog open onOpenChange={open=>!open&&setViewing(null)}><DialogContent className="people-dialog people-vacation-detail"><DialogHeader><DialogTitle>Férias · {personForEmployment(data,viewing.employment_id,viewing.employee_id).name}</DialogTitle><DialogDescription>Período salvo na equipe autorizada.</DialogDescription></DialogHeader><dl><div><dt>Início do período</dt><dd>{civilDate(viewing.start_date)}</dd></div><div><dt>Último dia de gozo</dt><dd>{civilDate(viewing.end_date)}</dd></div><div><dt>Dias corridos</dt><dd>{vacationDays(viewing)}</dd></div><div><dt>Situação</dt><dd>{vacationStage(viewing)} · {vacationTiming(viewing,civilToday())}</dd></div><div><dt>Revisão</dt><dd>{viewing.revision}</dd></div></dl><Button variant="outline" onClick={()=>setViewing(null)}>Fechar</Button></DialogContent></Dialog>}
      {controlEditor && controlManage && <PeopleControlVacationEditor workspace={workspace} {...controlEditor} canApprove={canApprove} onSaved={savedSchedule} onClose={() => setControlEditor(null)} />}
      {sharing && <PeopleVacationShare schedule={sharing} onClose={() => setSharing(null)} />}
      {vacationEditor && (workspace.isLoading || data.control_mode ? <p role="status">Carregando referências e saldos para o planejamento…</p> : manage && <PeopleVacationWorkflowEditor key={vacationEditor.record?.id || 'new'} {...vacationEditor} record={data.vacations?.find(row => row.id === vacationEditor.record?.id) || vacationEditor.record} workspace={workspace} filters={filters} onClose={() => setVacationEditor(null)} onSaved={row => { if (Array.isArray(row)) { savedSchedule(row); return; } const counted = ['approved', 'in_progress', 'completed'].includes(row.status); filters.setFilters({ tab: counted ? 'approved' : 'planning', ...(row.start_date < filters.from || row.end_date > filters.to ? { year: '', from: row.start_date, to: row.end_date } : {}) }); setSavedMessage(counted ? row.approval_kind === 'emergency' ? 'Férias aprovadas em caráter emergencial no controle visual.' : 'Férias aprovadas no controle visual.' : 'Planejamento salvo.'); }} />)}
      {editor && manage && (
        <PeopleRecordEditor
          key={`${editor.entity}:${editor.record?.id || "new"}`}
          {...editor}
          workspace={workspace}
          onClose={() => setEditor(null)}
        />
      )}
      {transition && manage && (
        <PeopleTransitionDialog
          key={transition.id}
          entity="vacation"
          record={transition}
          workspace={workspace}
          options={transitionOptions(transition)}
          onClose={() => setTransition(null)}
        />
      )}
      {deleting && manage && <PeopleDeleteDialog entity="vacation" record={deleting} workspace={workspace} onClose={() => setDeleting(null)} onDelete={deleting.source_intention ? async(requestId) => { await excludeLsmIntention({source:lsm.data,key:deleting.key,requestId}); await lsm.refetch(); } : undefined} />}
    </PeoplePageShell>
  );
}



