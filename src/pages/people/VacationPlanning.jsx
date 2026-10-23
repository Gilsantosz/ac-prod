import { useState } from "react";
import { LazyPeopleControlVacationEditor as PeopleControlVacationEditor } from '@/components/people/peopleLazy';
import { Umbrella, Plus, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import { usePeopleLsmSource, excludeLsmIntention } from "@/hooks/usePeopleLsmSource";
import PeopleDeleteDialog from "@/components/people/PeopleDeleteDialog";
import { LazyPeopleRecordEditor as PeopleRecordEditor, LazyPeopleTransitionDialog as PeopleTransitionDialog } from "@/components/people/peopleLazy";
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
  const filters = usePeopleFilters();
  const [editor, setEditor] = useState(null);
  const [controlEditor, setControlEditor] = useState(null);
  const [sourceExpanded, setSourceExpanded] = useState(false);
  const workspace = usePeopleWorkspace({
    from: filters.from,
    to: filters.to,
    cell: filters.cells,
    shift: filters.shifts,
    capacity: false, goals: false, detail: !!editor || new URLSearchParams(filters.query).get('tab') === 'periods',
    enabled: !filters.invalid && !filters.sectorMismatch,
  });
  const data = workspace.data || {};
  const [search, setSearch] = useState("");
  const requestedTab = new URLSearchParams(filters.query).get("tab");
  const tab = ["planning", "requests", "approved", "history", "periods"].includes(requestedTab) ? requestedTab : "planning";
  const setTab = (value) => filters.setFilter("tab", value);
  const [transition, setTransition] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const manage = data.permissions?.manage_hr_records === true;
  const controlManage = manage || data.permissions?.manage_schedules === true;
  const lsm = usePeopleLsmSource(sourceExpanded && manage && !filters.invalid && !filters.sectorMismatch);
  const undated = (lsm.data?.data?.plans || []).filter(p => !p.start_date && !lsm.data?.excluded_intentions?.includes(p.key) && !data.vacations?.some(v => v.source === `LSM intention/${p.key}`));
  const official = false;
  const found = (row) =>
    personForEmployment(data, row.employment_id, row.employee_id)
      .name.toLowerCase()
      .includes(search.toLowerCase()) &&
    employmentMatches(data, row.employment_id, filters, { employee_id: row.employee_id });
  const statusForTab = {
    planning: ["draft"],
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
      official &&
      ["requested", "in_review", "under_review"].includes(row.status)
    )
      options.push(["approved", "Aprovar oficialmente"]);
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
      description="Registre períodos de férias e acompanhe o impacto na equipe e na produção."
      icon={Umbrella}
      workspace={workspace}
      actions={
        controlManage && (
          <Button
            className="people-button"
            onClick={() => setControlEditor({})}
          >
            <Plus className="size-4" />
            Registrar férias
          </Button>
        )
      }
    >
      <PeopleFilters
        filters={filters}
        cells={getWorkspaceContext()?.cells || []}
        search={search}
        onSearch={setSearch}
      />
      <div role="tablist" aria-label="Férias" className="people-tabs">
        {[
          ["planning", "Planejamento"],
          ["approved", "Confirmadas na equipe"],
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
      <details className="rounded-xl border p-3"><summary className="cursor-pointer text-sm font-semibold">Referências e registros anteriores</summary><div className="mt-2 flex flex-wrap gap-2">{manage && <><Button variant="ghost" onClick={() => setTab('periods')}>Períodos aquisitivos</Button><Button variant="ghost" onClick={() => setTab('requests')}>Solicitações anteriores</Button><Button variant="ghost" onClick={() => setSourceExpanded(value => !value)}>{sourceExpanded ? 'Ocultar planos sem data' : 'Consultar planos sem data'}</Button></>}</div></details>
      {tab === 'planning' && manage && undated.map(plan => {
        const person = data.employees?.find(e => e.corporate_id === plan.corporate_id);
        const employment = data.employments?.find(e => e.employee_id === person?.id);
        const period = data.vacation_periods?.find(p => p.employment_id === employment?.id && p.acquisition_start === plan.acquisition_start);
        if (!person || !employment) return null;
        return <Notice key={plan.key} warning title={`Planejamento sem data · ${person.name}`} text={`${plan.days ?? 'Não informado'} dias na origem. Informe a data para incluir este planejamento no calendário e nos gráficos.`}>
          <Button className="mt-2" onClick={() => setEditor({entity:'vacation',preset:{employment_id:employment.id,period_id:period?.id || '',source:`LSM intention/${plan.key}`}})}>Definir datas de férias</Button>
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
              planning: "Férias planejadas",
              requests: "Solicitações em análise",
              approved: "Férias confirmadas na equipe",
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
                render: (row) => fmtNumber(vacationDays(row)),
              },
              {
                key: "status",
                label: "Situação",
                render: (row) => row.control_confirmed ? <PeopleStatus status="confirmed">Confirmadas na equipe</PeopleStatus> : <PeopleStatus status={row.status} />,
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
                          {[
                            "draft",
                            "requested",
                            "in_review",
                            "under_review",
                          ].includes(row.status) && (
                            <Button
                              variant="ghost"
                              onClick={() =>
                                setControlEditor({ record: row })
                              }
                            >
                              <Pencil className="mr-1 size-3.5" />
                              Editar
                            </Button>
                          )}
                          {manage && !row.control_confirmed && transitionOptions(row).length > 0 && (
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
      {controlEditor && controlManage && <PeopleControlVacationEditor workspace={workspace} record={controlEditor.record} onClose={() => setControlEditor(null)} />}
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
