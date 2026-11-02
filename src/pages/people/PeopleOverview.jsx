import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Users,
  Plus,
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
import { buildPeopleCapacitySnapshot } from "@/lib/peopleCapacitySnapshot";
import { buildPeopleDashboardInsights } from "@/lib/peopleDashboardInsights";
import { peopleOriginUrl } from "@/lib/peopleDashboardNavigation";
import PeopleDashboardHorizon from "@/components/people/PeopleDashboardHorizon";
import PeopleDecisionDashboard from "@/components/people/PeopleDecisionDashboard";
import PeopleDecisionDetail from "@/components/people/PeopleDecisionDetail";
import { LazyPeopleCharts as PeopleCharts } from "@/components/people/peopleLazy";
import { LazyPeopleLsmSourcePanel as PeopleLsmSourcePanel } from "@/components/people/peopleLazy";
import { LazyPeopleIndustrialPlanningPanel as PeopleIndustrialPlanningPanel } from "@/components/people/peopleLazy";
import PeopleDeleteDialog from "@/components/people/PeopleDeleteDialog";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { getUnitLabel } from "@/lib/productionUnitRules";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import { LazyPeopleRecordEditor as PeopleRecordEditor } from "@/components/people/peopleLazy";
import { LazyPeopleImportDialog as PeopleImportDialog } from "@/components/people/peopleLazy";
import PeopleCapacityExport from "@/components/people/PeopleCapacityExport";
import { LazyPeopleConfiguration as PeopleConfiguration } from "@/components/people/peopleLazy";
import PeopleControlOverview from '@/components/people/PeopleControlOverview';
import {
  PeopleScope,
  PeoplePageShell,
  PeopleFilters,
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
  civilDate,
  fmtNumber,
  personForEmployment,
  rowMatches,
  employmentMatches,
  canEditPeopleEntity,
} from "@/components/people/peoplePresentation";
import "@/components/people/peopleOverviewDesign.css";

export default function PeopleOverview() {
  return <PeopleScope component={Overview} />;
}
function Overview() {
  const filters = usePeopleFilters({ planning: true });
  const scope = getWorkspaceContext();
  const params = new URLSearchParams(filters.query);
  const requestedSector = params.get("sector");
  const sectorMismatch = !!requestedSector && requestedSector !== scope?.id;
  const references = params.get("tab") === "references";
  const analysis = params.get('view') === 'analysis' || !!params.get('detail');
  const [editor, setEditor] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const workspace = usePeopleWorkspace({
    from: filters.from,
    to: filters.to,
    cell: filters.cells.length > 1 ? filters.cells : filters.cell,
    shift: filters.shifts.length > 1 ? filters.shifts : filters.shift,
    capacity: false,
    goals: false,
    detail: references || analysis || !!editor || importOpen,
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
  const insights = useMemo(() => analysis ? buildPeopleDashboardInsights({
    data, filters: { ...filters, operator: params.get("operator") || "", deadlineDays: params.get("deadlineDays") || 90 },
    today: civilToday(), sources,
  }) : null, [analysis, data, filters.query, filters.from, filters.to, sources]);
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
  if (!references && !analysis) return <PeopleControlOverview workspace={pageWorkspace} filters={filters} mode={params.get('view') === 'team' ? 'team' : 'summary'} onMode={view => filters.setFilters({ view, detail: '', source_revision: '' })} onNew={() => setEditor({ entity: 'employee' })} onEdit={record => setEditor({ entity: 'employee', record })} onReferences={manage || scheduling ? () => filters.setFilter('tab', 'references') : null}>
    {editor && canEditPeopleEntity(data.permissions, editor.entity) && <PeopleRecordEditor key={`${editor.entity}:${editor.record?.id || 'new'}`} {...editor} workspace={pageWorkspace} onClose={() => setEditor(null)} />}
  </PeopleControlOverview>;
  if (references && !sectorMismatch && !filters.invalid)
    return (
      <PeoplePageShell
        title="Referências de pessoas"
        description="Empregadores, calendários, competências e habilitações do setor, sem abrir as demais configurações administrativas."
        icon={Users}
        workspace={workspace}
        actions={
          <Button
            variant="outline"
            className="people-button-outline"
            onClick={() => filters.setFilter("tab", "")}
          >
            Voltar à visão geral
          </Button>
        }
      >
        <PeopleConfiguration workspace={workspace} />
      </PeoplePageShell>
    );
  return (
    <PeoplePageShell
      title="Pessoas e capacidade"
      description="Equipe, férias e cobertura da produção"
      icon={Users}
      filters={<PeopleFilters
        filters={filters}
        leading={<PeopleDashboardHorizon filters={filters} compact />}
        cells={getWorkspaceContext()?.cells || []}
        search={search}
        onSearch={setSearch}
      />}
      workspace={pageWorkspace}
      className="people-overview-design"
      sectorControl={<SectorSwitcher compact ariaLabel="Selecionar setor do painel" />}
      actions={
        <>
          <Button variant="outline" onClick={() => filters.setFilters({ view: 'summary', detail: '', tab: '' })}>Voltar ao controle da equipe</Button>
          <PeopleCapacityExport workspace={pageWorkspace} filters={filters} className="people-button-outline" />
          {(manage || scheduling) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant="outline" className="people-button-outline"><MoreHorizontal className="size-4" />Mais ações<ChevronDown className="size-3.5" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => filters.setFilter("tab", "references")}><Settings2 className="mr-2 size-4" />Referências e configurações</DropdownMenuItem>
                {manage && <DropdownMenuItem onSelect={() => setImportOpen(true)}><Upload className="mr-2 size-4" />Migrar base</DropdownMenuItem>}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {manage && (
            <Button
              className="people-button"
              onClick={() =>
                setEditor({
                  entity: "employee",
                  preset: (data.operators || []).some(
                    (item) => item.id === operatorId,
                  )
                    ? { operator_id: operatorId }
                    : {},
                })
              }
            >
              <Plus className="size-4" />
              Novo colaborador
            </Button>
          )}
        </>
      }
    >
      {analysis && <Button variant="outline" onClick={() => filters.setFilter('pcp', params.get('pcp') === '1' ? '' : '1')}>{params.get('pcp') === '1' ? 'Ocultar integração com PCP' : 'Consultar integração com PCP'}</Button>}
      {sectorMismatch ? (
        <Notice warning title="O link pertence a outro setor" text="Selecione o setor de origem antes de abrir este indicador. O painel não mistura bases de setores diferentes.">
          <Button variant="outline" className="mt-2" onClick={() => filters.setFilters({ sector: "", detail: "", source_revision: "" })}>Abrir o setor atual</Button>
        </Notice>
      ) : filters.invalid ? (
        <Notice warning title="Período inválido" text="Escolha datas válidas em um intervalo de até 366 dias para consultar o painel." />
      ) : (
        <>
          {revisionChanged && <Notice title="A base foi atualizada após abrir o indicador" text="As evidências foram recalculadas no mesmo recorte. A revisão atual aparece nos dados da fonte." />}
          {detailId ? <PeopleDecisionDetail insights={insights} data={data} sources={sources} filters={filters} buildOriginUrl={link} detailId={detailId} onBack={() => filters.setFilter("detail", "")} loading={workspace.isLoading} error={workspace.error} />
            : <PeopleDecisionDashboard insights={insights} data={data} sources={sources} filters={filters} buildOriginUrl={link} loading={workspace.isLoading} error={workspace.error} compact referencesAction={(manage || scheduling) ? <Button variant="link" className="people-references-link" onClick={() => filters.setFilter("tab", "references")}>Referências e configurações <ArrowUpRight className="size-3.5" /></Button> : null} />}
          {!detailId && !workspace.error && <PeopleCharts data={data} filters={filters} buildOriginUrl={link} dashboard />}
          {!detailId && !workspace.error && <>
      <PeoplePanel
        title="Capacidade prevista e meta"
        visualKind="capacity"
        description="Prévia dos primeiros 12 recortes. Abra os indicadores ou Capacidade e cobertura para conferir o período completo por dia, turno, recurso e unidade."
      >
        <PeopleTable
          rows={capacityRows.slice(0, 12)}
          columns={[
            { key: "date", label: "Dia", render: (row) => civilDate(row.date) },
            {
              key: "cell",
              label: "Célula",
              render: (row) => <CellLabel cell={row.cell || row.cell_name} />,
            },
            { key: "shift", label: "Turno", render: row => <ShiftLabel shift={row.shift} clock /> },
            {
              key: "unit",
              label: "Unidade",
              render: (row) => getUnitLabel(row.unit),
            },
            {
              key: "estimated_capacity",
              label: "Previsto",
              numeric: true,
              render: (row) => fmtNumber(row.estimated_capacity),
            },
            {
              key: "goal",
              label: "Meta vigente",
              numeric: true,
              render: (row) => fmtNumber(row.goal),
            },
            {
              key: "comparison",
              label: "Comparação",
              render: (row) => <CapacityBar row={row} />,
            },
          ]}
          empty="Cadastre e valide as escalas e os modelos para obter uma previsão comparável."
        />
      </PeoplePanel>
          </>}
          {!detailId && !workspace.error && <details className="people-secondary-section"><summary>Planejamento industrial e integração com a produção</summary><PeopleIndustrialPlanningPanel workspace={pageWorkspace} filters={filters} production={sources.production} buildOriginUrl={link} /></details>}
          {!detailId && <details className="people-secondary-section"><summary>Fonte LSM e referências do planejamento</summary><PeopleLsmSourcePanel enabled={manage && !workspace.error} filters={filters} buildOriginUrl={link} /></details>}
        </>
      )}
      {!detailId && !sectorMismatch && !filters.invalid && <details className="people-secondary-section"><summary>Cadastro, jornadas, vínculos e indicadores complementares</summary>
      <CompletenessNotice capacity={data.capacity} />
      {(operatorId || filters.employee) && (
        <Notice
          title="Colaborador vinculado ao operador"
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
          to={link("/capacidade-pessoas")}
        />
        <PeopleStatCard
          label="Horas disponíveis"
          value={totals.available_hours}
          unit="h"
          visualKind="available_hours"
          estimated
          to={link("/capacidade-pessoas")}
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
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ["/ferias", "Férias e planejamento", "Saldos, solicitações e prazos"],
          [
            "/calendario-pessoas",
            "Calendário de pessoas",
            "Disponibilidade ao longo do ano",
          ],
          ["/ausencias", "Ausências", "Intervalos e retornos confirmados"],
          [
            "/capacidade-pessoas",
            "Capacidade e cobertura",
            "Previsão, metas e cenários",
          ],
        ].map(([path, title, description]) => (
          <Link
            key={path}
            className="people-panel flex items-center justify-between gap-3 p-4 transition-colors hover:border-blue-400"
            to={link(path)}
          >
            <VisualIcon kind={{'/ferias': 'vacation', '/calendario-pessoas': 'calendar', '/ausencias': 'absence', '/capacidade-pessoas': 'coverage'}[path]} name={title} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">{title}</p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {description}
              </p>
            </div>
            <ArrowUpRight className="size-4 shrink-0 text-blue-600" />
          </Link>
        ))}
      </div>
      <PeoplePanel
        title="Colaboradores"
        visualKind="employee"
        description="Uma identidade de RH pode existir sem login. Credenciais operacionais não aparecem nesta base."
        actions={manage && <label className="text-xs flex items-center gap-2"><input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} />Mostrar excluídos / inativos</label>}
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
          description="As alocações possuem vigência. Uma autorização de acesso não comprova competência ou presença."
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
        title="Integração com a produção"
        text="Férias e ausências contextualizam a cobertura. Elas não alteram automaticamente a meta, a revisão publicada do PCP, a produção atribuída ou o cálculo oficial do OEE."
      />
      </details>}
      {editor && canEditPeopleEntity(data.permissions, editor.entity) && (
        <PeopleRecordEditor
          key={`${editor.entity}:${editor.record?.id || "new"}`}
          {...editor}
          workspace={pageWorkspace}
          onClose={() => setEditor(null)}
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
  const ratio = Number(row.estimated_capacity) / Number(row.goal);
  return (
    <div className="min-w-28">
      <div className="mb-1 flex justify-between gap-2 text-xs">
        <span>Estimativa / meta</span>
        <strong>{fmtNumber(ratio * 100, "%")}</strong>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
        <div
          className={`h-full rounded-full ${ratio >= 1 ? "bg-emerald-500" : "bg-amber-500"}`}
          style={{ width: `${Math.min(Math.max(ratio, 0), 1) * 100}%` }}
        />
      </div>
    </div>
  );
}

