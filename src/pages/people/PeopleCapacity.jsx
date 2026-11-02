import { usePeopleCapacityAnalysis } from '@/hooks/usePeopleCapacityAnalysis';
import { useMemo, useState } from "react";
import { BarChart3, Plus, Target, Users, Clock3 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { getUnitLabel } from '@/lib/productionUnitRules';
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import { LazyPeopleRecordEditor as PeopleRecordEditor } from "@/components/people/peopleLazy";
import PeopleCapacityExport from "@/components/people/PeopleCapacityExport";
import { LazyPeopleLsmSourcePanel as PeopleLsmSourcePanel } from "@/components/people/peopleLazy";
import { LazyPeopleIndustrialPlanningPanel as PeopleIndustrialPlanningPanel } from "@/components/people/peopleLazy";
import PeopleTeamProductionGuide from "@/components/people/PeopleTeamProductionGuide";
import PeopleControlImpact from '@/components/people/PeopleControlImpact';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { scenarioInputsCurrent } from "@/lib/peopleScenarios";
import {
  PeopleScope,
  PeoplePageShell,
  PeopleFilters,
  PeoplePanel,
  PeopleTable,
  PeopleStatCard,
  PeopleStatus,
  Notice,
  CompletenessNotice,
  usePeopleFilters,
} from "@/components/people/PeopleShared";
import {
  civilDate,
  fmtNumber,
  rowMatches,
  canEditPeopleEntity,
} from "@/components/people/peoplePresentation";

export default function PeopleCapacity() {
  return <PeopleScope component={CapacityPage} />;
}
function CapacityPage() {
  const filters = usePeopleFilters();
  const [showAnalysis, setShowAnalysis] = useState(() => ['coverage', 'models', 'scenarios', 'industrial'].includes(new URLSearchParams(filters.query).get('tab')));
  const [editor, setEditor] = useState(null);
  const sourceWorkspace = usePeopleWorkspace({
    from: filters.from,
    to: filters.to,
    cell: filters.cells,
    shift: filters.shifts,
    capacity: false, goals: true, detail: showAnalysis || !!editor,
    enabled: !filters.invalid && !filters.sectorMismatch,
  });
  const analysis = usePeopleCapacityAnalysis({ data: sourceWorkspace.data, scope: sourceWorkspace.scope, user: sourceWorkspace.user, filters, advanced: showAnalysis });
  const data = useMemo(() => ({ ...(sourceWorkspace.data || {}), capacity: analysis.data?.capacity }), [sourceWorkspace.data, analysis.data?.capacity]);
  const workspace = { ...sourceWorkspace, data: sourceWorkspace.data ? data : undefined };
  const operationalRows = analysis.data?.operationalRows || [];
  const registeredTeam = analysis.data?.team || [];
  const [tab, setTab] = useState(()=>['coverage','models','scenarios','industrial'].includes(new URLSearchParams(filters.query).get('tab'))?new URLSearchParams(filters.query).get('tab'):'coverage');
  const [scenarioId, setScenarioId] = useState("");
  const [distributionId,setDistributionId]=useState(null);
  const [controlError,setControlError]=useState('');
  const controls=data.config?.planning_controls_enabled===true;
  const manageModels =
    data.permissions?.manage_hr_records === true ||
    data.permissions?.manage_schedules === true;
  const manageScenarios = manageModels;
  const togglePlanning=async(entity,row)=>{
    setControlError('');
    try{await workspace.command({entity,payload:{id:row.id,planning_active:row.planning_active===false},expectedRevision:row.revision});}
    catch(error){setControlError(error.message);}
  };
  const baseRows = useMemo(() => (data.capacity?.rows || []).filter(row => rowMatches(row, filters)), [data.capacity?.rows, filters.from, filters.to, filters.cells, filters.shifts, filters.employee, filters.operator]);
  const scenario = data.scenarios?.find((row) => row.id === scenarioId);
  const scenarioCurrent = useMemo(() => scenario?.planning_active!==false && scenarioInputsCurrent(scenario, data, filters), [scenario, sourceWorkspace.data, filters.from, filters.to, filters.cell, filters.shift]);
  const rows = useMemo(() => scenarioId
    ? (scenarioCurrent ? scenario?.results?.rows || [] : []).filter((row) =>
        rowMatches(row, filters),
      )
    : baseRows, [scenarioId, scenarioCurrent, scenario?.results?.rows, baseRows, filters.from, filters.to, filters.cells, filters.shifts, filters.employee, filters.operator]);
  const totals = data.capacity?.totals || {};
  const distributionRow=rows.find(row=>row.id===distributionId&&row.goal_distribution==='equal');
  return (
    <PeoplePageShell
      title="Capacidade e cobertura"
      description="Células, metas vigentes e equipe disponível, calculadas automaticamente para o período."
      icon={BarChart3}
      filters={<PeopleFilters
        filters={filters}
        cells={getWorkspaceContext()?.cells || []}
      />}
      workspace={workspace}
      actions={
        <>
          {showAnalysis && <Button variant="ghost" size="sm" onClick={() => setShowAnalysis(false)}>Voltar à capacidade automática</Button>}
          {showAnalysis && data.capacity && <PeopleCapacityExport workspace={workspace} filters={filters} />}
          {showAnalysis && manageScenarios && (
            <Button
              className="people-button"
              onClick={() => setEditor({ entity: "scenario" })}
            >
              <Plus className="size-4" />
              Simular cenário
            </Button>
          )}
        </>
      }
    >

      {analysis.isLoading && <p role="status" className="rounded-xl border p-3 text-sm">Calculando capacidade em segundo plano… Você pode continuar usando os filtros.</p>}
      {analysis.error && <div role="alert" className="rounded-xl border border-destructive/30 p-3 text-sm"><p>{analysis.error}</p><Button type="button" variant="outline" onClick={analysis.retry}>Recalcular análise</Button></div>}
      <details className="people-secondary-section people-operational-summary" open={!showAnalysis}><summary>Equipe e capacidade automática</summary>
      {analysis.data?.impact && <PeopleControlImpact data={data} filters={filters} compact result={analysis.data.impact} />}
      <PeoplePanel title="Capacidade automática por célula e turno" description="Capacidade nominal das metas vigentes × proporção disponível da equipe exibida. Planejamentos entram apenas na coluna de simulação." actions={<Button variant="outline" aria-expanded={showAnalysis} onClick={() => setShowAnalysis(value => !value)}>{showAnalysis ? 'Fechar análise detalhada' : 'Analisar horas, metas e modelos'}</Button>}>
        {workspace.goalsLoading && <p role="status" className="p-4 text-sm">Consultando metas vigentes…</p>}
        <PeopleTable rows={operationalRows} columns={[
          { key: 'date', label: 'Dia', render: row => civilDate(row.date) },
          { key: 'cell', label: 'Célula' }, { key: 'shift', label: 'Turno' },
          { key: 'unit', label: 'Unidade', render: row => row.unit ? getUnitLabel(row.unit) : '—' },
          { key: 'registered_people', label: 'Equipe base', numeric: true },
          { key: 'available_people', label: 'Disponíveis', numeric: true },
          { key: 'goal', label: 'Meta vigente', render: row => fmtNumber(row.goal), numeric: true },
          { key: 'nominal_capacity', label: 'Capacidade nominal', render: row => fmtNumber(row.nominal_capacity), numeric: true },
          { key: 'estimated_capacity', label: 'Previsão operacional', render: row => fmtNumber(row.estimated_capacity), numeric: true },
          { key: 'planned_capacity', label: 'Com planejamentos', render: row => fmtNumber(row.planned_capacity), numeric: true },
          { key: 'issue', label: 'Base do cálculo', render: row => row.issue || `Projeção proporcional · meta de ${civilDate(row.goal_date)}` },
        ]} empty="Nenhuma célula cadastrada nos filtros selecionados." />
        <details className="p-4 text-xs text-muted-foreground"><summary className="cursor-pointer">Como a projeção é calculada</summary><p className="mt-2">Férias reservadas, definitivas e faltas integrais reduzem a equipe disponível. Planejamentos aparecem em uma simulação separada. A projeção proporcional considera produtividade uniforme; não substitui o modelo calibrado de horas, máquinas e competências. Uma meta não é usada como capacidade nominal. Campos sem referência permanecem sem valor.</p></details>
      </PeoplePanel>
      {showAnalysis && data.capacity && <CompletenessNotice capacity={data.capacity} />}
      <details className="rounded-xl border border-border bg-card p-4">
        <summary className="cursor-pointer font-semibold">Equipe cadastrada · {registeredTeam.length} colaboradores</summary>
        <p className="my-3 text-sm text-muted-foreground">Os cadastros de Operadores e Pessoas alimentam esta equipe. Confirme as escalas do período para calcular as horas e a cobertura.</p>
        <PeopleTable rows={registeredTeam} columns={[
          { key: 'name', label: 'Colaborador' }, { key: 'corporate_id', label: 'Matrícula' },
          { key: 'cell_name', label: 'Célula ou área' }, { key: 'shift', label: 'Turno' }, { key: 'planning', label: 'Escala' },
        ]} empty="Nenhum colaborador nos filtros selecionados." />
      </details>
      </details>
      {controlError&&<p role="alert" className="text-destructive">{controlError}</p>}
      {showAnalysis && data.capacity && <><div className="people-kpis">
        <PeopleStatCard
          label="Horas da equipe base"
          value={totals.scheduled_hours}
          unit="h"
          icon={Users}
        />
        <PeopleStatCard
          label="Horas disponíveis"
          value={totals.available_hours}
          unit="h"
          icon={Clock3}
          estimated
        />
        <PeopleStatCard
          label="Horas de férias"
          value={totals.vacation_hours}
          unit="h"
          icon={Clock3}
          hint="Dias corridos intersectados com a jornada"
        />
        <PeopleStatCard
          label="Horas de ausência"
          value={totals.absence_hours}
          unit="h"
          icon={Target}
          hint="Intervalos sobrepostos unidos"
        />
      </div>
      <div role="tablist" aria-label="Capacidade" className="people-tabs">
        {[
          ["coverage", "Cobertura e previsão"],
          ["models", "Modelos produtivos"],
          ["scenarios", "Cenários"],
          ["industrial", "Referências industriais"],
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
      </div>
      {tab === "coverage" && (
        <>
          <PeoplePanel
            title={
              scenarioId
                ? `Simulação · ${scenario?.name || "cenário"}`
                : "Cobertura por dia, turno e célula"
            }
            description="Capacidade nominal, capacidade prevista e meta vigente são valores distintos."
            actions={
              <select
                aria-label="Comparar cenário de capacidade"
                className="people-field max-w-64"
                value={scenarioId}
                onChange={(event) => setScenarioId(event.target.value)}
              >
                <option value="">Cenário base</option>
                {scenarioId&&(!scenario||scenario.planning_active===false||scenario.status==='archived')&&<option value={scenarioId} disabled>Cenário selecionado indisponível</option>}
                {(data.scenarios || []).filter(row=>row.planning_active!==false && row.status!=='archived').map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name} · simulação
                  </option>
                ))}
              </select>
            }
          >
            {scenarioId && (
              <div className="p-4">
                <Notice
                  warning
                  title="Simulação, sem alteração oficial"
                  text={
                    scenarioCurrent && scenario?.results?.rows
                      ? "Este resultado preserva as hipóteses e a versão da base utilizadas. Compare com o cenário base antes de propor uma revisão."
                      : "A base, as metas ou os filtros diferem desta simulação. Abra o cenário e simule novamente antes de comparar."
                  }
                />
              </div>
            )}
            <PeopleTable pageSize={4}
              rows={rows}
              columns={[
                {
                  key: "date",
                  label: "Dia",
                  render: (row) => civilDate(row.date),
                },
                { key: "cell", label: "Célula" },
                { key: "shift", label: "Turno" },
                { key: "unit", label: "Unidade", render: row => getUnitLabel(row.unit) },
                {
                  key: "scheduled_hours",
                  label: "Horas base",
                  numeric: true,
                  render: (row) => fmtNumber(row.scheduled_hours),
                },
                {
                  key: "available_hours",
                  label: "Disponíveis",
                  numeric: true,
                  render: (row) => fmtNumber(row.available_hours),
                },
                {
                  key: "nominal_capacity",
                  label: "Nominal",
                  numeric: true,
                  render: (row) => fmtNumber(row.nominal_capacity),
                },
                {
                  key: "estimated_capacity",
                  label: "Prevista",
                  numeric: true,
                  render: (row) => fmtNumber(row.estimated_capacity),
                },
                {
                  key: "goal",
                  label: "Meta vigente",
                  numeric: true,
                  render: (row) => fmtNumber(row.goal),
                },
                {key:'goal_distribution',label:'Distribuição da meta',render:row=>row.goal_distribution==='equal'?<Button size="sm" variant="outline" onClick={()=>setDistributionId(row.id)}>Ver metas por pessoa</Button>:'Coletiva da célula'},
                {
                  key: "risk",
                  label: "Diferença prevista",
                  numeric: true,
                  render: (row) =>
                    row.goal == null || row.estimated_capacity == null
                      ? "—"
                      : fmtNumber(
                          Math.max(
                            Number(row.goal) - Number(row.estimated_capacity),
                            0,
                          ),
                        ),
                },
                {
                  key: "issues",
                  label: "Confiança",
                  render: (row) => (
                    <div>
                      <PeopleStatus
                        status={row.coverage_complete && !data.goalError ? "validated" : "pending"}
                      >
                        {row.coverage_complete
                          ? data.goalError ? 'Modelo e escala conferidos; metas pendentes' : "Base completa"
                          : "Base insuficiente"}
                      </PeopleStatus>
                      {row.issues?.length > 0 && (
                        <details className="people-capacity-row-notes"><summary>Conferir {row.issues.length} referência(s)</summary><p className="mt-1 max-w-56 text-xs text-muted-foreground">
                          {row.issues
                            .map((item) =>
                              typeof item === "string" ? item : item.message,
                            )
                            .filter(Boolean)
                            .join("; ")}
                        </p></details>
                      )}
                    </div>
                  ),
                },
              ]}
              empty="Sem escala e modelo suficientes no período. Cadastre as referências e valide a fonte."
            />
          </PeoplePanel>
          <div className="people-model-preview">
            <PeoplePanel title="Modelos produtivos" description="Referências de produtividade e vigência" actions={<Button variant="ghost" size="sm" onClick={() => setTab('models')}>Ver modelos</Button>}>
              {(data.capacity_models || []).slice(0, 3).map(model => <article key={model.id}><strong>{model.name || model.cell_name || 'Modelo produtivo'}</strong><p>{model.unit || 'Unidade não informada'} · {model.valid_from ? civilDate(model.valid_from) : 'Vigência a conferir'}{model.valid_to ? ` a ${civilDate(model.valid_to)}` : ''}</p></article>)}
              {!data.capacity_models?.length && <p className="p-4 text-xs text-muted-foreground">Nenhum modelo neste setor.</p>}
            </PeoplePanel>
            <PeoplePanel title="Cenários de capacidade" description="Simulações preservam as referências oficiais" actions={<Button variant="ghost" size="sm" onClick={() => setTab('scenarios')}>Ver cenários</Button>}>
              {(data.scenarios || []).slice(0, 3).map(item => <article key={item.id}><strong>{item.name}</strong><p>{item.status === 'archived' ? 'Arquivado' : item.planning_active === false ? 'Fora do planejamento' : 'Disponível para simulação'}</p></article>)}
              {!data.scenarios?.length && <p className="p-4 text-xs text-muted-foreground">Nenhum cenário neste setor.</p>}
            </PeoplePanel>
          </div>
          <Notice
            title="Recomendações explicáveis"
            text="Competência ausente, equipe mínima, recurso e material podem impedir a produção. Uma autorização de acesso não comprova habilitação, e a mesma pessoa não fornece horas simultâneas a várias células."
          />
        </>
      )}
      {tab === "models" && (
        <>
        <PeopleTeamProductionGuide/>
        <PeoplePanel
          title="Modelos de capacidade"
          description="As taxas, curvas e limites precisam de vigência e validação responsável."
          actions={
            manageModels && (
              <Button
                variant="outline"
                className="people-button-outline"
                onClick={() => setEditor({ entity: "capacity_model" })}
              >
                <Plus className="size-4" />
                Novo modelo
              </Button>
            )
          }
        >
          <PeopleTable
            rows={data.capacity_models || []}
            columns={[
              {
                key: "cell_name",
                label: "Célula",
                render: (row) =>
                  row.cell_name ||
                  getWorkspaceContext()?.cells?.find(
                    (cell) => cell.id === row.cell_id,
                  )?.name ||
                  "Pendente",
              },
              { key: "shift", label: "Turno" },
              { key: "metric_unit", label: "Unidade" },
              {
                key: "model_type",
                label: "Modelo",
                render: (row) =>
                  row.model_type === "team_curve"
                    ? "Curva de equipe"
                    : "Taxa por hora de trabalho",
              },
              {
                key: "min_staff",
                label: "Equipe mínima",
                numeric: true,
                render: (row) => fmtNumber(row.min_staff),
              },
              {
                key: "nominal_capacity",
                label: "Nominal",
                numeric: true,
                render: (row) => fmtNumber(row.nominal_capacity),
              },
              {
                key: "valid_from",
                label: "Vigência",
                render: (row) =>
                  `${civilDate(row.valid_from)}${row.valid_until ? ` a ${civilDate(row.valid_until)}` : ""}`,
              },
              {
                key: "validation_status",
                label: "Validação",
                render: (row) => (
                  <PeopleStatus status={row.validation_status} />
                ),
              },
              ...(manageModels
                ? [
                    {
                      key: "actions",
                      label: "Ações",
                      render: (row) => (
                        <div className="people-row-actions"><Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setEditor({ entity: "capacity_model", record: row })
                          }
                        >
                          Editar modelo
                        </Button>{controls&&<Button size="sm" variant="outline" disabled={workspace.isSaving} onClick={()=>togglePlanning('capacity_model',row)}>{row.planning_active===false?'Ativar modelo':'Pausar modelo'}</Button>}<span className="text-xs">{row.planning_active===false?'Pausado no planejamento':'Ativo no planejamento'}</span></div>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        </PeoplePanel>
        </>
      )}
      {tab === "scenarios" && (
        <PeoplePanel
          title="Cenários salvos"
          description="Rascunhos mantêm autor, hipóteses e versões, preservando o cenário oficial."
        >
          <PeopleTable
            rows={data.scenarios || []}
            columns={[
              { key: "name", label: "Cenário" },
              { key: "justification", label: "Justificativa" },
              {
                key: "status",
                label: "Situação",
                render: (row) => (
                  <PeopleStatus status={row.status}>
                    {row.planning_active===false?'Pausado no planejamento':'Simulação em rascunho'}
                  </PeopleStatus>
                ),
              },
              {
                key: "results",
                label: "Resultado",
                render: (row) =>
                  row.results?.rows?.length
                    ? `${row.results.rows.length} linhas calculadas`
                    : "Base pendente / sem cálculo",
              },
              {
                key: "actions",
                label: "Ações",
                render: (row) => (
                  <div className="people-row-actions">
                    <Button
                      variant="outline"
                      onClick={() => {
                        setScenarioId(row.id);
                        setTab("coverage");
                      }}
                    >
                      Comparar com a base
                    </Button>
                    {manageScenarios && (
                      <Button
                        variant="ghost"
                        onClick={() =>
                          setEditor({ entity: "scenario", record: row })
                        }
                      >
                        Editar hipóteses
                      </Button>
                    )}
                    {manageScenarios&&controls&&<Button variant="outline" disabled={workspace.isSaving} onClick={()=>togglePlanning('scenario',row)}>{row.planning_active===false?'Ativar cenário':'Pausar cenário'}</Button>}
                  </div>
                ),
              },
            ]}
            empty="Nenhum cenário salvo. Simulações não alteram férias ou jornadas oficiais."
          />
        </PeoplePanel>
      )}
      {tab==='industrial'&&!filters.invalid&&!filters.sectorMismatch&&!workspace.error&&<>
        <PeopleIndustrialPlanningPanel workspace={workspace} filters={filters}/>
        <PeopleLsmSourcePanel enabled={data.permissions?.manage_hr_records===true} filters={filters}/>
      </>}
      {distributionRow&&<Dialog open onOpenChange={open=>!open&&setDistributionId(null)}><DialogContent className="max-w-xl"><DialogHeader><DialogTitle>Metas por pessoa · {distributionRow.cell}</DialogTitle><DialogDescription>Divisão da meta nativa entre os participantes com jornada disponível neste turno. Alterar a distribuição mantém a meta da célula e preserva a produção coletiva registrada.</DialogDescription></DialogHeader><p className="text-sm">Meta da célula: {fmtNumber(distributionRow.goal)}</p>{!distributionRow.goal_distribution_complete&&<Notice warning title="Distribuição ainda indisponível" text="Confirme as jornadas e os participantes. A falta de dados não corresponde a uma meta individual igual a zero."/>}<PeopleTable rows={(distributionRow.person_goals||[]).map(person=>({...person,id:person.employee_id}))} columns={[{key:'name',label:'Participante'},{key:'goal',label:'Meta planejada',render:person=>fmtNumber(person.goal)}]} empty="Sem participantes confirmados para distribuir a meta."/><Button variant="outline" onClick={()=>setDistributionId(null)}>Fechar</Button></DialogContent></Dialog>}
      </>}
      {editor && canEditPeopleEntity(data.permissions, editor.entity) && (
        <PeopleRecordEditor
          key={`${editor.entity}:${editor.record?.id || "new"}`}
          {...editor}
          workspace={workspace}
          filters={filters}
          onClose={() => setEditor(null)}
        />
      )}
    </PeoplePageShell>
  );
}


