import PeopleProductionEvidence from '@/components/people/PeopleProductionEvidence';
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import {
  LayoutGrid,
  ArrowUpRight,
  Upload,
  MoreHorizontal,
  ChevronDown,
  Settings2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { SectorSwitcher } from "@/components/sectors/SectorWorkspace";
import VisualIcon from "@/components/ui/VisualIcon";
import { CellLabel, ShiftLabel } from "@/components/daily/DailyTableElements";
import { usePeopleDashboardSources } from "@/hooks/usePeopleDashboardSources";
import { usePeopleCapacityResources } from '@/hooks/usePeopleCapacityResources';
import { buildPeopleCapacitySnapshot } from "@/lib/peopleCapacitySnapshot";
import { buildPeopleDashboardInsights } from "@/lib/peopleDashboardInsights";
import { peopleOriginUrl } from "@/lib/peopleDashboardNavigation";
import PeopleCapacityFilters from "@/components/people/PeopleCapacityFilters";
import "@/components/people/peopleCapacityReferences.css";
import PeopleDecisionDashboard from "@/components/people/PeopleDecisionDashboard";
import PeopleDecisionDetail from "@/components/people/PeopleDecisionDetail";
import { LazyPeopleCharts as PeopleCharts } from "@/components/people/peopleLazy";
import { LazyPeopleLsmSourcePanel as PeopleLsmSourcePanel } from "@/components/people/peopleLazy";
import { LazyPeopleIndustrialPlanningPanel as PeopleIndustrialPlanningPanel } from "@/components/people/peopleLazy";
import PeopleDeleteDialog from "@/components/people/PeopleDeleteDialog";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { getUnitLabel } from "@/lib/productionUnitRules";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import { LazyPeopleRecordEditor as PeopleRecordEditor, LazyPeopleSchedulePeriodDialog as PeopleSchedulePeriodDialog } from "@/components/people/peopleLazy";
import { LazyPeopleImportDialog as PeopleImportDialog } from "@/components/people/peopleLazy";
import PeopleCapacityExport from "@/components/people/PeopleCapacityExport";
import { LazyPeopleConfiguration as PeopleConfiguration } from "@/components/people/peopleLazy";
import PeopleControlOverview from '@/components/people/PeopleControlOverview';
import {
  PeopleScope,
  PeoplePageShell,
  PeopleStatCard,
  PeoplePanel,
  PeopleTable,
  PeopleStatus,
  CompletenessNotice,
  Notice,
  usePeopleFilters,
} from "@/components/people/PeopleShared";
import {
  civilToday,
  civilAdd,
  civilDate,
  fmtNumber,
  personForEmployment,
  rowMatches,
  employmentMatches,
  canEditPeopleEntity,
} from "@/components/people/peoplePresentation";
import "@/components/people/peopleOverviewDesign.css";

// Secondary sections mount only after the first opening: closed panels used to fetch and
// compute (LSM source, industrial planning, full registry) while the analysis loaded.
function LazySection({ summary, defaultOpen = false, children, ...props }) {
  const [opened, setOpened] = useState(defaultOpen);
  return <details {...props} open={defaultOpen || undefined} onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
    <summary>{summary}</summary>{opened ? children : null}
  </details>;
}

export default function PeopleOverview() {
  return <PeopleScope component={Overview} />;
}
function Overview() {
  const filters = usePeopleFilters({ planning: true });
  const scope = getWorkspaceContext();
  const params = new URLSearchParams(filters.query);
  const requestedSector = params.get("sector");
  const sectorMismatch = !!requestedSector && requestedSector !== scope?.id;
  const location = useLocation();
  const onAnalysisPage = location.pathname === '/pessoas-analise';
  // Links antigos abriam a análise dentro da visão geral (?view=analysis ou ?detail=…).
  const legacyAnalysisLink = !onAnalysisPage && (params.get('view') === 'analysis' || !!params.get('detail'));
  const references = !onAnalysisPage && params.get("tab") === "references";
  const analysis = onAnalysisPage;
  const requestedEditor = params.get('editor');
  const [editor, setEditor] = useState(null);
  const [schedulePeriod, setSchedulePeriod] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  // O resumo abre só com a leitura leve, que não traz períodos aquisitivos. O alerta de
  // férias perto do limite lê a base completa sob demanda, só da janela do alerta (hoje + 60 dias).
  const [checkDeadlines, setCheckDeadlines] = useState(false);
  const summaryMode = !analysis && !references && !legacyAnalysisLink && params.get('view') !== 'team';
  const deadlineFrom = civilToday();
  const deadlineSource = usePeopleWorkspace({
    from: deadlineFrom, to: civilAdd(deadlineFrom, 60), capacity: false, goals: false, detail: true,
    enabled: checkDeadlines && summaryMode && !filters.invalid && !sectorMismatch,
  });
  const workspace = usePeopleWorkspace({
    from: filters.from,
    to: filters.to,
    cell: filters.cells.length > 1 ? filters.cells : filters.cell,
    shift: filters.shifts.length > 1 ? filters.shifts : filters.shift,
    capacity: false,
    goals: false,
    detail: references || analysis || !!editor || schedulePeriod || importOpen || ['employee','employment'].includes(requestedEditor),
    enabled: !filters.invalid && !sectorMismatch,
  });
  const extra = usePeopleDashboardSources({
    from: filters.from,
    to: filters.to,
    includePcp: params.get('pcp') === '1',
    enabled: analysis && !references && !filters.invalid && !sectorMismatch &&
      workspace.data?.permissions?.view_capacity === true &&
      workspace.data?.config?.pilot_enabled === true,
  });
  const sources = extra.sources;
  const resources = usePeopleCapacityResources({ from: filters.from, to: filters.to, enabled: analysis && !references && !!workspace.data, user: workspace.user });
  const data = useMemo(() => {
    const base = workspace.data;
    if (!base || filters.invalid || sectorMismatch) return {};
    if (sources.production?.state !== "ready") return base;
    return {
      ...base,
      goalContext: sources.production.context,
      goalError: null,
      capacity: buildPeopleCapacitySnapshot({ ...base, cells: scope?.cells || [] }, {
        from: filters.from, to: filters.to,
        cells: filters.cells, shifts: filters.shifts,
        goalContext: sources.production.context,
      }),
    };
  }, [workspace.data, sources.production, filters.from, filters.to, filters.cells, filters.shifts, filters.invalid, sectorMismatch, scope?.cells]);
  const deferredData = useDeferredValue(data);
  const deferredSources = useDeferredValue(sources);
  const insights = useMemo(() => analysis ? buildPeopleDashboardInsights({
    data: deferredData, filters: { ...filters, operator: params.get("operator") || "", deadlineDays: params.get("deadlineDays") || 90 },
    today: civilToday(), sources: deferredSources,
  }) : null, [analysis, deferredData, filters.query, filters.from, filters.to, deferredSources]);
  const effectiveQuery = new URLSearchParams(filters.query);
  effectiveQuery.set("from", filters.from);
  effectiveQuery.set("to", filters.to);
  const link = (path, overrides = {}) => peopleOriginUrl(path, {
    query: effectiveQuery.toString(), sectorId: scope?.id,
    revision: data.revision, overrides,
  });
  const pageWorkspace = { ...workspace, data: workspace.data ? data : undefined,
    refetch: () => Promise.all([workspace.refetch(), extra.refetch()]),
  };
  const detailId = params.get("detail") || "";
  const originRevision = params.get("source_revision");
  const revisionChanged = originRevision && data.revision != null && String(data.revision) !== originRevision;
  const [search, setSearch] = useState("");
  const [deleting, setDeleting] = useState(null);
  const [showInactive, setShowInactive] = useState(false);
  const operatorId = new URLSearchParams(filters.query).get("operator") || "";
  const manage = data.permissions?.manage_hr_records === true;
  const scheduling = data.permissions?.manage_schedules === true;
  const deepLinkAllowed = ['employee','employment'].includes(requestedEditor) && canEditPeopleEntity(data.permissions, requestedEditor);
  useEffect(() => {
    if (deepLinkAllowed) setEditor(current => current?.entity === requestedEditor ? current : { entity: requestedEditor });
  }, [requestedEditor, deepLinkAllowed]);
  const closeEditor = () => { setEditor(null); if (requestedEditor) filters.setFilter('editor', ''); };
  const employees = (data.employees || []).filter(
    (item) =>
      (showInactive || item.active !== false) &&
      (!operatorId || item.operator_id === operatorId) &&
      (!filters.employee || item.id === filters.employee) &&
      `${item.name} ${item.corporate_id || ""}`
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      ((!filters.cells.length && !filters.shifts.length) ||
        (data.employments || []).some(
          (employment) =>
            employment.employee_id === item.id &&
            employmentMatches(data, employment.id, filters),
        )),
  );
  const capacityRows = (data.capacity?.rows || []).filter((item) =>
    rowMatches(item, filters),
  );
  const totals = data.capacity?.totals || {};
  const employmentRows = (data.employments || []).filter((item) =>
    employees.some((person) => person.id === item.employee_id),
  );
  if (legacyAnalysisLink) {
    const next = new URLSearchParams(filters.query);
    next.delete('view');
    return <Navigate replace to={`/pessoas-analise?${next}`} />;
  }
  if (!analysis) {
    const configurable = manage || scheduling;
    const mode = references && configurable ? 'references' : params.get('view') === 'team' ? 'team' : 'summary';
    return <PeopleControlOverview workspace={pageWorkspace} filters={filters} mode={mode}
      deadlines={{ data: deadlineSource.data, requested: checkDeadlines, loading: checkDeadlines && !deadlineSource.data && !deadlineSource.error, error: checkDeadlines ? deadlineSource.error : null, onCheck: () => { setCheckDeadlines(true); if (checkDeadlines) deadlineSource.refetch(); } }}
      onMode={view => filters.setFilters({ view: view === 'references' ? '' : view, tab: view === 'references' ? 'references' : '', detail: '', source_revision: '' })}
      onNew={() => setEditor({ entity: 'employee' })} onEdit={record => setEditor({ entity: 'employee', record })} configurable={configurable}
      references={mode === 'references' && !sectorMismatch && !filters.invalid ? <PeopleConfiguration workspace={workspace} /> : null}>
      {editor && canEditPeopleEntity(data.permissions, editor.entity) && <PeopleRecordEditor key={`${editor.entity}:${editor.record?.id || 'new'}`} {...editor} workspace={pageWorkspace} onClose={closeEditor} />}
    </PeopleControlOverview>;
  }
  return (
    <PeoplePageShell
      title="Análise de pessoas"
      description="Riscos de cobertura, férias, ausências e capacidade por célula, com as evidências de cada número."
      icon={LayoutGrid}
      filters={<div className="people-analysis-filter-layout"><PeopleCapacityFilters filters={filters} cells={getWorkspaceContext()?.cells || []} employees={data.employees || []} /></div>}
      workspace={pageWorkspace}
      className="people-overview-design people-capacity-reference people-analysis-reference"
      sectorControl={<SectorSwitcher compact ariaLabel="Selecionar setor do painel" />}
      actions={
        <>
          {analysis && <Button variant="outline" onClick={() => filters.setFilter('pcp', params.get('pcp') === '1' ? '' : '1')}>{params.get('pcp') === '1' ? 'Ocultar integração com PCP' : 'Consultar PCP'}</Button>}
          <PeopleCapacityExport workspace={pageWorkspace} filters={filters} className="people-button-outline" />
          {(manage || scheduling) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" className="people-button-outline"><MoreHorizontal className="size-4" />Mais ações<ChevronDown className="size-3.5" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild><Link to={link('/pessoas-capacidade', { tab: 'references', view: '', detail: '' })}><Settings2 className="mr-2 size-4" />Referências e configurações</Link></DropdownMenuItem>
                {manage && <DropdownMenuItem onSelect={() => setEditor({ entity: 'employee', preset: (data.operators || []).some(item => item.id === operatorId) ? { operator_id: operatorId } : {} })}>Novo colaborador</DropdownMenuItem>}
                {manage && <DropdownMenuItem onSelect={() => setImportOpen(true)}><Upload className="mr-2 size-4" />Migrar base</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </>
      }
    >
      {sectorMismatch ? (
        <Notice warning title="O link pertence a outro setor" text="Selecione o setor de origem antes de abrir este indicador. O painel não mistura bases de setores diferentes.">
          <Button variant="outline" className="mt-2" onClick={() => filters.setFilters({ sector: "", detail: "", source_revision: "" })}>Abrir o setor atual</Button>
        </Notice>
      ) : filters.invalid ? (
        <Notice warning title="Período inválido" text="Escolha datas válidas em um intervalo de até 366 dias para consultar o painel." />
      ) : (
        <>
          {revisionChanged && <Notice methodology title="A base foi atualizada após abrir o indicador" text="As evidências foram recalculadas no mesmo recorte. A revisão atual aparece nos dados da fonte." />}
          {detailId ? <PeopleDecisionDetail insights={insights} data={data} sources={sources} filters={filters} buildOriginUrl={link} detailId={detailId} onBack={() => filters.setFilter("detail", "")} loading={workspace.isLoading} error={workspace.error} />
            : <PeopleDecisionDashboard insights={insights} data={data} sources={sources} filters={filters} buildOriginUrl={link} loading={workspace.isLoading} error={workspace.error} compact reference referencesAction={(manage || scheduling) ? <Button asChild variant="link" className="people-references-link"><Link to={link('/pessoas-capacidade', { tab: 'references', view: '', detail: '' })}>Referências e configurações <ArrowUpRight className="size-3.5" /></Link></Button> : null} />}
          {!detailId && !workspace.error && <PeopleCharts data={data} filters={filters} buildOriginUrl={link} dashboard reference />}
          {!detailId && !workspace.error && <>
      <PeoplePanel
        title="Capacidade prevista e meta"
        visualKind="capacity"
        description="Mesmo dia, turno, recurso e unidade física. A previsão exige jornadas e modelos confirmados."
        className="people-reference-capacity-preview"
        actions={<Button asChild variant="outline"><Link to={link('/capacidade-turno', { tab: '', detail: '', view: '' })}>Ver capacidade</Link></Button>}
      >
        <PeopleTable
          pageSize={7}
          rows={capacityRows.slice(0, 12)}
          columns={[
            {key:'cell',label:'Célula',render:row=><div>{row.cell || row.cell_name}<small className="people-reference-context">{civilDate(row.date)} · {row.shift}{row.machine_id ? ` · ${resources.rows.find(resource=>resource.id===row.machine_id)?.name || 'Recurso a confirmar'}` : ''}</small></div>},
            {key:'scheduled_people',label:'Equipe ativa',numeric:true,render:row=>row.availability_complete ? fmtNumber(row.scheduled_people) : '—'},
            {key:'unavailable_people',label:'Férias / indisponíveis',numeric:true,render:row=>row.available_people==null ? '—' : fmtNumber(row.scheduled_people-row.available_people)},
            {key:'available_people',label:'Equipe disponível',numeric:true},
            {key:'estimated_capacity',label:'Capacidade prevista',numeric:true,render:row=><span>{fmtNumber(row.estimated_capacity)}{row.estimated_capacity!=null && <small className="people-reference-context">{getUnitLabel(row.unit)}</small>}</span>},
            {key:'goal',label:'Meta de produção',numeric:true,render:row=><span>{fmtNumber(row.goal)}{row.goal!=null && <small className="people-reference-context">{getUnitLabel(row.unit)}</small>}</span>},
            {key:'comparison',label:'Utilização da capacidade',render:row=><CapacityBar row={row} />},
          ]}
          empty="Cadastre e valide as escalas e os modelos para obter uma previsão comparável."
        />
      </PeoplePanel>
          </>}
          {!detailId && !workspace.error && <PeopleProductionEvidence filters={filters} workspace={workspace} />}
          {!detailId && !workspace.error && <LazySection className="people-secondary-section" summary="Planejamento industrial e integração com a produção"><PeopleIndustrialPlanningPanel workspace={pageWorkspace} filters={filters} production={sources.production} buildOriginUrl={link} /></LazySection>}
          {!detailId && <LazySection id="people-lsm-source" className="people-secondary-section" defaultOpen={params.get('section') === 'lsm'} summary="Fonte LSM e referências do planejamento"><PeopleLsmSourcePanel enabled={manage && !workspace.error} filters={filters} buildOriginUrl={link} /></LazySection>}
        </>
      )}
      {!detailId && !sectorMismatch && !filters.invalid && <LazySection className="people-secondary-section" summary="Cadastro, jornadas, vínculos e indicadores complementares">
      <CompletenessNotice capacity={data.capacity} />
      {(operatorId || filters.employee) && (
        <Notice
          methodology title="Colaborador vinculado ao operador"
          text="O filtro utiliza o vínculo explícito por UUID. Nome e matrícula de acesso não são usados para associar identidades."
        >
          <Button
            variant="outline"
            size="sm"
            className="mt-2"
            onClick={() => filters.setFilters({ operator: "", employee: "", source_revision: "" })}
          >
            Mostrar todos os colaboradores
          </Button>
        </Notice>
      )}
      <div className="people-kpis">
        <PeopleStatCard
          label="Horas escaladas"
          value={totals.scheduled_hours}
          unit="h"
          visualKind="working_hours"
          to={link("/capacidade-turno", { tab: "" })}
        />
        <PeopleStatCard
          label="Horas disponíveis"
          value={totals.available_hours}
          unit="h"
          visualKind="available_hours"
          estimated
          to={link("/capacidade-turno", { tab: "" })}
        />
        <PeopleStatCard
          label="Horas de férias"
          value={totals.vacation_hours}
          unit="h"
          visualKind="vacation_hours"
          to={link("/ferias")}
          hint="Interseção com a escala"
        />
      </div>
      <PeoplePanel
        title="Colaboradores"
        visualKind="employee"
        description="Uma identidade de RH pode existir sem login. Credenciais operacionais não aparecem nesta base."
        actions={<div className="flex flex-wrap items-center gap-3"><input type="search" className="people-field" aria-label="Buscar colaborador" placeholder="Nome ou matrícula" value={search} onChange={event=>setSearch(event.target.value)} />{manage && <label className="text-xs flex items-center gap-2"><input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} />Mostrar excluídos / inativos</label>}</div>}
      >
        <PeopleTable
          rows={employees}
          columns={[
            { key: "name", label: "Colaborador", render: row => <span className="flex items-center gap-2"><VisualIcon kind="employee" className="size-7" iconClassName="size-4" /><span>{row.name}</span></span> },
            {
              key: "corporate_id",
              label: "Matrícula corporativa",
              render: (row) => row.corporate_id || "Pendente",
            },
            {
              key: "active",
              label: "Situação",
              render: (row) => (
                <PeopleStatus
                  status={row.active === false ? "inactive" : "active"}
                />
              ),
            },
            {
              key: "contracts",
              label: "Vínculos",
              render: (row) =>
                (data.employments || []).filter(
                  (item) => item.employee_id === row.id,
                ).length,
            },
            ...(manage
              ? [
                  {
                    key: "actions",
                    label: "Ações",
                    render: (row) => (
                      <div className="people-row-actions">
                        {row.active !== false && <Button variant="ghost" className="text-destructive" onClick={() => setDeleting(row)}><VisualIcon kind="delete" className="size-5 rounded-[5px]" iconClassName="size-3.5" />Excluir colaborador</Button>}
                        <Button
                          variant="ghost"
                          onClick={() =>
                            setEditor({ entity: "employee", record: row })
                          }
                        >
                          <VisualIcon kind="edit" className="size-5 rounded-[5px]" iconClassName="size-3.5" />
                          Editar {row.name}
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() =>
                            setEditor({
                              entity: "employment",
                              preset: { employee_id: row.id },
                            })
                          }
                        >
                          <VisualIcon kind="employment" className="size-5 rounded-[5px]" iconClassName="size-3.5" />Novo vínculo
                        </Button>
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
          empty="Nenhum colaborador cadastrado. O sistema não copia senhas ou inventa vínculos de trabalho."
        />
      </PeoplePanel>
      {(manage || scheduling) && (
        <PeoplePanel
          title="Vínculos e escala"
          visualKind="employment"
          description="As alocações possuem vigência. Nas células com máquinas na página Capacidade, a escala é feita lá e vira alocação automaticamente. Uma autorização de acesso não comprova competência ou presença."
        >
          <PeopleTable
            rows={employmentRows}
            columns={[
              {
                key: "person",
                label: "Colaborador",
                render: (row) => personForEmployment(data, row.id).name,
              },
              ...(manage
                ? [
                    {
                      key: "admission_date",
                      label: "Admissão",
                      render: (row) => civilDate(row.admission_date),
                    },
                    {
                      key: "regime",
                      label: "Regime",
                      render: (row) => row.regime || "Pendente",
                    },
                    {
                      key: "validation_status",
                      label: "Validação",
                      render: (row) => (
                        <PeopleStatus status={row.validation_status} />
                      ),
                    },
                  ]
                : []),
              {
                key: "actions",
                label: "Cadastros",
                render: (row) => (
                  <div className="people-row-actions">
                    {manage && (
                      <>
                        <Button
                          variant="ghost"
                          onClick={() =>
                            setEditor({ entity: "employment", record: row })
                          }
                        >
                          <VisualIcon kind="edit" className="size-5 rounded-[5px]" iconClassName="size-3.5" />Editar vínculo
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() =>
                            setEditor({
                              entity: "vacation_period",
                              preset: { employment_id: row.id },
                            })
                          }
                        >
                          <VisualIcon kind="vacation_period" className="size-5 rounded-[5px]" iconClassName="size-3.5" />Período aquisitivo
                        </Button>
                      </>
                    )}
                    {scheduling && (
                      <>
                        <Button
                          variant="outline"
                          onClick={() =>
                            setEditor({
                              entity: "allocation",
                              preset: { employment_id: row.id },
                            })
                          }
                        >
                          <VisualIcon kind="allocation" className="size-5 rounded-[5px]" iconClassName="size-3.5" />Alocação
                        </Button>
                        <Button
                          variant="outline"
                          onClick={() =>
                            setEditor({
                              entity: "schedule",
                              preset: { employment_id: row.id },
                            })
                          }
                        >
                          <VisualIcon kind="schedule" className="size-5 rounded-[5px]" iconClassName="size-3.5" />Jornada
                        </Button>
                      </>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </PeoplePanel>
      )}
      {scheduling && (
        <PeoplePanel
          title="Jornadas cadastradas"
          visualKind="schedule"
          description="A data operacional e os horários explícitos atendem também a turnos que cruzam a meia-noite."
          actions={<Button variant="outline" onClick={() => setSchedulePeriod(true)}><VisualIcon kind="schedule" className="size-5 rounded-[5px]" iconClassName="size-3.5" />Jornadas por período</Button>}
        >
          <PeopleTable
            rows={(data.schedules || []).filter(
              (row) =>
                rowMatches(row, filters) &&
                row.work_date >= filters.from &&
                row.work_date <= filters.to,
            )}
            columns={[
              {
                key: "person",
                label: "Colaborador",
                render: (row) =>
                  personForEmployment(data, row.employment_id, row.employee_id)
                    .name,
              },
              {
                key: "work_date",
                label: "Data operacional",
                render: (row) => civilDate(row.work_date),
              },
              { key: "cell_name", label: "Célula", render: row => <CellLabel cell={row.cell_name} /> },
              { key: "shift", label: "Turno", render: row => <ShiftLabel shift={row.shift} clock /> },
              {
                key: "actions",
                label: "Ações",
                render: (row) => (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setEditor({ entity: "schedule", record: row })
                    }
                  >
                    <VisualIcon kind="edit" className="size-5 rounded-[5px]" iconClassName="size-3.5" />Editar jornada
                  </Button>
                ),
              },
            ]}
          />
        </PeoplePanel>
      )}
      <Notice
        methodology title="Integração com a produção"
        text="Férias e ausências contextualizam a cobertura. Elas não alteram automaticamente a meta, a revisão publicada do PCP, a produção atribuída ou o cálculo oficial do OEE."
      />
      </LazySection>}
      {schedulePeriod && workspace.data && (
        <PeopleSchedulePeriodDialog workspace={pageWorkspace} range={{ from: filters.from, to: filters.to }} onClose={() => setSchedulePeriod(false)} />
      )}
      {editor && canEditPeopleEntity(data.permissions, editor.entity) && (
        <PeopleRecordEditor
          key={`${editor.entity}:${editor.record?.id || "new"}`}
          {...editor}
          workspace={pageWorkspace}
          onClose={closeEditor}
        />
      )}
      {importOpen && manage && (
        <PeopleImportDialog
          workspace={pageWorkspace}
          onClose={() => setImportOpen(false)}
        />
      )}
      {deleting && manage && <PeopleDeleteDialog entity="employee" record={deleting} workspace={pageWorkspace} onClose={() => setDeleting(null)} />}
    </PeoplePageShell>
  );
}
function CapacityBar({ row }) {
  if (
    row.goal == null ||
    row.estimated_capacity == null ||
    Number(row.goal) <= 0
  )
    return (
      <span className="text-xs text-muted-foreground">Sem base comparável</span>
    );
  const ratio = Number(row.estimated_capacity) > 0 ? Number(row.goal) / Number(row.estimated_capacity) : null;
  if (ratio === null) return <span className="text-xs text-muted-foreground">Capacidade prevista igual a zero</span>;
  return (
    <div className="min-w-28">
      <div className="mb-1 flex justify-between gap-2 text-xs">
        <span>Meta / capacidade</span>
        <strong>{fmtNumber(ratio * 100, "%")}</strong>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <div
          className={`h-full rounded-full ${ratio > 1 ? "bg-rose-500" : "bg-blue-500"}`}
          style={{ width: `${Math.min(Math.max(ratio, 0), 1) * 100}%` }}
        />
      </div>
    </div>
  );
}

