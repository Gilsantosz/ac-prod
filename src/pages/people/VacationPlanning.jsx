import { useState } from "react";
import { LazyPeopleControlVacationEditor as PeopleControlVacationEditor } from '@/components/people/peopleLazy';
import { Umbrella, Plus, Pencil, Trash2, CalendarCheck, Share2 } from "lucide-react";
import { Link } from 'react-router-dom';
import { Button } from "@/components/ui/button";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import { usePeopleLsmSource, excludeLsmIntention } from "@/hooks/usePeopleLsmSource";
import PeopleDeleteDialog from "@/components/people/PeopleDeleteDialog";
import { LazyPeopleRecordEditor as PeopleRecordEditor, LazyPeopleTransitionDialog as PeopleTransitionDialog, LazyPeopleVacationWorkflowEditor as PeopleVacationWorkflowEditor, LazyPeopleVacationShare as PeopleVacationShare } from "@/components/people/peopleLazy";
import { isImportedVacationSchedule } from '@/lib/vacationSchedule';
import {
  PeopleScope,
  PeoplePageShell,
  PeopleFilters,
  PeoplePanel,
  PeopleTable,
  PeopleStatus,
  Notice,
  usePeopleFilters,
} from "@/components/people/PeopleShared";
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
  const [editor, setEditor] = useState(null);
  const [controlEditor, setControlEditor] = useState(null);
  const [vacationEditor, setVacationEditor] = useState(null);
  const [savedMessage, setSavedMessage] = useState('');
  const [sharing, setSharing] = useState(null);
  const [sourceExpanded, setSourceExpanded] = useState(false);
  const workspace = usePeopleWorkspace({
    from: filters.from,
    to: filters.to,
    cell: filters.cells,
    shift: filters.shifts,
    capacity: false, goals: false, detail: !!editor || !!vacationEditor || new URLSearchParams(filters.query).get('tab') === 'periods',
    enabled: !filters.invalid && !filters.sectorMismatch,
  });
  const data = workspace.data || {};
  const [search, setSearch] = useState("");
  const requestedTab = new URLSearchParams(filters.query).get("tab");
  const tab = ["planning", "requests", "approved", "history", "periods"].includes(requestedTab) ? requestedTab : "approved";
  const setTab = (value) => filters.setFilter("tab", value);
  const [transition, setTransition] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const manage = data.permissions?.manage_hr_records === true;
  const controlManage = manage || data.permissions?.manage_schedules === true;
  const lsm = usePeopleLsmSource(sourceExpanded && manage && !filters.invalid && !filters.sectorMismatch);
  const undated = (lsm.data?.data?.plans || []).filter(p => !p.start_date && !lsm.data?.excluded_intentions?.includes(p.key) && !data.vacations?.some(v => v.source === `LSM intention/${p.key}`));
  const canApprove = manage && data.permissions?.approve_vacations === true;
  const official = canApprove && data.config?.official_approvals_enabled === true;
  const beginVacation = (value = {}) => { setSavedMessage(''); setVacationEditor(value); };
  const savedSchedule = row => {
    const history = row.end_date < civilToday() || ['completed', 'cancelled', 'rejected'].includes(row.status);
    filters.setFilters({ tab: history ? 'history' : row.control_confirmed || ['approved', 'in_progress'].includes(row.status) ? 'approved' : 'planning', ...(row.start_date < filters.from || row.end_date > filters.to ? { year: '', from: row.start_date, to: row.end_date } : {}) });
    setSavedMessage(row.control_confirmed ? 'Agendamento salvo na equipe. A formalização de RH é acompanhada separadamente.' : 'Planejamento salvo para revisão.');
  };
  const found = (row) =>
    personForEmployment(data, row.employment_id, row.employee_id)
      .name.toLowerCase()
      .includes(search.toLowerCase()) &&
    employmentMatches(data, row.employment_id, filters, { employee_id: row.employee_id });
  const statusForTab = {
    planning: ["draft", "requested", "in_review", "under_review"],
    requests: ["requested", "in_review", "under_review"],
    approved: ["approved", "in_progress"],
    history: ["completed", "rejected", "cancelled"],
  };
  const rows = (data.vacations || []).filter(
    (row) =>
      found(row) &&
      row.start_date <= filters.to &&
      row.end_date >= filters.from &&
      (tab === 'approved' ? (!['cancelled', 'rejected'].includes(row.status) && (row.control_confirmed && row.end_date >= civilToday() || ['approved', 'in_progress'].includes(row.status)))
        : tab === 'history' ? (row.control_confirmed && row.end_date < civilToday() || statusForTab.history.includes(row.status))
        : (statusForTab[tab] || []).includes(row.status) && !row.control_confirmed),
  );
  const periods = (data.vacation_periods || []).filter(found);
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
      title="Férias e planejamento"
      description="Agende com início e dias, acompanhe a equipe e compartilhe o calendário."
      icon={Umbrella}
      workspace={workspace}
      actions={
        controlManage && (
          <Button
            className="people-button"
            onClick={() => { setSavedMessage(''); setControlEditor({ defaultConfirmed: true }); }}
          >
            <CalendarCheck className="size-4" />
            Agendar férias
          </Button>
        )
      }
    >
      <PeopleFilters
        planning
        filters={filters}
        cells={getWorkspaceContext()?.cells || []}
        search={search}
        onSearch={setSearch}
      />
      {savedMessage && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{savedMessage}</p>}
      <div role="tablist" aria-label="Férias" className="people-tabs">
        {[
          ["planning", "Planejamentos e simulações"],
          ["approved", "Lançadas e previstas na equipe"],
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
      </div>
      {manage && !official && <details className="rounded-xl border p-3 text-sm"><summary className="cursor-pointer">Formalização de RH pendente · não impede salvar agendamentos</summary><p className="mt-2 text-muted-foreground">A concessão legal exige vínculo, saldo, calendário e documentos validados pelo RH.</p><Link to="/pessoas-capacidade?tab=references" className="mt-2 inline-block underline">Abrir referências de RH</Link></details>}
      <details className="rounded-xl border p-3"><summary className="cursor-pointer text-sm font-semibold">Referências e registros anteriores</summary><div className="mt-2 flex flex-wrap gap-2">{manage && <><Button variant="ghost" onClick={() => beginVacation()}>Simulação e revisão de RH</Button><Button variant="ghost" onClick={() => setTab('periods')}>Períodos aquisitivos</Button><Button variant="ghost" onClick={() => setTab('requests')}>Solicitações anteriores</Button><Button variant="ghost" onClick={() => setSourceExpanded(value => !value)}>{sourceExpanded ? 'Ocultar planos sem data' : 'Consultar planos sem data'}</Button></>}{controlManage && <Button variant="ghost" onClick={() => setControlEditor({})}>Registrar apenas previsão de cobertura</Button>}</div></details>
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
      {tab === "periods" ? (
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
              {
                key: "person",
                label: "Colaborador",
                render: (row) =>
                  personForEmployment(data, row.employment_id, row.employee_id)
                    .name,
              },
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
          title={
            {
              planning: "Planejamentos de férias",
              requests: "Solicitações em análise",
              approved: "Férias lançadas e previsões de cobertura",
              history: "Histórico de férias",
            }[tab]
          }
          description="As datas apresentadas incluem o último dia de gozo. O retorno depende do próximo horário autorizado na escala."
        >
          <PeopleTable
            rows={rows}
            columns={[
              {
                key: "person",
                label: "Colaborador",
                render: (row) =>
                  personForEmployment(data, row.employment_id, row.employee_id)
                    .name,
              },
              {
                key: "start_date",
                label: "Início",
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
                render: (row) => <div>{fmtNumber(vacationDays(row))}<span className="block text-xs text-muted-foreground">{Number(row.abono_days) > 0 ? `Venda: ${fmtNumber(row.abono_days)} dias` : 'Sem venda de dias'}</span></div>,
              },
              {
                key: "status",
                label: "Situação",
                render: (row) => isImportedVacationSchedule(row)
                  ? <div><PeopleStatus status="confirmed">Agendamento importado</PeopleStatus><span className="block text-xs text-amber-700">Conferência de RH pendente</span></div>
                  : ['approved', 'in_progress', 'completed'].includes(row.status)
                  ? <PeopleStatus status={row.status} />
                  : row.control_confirmed ? <PeopleStatus status="confirmed">Agendado na equipe · RH pendente</PeopleStatus> : <PeopleStatus status={row.status} />,
              },
              { key: "revision", label: "Revisão", numeric: true },
              ...(controlManage
                ? [
                    {
                      key: "actions",
                      label: "Ações",
                      render: (row) => (
                        <div className="people-row-actions">
                          {manage && row.status === 'draft' && !row.control_confirmed && <Button variant="ghost" className="text-destructive" onClick={() => setDeleting(row)}><Trash2 className="mr-1 size-3.5" />Excluir planejamento</Button>}
                          {!['cancelled', 'rejected'].includes(row.status) && (manage || !['approved', 'in_progress', 'completed'].includes(row.status)) && (
                            <Button
                              variant="ghost"
                              onClick={() =>
                                ['approved', 'in_progress', 'completed'].includes(row.status) && !isImportedVacationSchedule(row) ? beginVacation({ record: row }) : setControlEditor({ record: row })
                              }
                            >
                              <Pencil className="mr-1 size-3.5" />
                              {['approved', 'in_progress', 'completed'].includes(row.status) && !isImportedVacationSchedule(row) ? 'Editar lançamento' : 'Editar agendamento'}
                            </Button>
                          )}
                          {manage && ['draft', 'requested', 'in_review', 'under_review'].includes(row.status) && <Button variant="outline" onClick={() => beginVacation({ record: row, prepare: true })}><CalendarCheck className="mr-1 size-3.5" />Lançar férias definitivas</Button>}
                          <Button variant="ghost" onClick={() => setSharing({ id: row.id, revision: row.revision, name: personForEmployment(data, row.employment_id, row.employee_id).name, start: row.start_date, end: row.end_date, label: ['cancelled', 'rejected'].includes(row.status) ? 'Agendamento cancelado' : row.control_confirmed || ['approved', 'in_progress', 'completed'].includes(row.status) ? 'Agendamento de férias' : 'Planejamento de férias' })}><Share2 className="mr-1 size-3.5" />Compartilhar calendário</Button>
                          {manage && transitionOptions(row).length > 0 && (
                            <Button
                              variant="outline"
                              onClick={() => setTransition(row)}
                            >
                              Alterar situação
                            </Button>
                          )}
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
            empty="Nenhum período de férias nesta situação e nos filtros selecionados."
          />
        </PeoplePanel>
      )}
      {controlEditor && controlManage && <PeopleControlVacationEditor workspace={workspace} {...controlEditor} onSaved={savedSchedule} onClose={() => setControlEditor(null)} />}
      {sharing && <PeopleVacationShare schedule={sharing} onClose={() => setSharing(null)} />}
      {vacationEditor && (workspace.isLoading || data.control_mode ? <p role="status">Carregando referências e saldos para o planejamento…</p> : manage && <PeopleVacationWorkflowEditor key={vacationEditor.record?.id || 'new'} {...vacationEditor} record={data.vacations?.find(row => row.id === vacationEditor.record?.id) || vacationEditor.record} workspace={workspace} filters={filters} onClose={() => setVacationEditor(null)} onSaved={row => { const counted = ['approved', 'in_progress', 'completed'].includes(row.status); filters.setFilters({ tab: counted ? 'approved' : 'planning', ...(row.start_date < filters.from || row.end_date > filters.to ? { year: '', from: row.start_date, to: row.end_date } : {}) }); setSavedMessage(counted ? 'Férias lançadas: operação confirmada e revalidada pelo servidor.' : 'Planejamento salvo. As férias ainda não foram concedidas definitivamente.'); }} />)}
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


