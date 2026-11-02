import { useState } from "react";
import { Clock3, Plus, Pencil } from "lucide-react";
import { Link } from 'react-router-dom';
import { absencePersonName, isManualReportAbsence, manualAbsenceReportLink } from '@/lib/manualReportAbsenceProjection';
import { Button } from "@/components/ui/button";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import { LazyPeopleRecordEditor as PeopleRecordEditor } from "@/components/people/peopleLazy";
import {
  PeopleScope,
  PeoplePageShell,
  PeopleFilters,
  PeoplePanel,
  PeopleTable,
  PeopleStatus,
  PeopleStatCard,
  Notice,
  usePeopleFilters,
} from "@/components/people/PeopleShared";
import {
  instantLabel,
  personForEmployment,
  ABSENCE_LABELS,
  employmentMatches,
  localInstantInput,
  civilDate,
  fmtNumber,
  rowMatches,
} from "@/components/people/peoplePresentation";

export default function Absences() {
  return <PeopleScope component={AbsencePage} />;
}
function AbsencePage() {
  const filters = usePeopleFilters();
  const [showHours, setShowHours] = useState(false);
  const [editor, setEditor] = useState(null);
  const workspace = usePeopleWorkspace({
    from: filters.from,
    to: filters.to,
    cell: filters.cells,
    shift: filters.shifts,
    capacity: showHours, goals: false, detail: showHours || !!editor,
    enabled: !filters.invalid && !filters.sectorMismatch,
  });
  const data = workspace.data || {};
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const manage = data.permissions?.manage_hr_records === true;
  const rows = (data.absences || []).filter(
    (row) =>
      (isManualReportAbsence(row) ? absencePersonName(data, row) : personForEmployment(data, row.employment_id, row.employee_id).name).toLowerCase()
        .includes(search.toLowerCase()) &&
      (isManualReportAbsence(row) ? rowMatches(row, filters) && (!filters.employee || row.employee_id === filters.employee) && (!filters.operator || data.employees?.some(person => person.id === row.employee_id && person.operator_id === filters.operator)) : employmentMatches(data, row.employment_id, filters, { employee_id: row.employee_id })) &&
      localInstantInput(row.starts_at).slice(0, 10) <= filters.to &&
      (!row.ends_at ||
        (isManualReportAbsence(row) ? row.ended_on > filters.from : localInstantInput(row.ends_at).slice(0, 10) >= filters.from)) &&
      (!status || (status === 'open' ? !row.ends_at && row.status !== 'cancelled' : row.status === status)),
  );
  return (
    <PeoplePageShell
      title="Ausências"
      description="Registre intervalos de indisponibilidade e acompanhe o retorno sem inferir faltas por ausência de leituras."
      icon={Clock3}
      filters={<PeopleFilters
        filters={filters}
        cells={getWorkspaceContext()?.cells || []}
        search={search}
        onSearch={setSearch}
      />}
      workspace={workspace}
      actions={
        manage && (
          <Button
            className="people-button"
            onClick={() => setEditor({ entity: "absence" })}
          >
            <Plus className="size-4" />
            Registrar ausência
          </Button>
        )
      }
    >

      <div className="people-absence-metrics">
        <PeopleStatCard
          label="Ocorrências cadastradas"
          value={workspace.data ? rows.length : null}
          hint="Nos filtros e na busca selecionados"
        />
        <PeopleStatCard
          label="Afastamentos em aberto"
          value={
            manage
              ? rows.filter(
                  (row) =>
                    row.type === "afastamento" &&
                    !row.ends_at &&
                    row.status !== "cancelled",
                ).length
              : null
          }
          hint="Sem alta presumida"
        />
        <section className="people-hours-panel"><header><h2>Impacto em horas</h2><Button size="sm" variant="outline" onClick={() => setShowHours(value => !value)} aria-pressed={showHours}>{showHours ? 'Ocultar impacto em horas' : 'Calcular impacto em horas'}</Button></header><div className="people-hours-values"><div><p>Horas indisponíveis</p><strong>{fmtNumber(data.capacity?.totals?.absence_hours)} <small>h</small></strong><p>União dos intervalos sobre a jornada</p></div><div><p>Horas previstas na escala</p><strong>{fmtNumber(data.capacity?.totals?.scheduled_hours)} <small>h</small></strong><p>Base do período consultado</p></div></div>{!showHours && <p className="mt-2 text-[10px] text-muted-foreground">Ative o cálculo para consultar as horas deste recorte.</p>}</section>
      </div>
      <Notice
        title="Intervalos e retorno"
        text="Relatórios manuais salvos aparecem nesta lista e são corrigidos no relatório de origem. O retorno encerra o afastamento a partir do dia informado. Horas parciais sem horário e nomes sem vínculo confirmado exigem conferência antes do cálculo de disponibilidade."
      />
      <PeoplePanel
        title="Registros de ausência"
        description="A visão operacional omite subcategorias e informações médicas."
        actions={
          <div className="flex flex-wrap gap-2">
          <select aria-label="Colaborador da ausência" className="people-field max-w-56" value={filters.employee || ''} onChange={event => filters.setFilters({ employee: event.target.value, operator: '' })}>
            <option value="">Todos os colaboradores</option>
            {[...(data.employees || [])].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')).map(person => <option key={person.id} value={person.id}>{person.name}{person.corporate_id ? ` · ${person.corporate_id}` : ''}</option>)}
          </select>
          <select
            aria-label="Situação da ausência"
            className="people-field max-w-44"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">Todas as situações</option>
            <option value="confirmed">Confirmadas</option>
            <option value="open">Em aberto</option>
            <option value="closed">Encerradas</option>
            <option value="cancelled">Canceladas</option>
          </select>
          </div>
        }
      >
        <PeopleTable
          rows={rows}
          columns={[
            {
              key: "person",
              label: "Colaborador",
              render: (row) => isManualReportAbsence(row) ? <span>{absencePersonName(data, row)}{row.identity_status === 'pending' && <span className="block text-xs text-muted-foreground">Vínculo a conferir no relatório</span>}</span> : personForEmployment(data, row.employment_id, row.employee_id).name,
            },
            {
              key: 'source', label: 'Origem', render: row => isManualReportAbsence(row) ? <span>Relatório manual<span className="block text-xs text-muted-foreground">{row.cell_name} · {row.shift}{row.reported_hours != null ? ` · ${row.reported_hours} h informadas` : ''}</span></span> : 'Cadastro de ausências',
            },
            {
              key: "type",
              label: "Categoria",
              render: (row) =>
                manage
                  ? ABSENCE_LABELS[row.type] || "Indisponibilidade"
                  : "Indisponibilidade",
            },
            {
              key: "starts_at",
              label: "Início",
              render: (row) => isManualReportAbsence(row) ? civilDate(row.started_on) : instantLabel(row.starts_at),
            },
            {
              key: "ends_at",
              label: "Fim",
              render: (row) =>
                isManualReportAbsence(row) && row.ends_at ? (
                  row.type === 'afastamento' ? `Retorno em ${civilDate(row.ended_on)}` : `Dia produtivo ${civilDate(row.started_on)}`
                ) : row.ends_at ? (
                  instantLabel(row.ends_at)
                ) : (
                  <PeopleStatus status="open">Em aberto</PeopleStatus>
                ),
            },
            {
              key: "expected_return_at",
              label: "Retorno previsto",
              render: (row) => instantLabel(row.expected_return_at),
            },
            {
              key: "actual_return_at",
              label: "Retorno confirmado",
              render: (row) => instantLabel(row.actual_return_at),
            },
            {
              key: "status",
              label: "Situação",
              render: (row) => <PeopleStatus status={row.status} />,
            },
            ...(manage
              ? [
                  {
                    key: "actions",
                    label: "Ações",
                    render: (row) => isManualReportAbsence(row) ? <Link className="text-sm font-semibold text-primary underline" to={manualAbsenceReportLink(row)}>Abrir relatório de origem</Link> : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setEditor({ entity: "absence", record: row })
                        }
                      >
                        <Pencil className="mr-1 size-3.5" />
                        Editar / encerrar
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
          empty="Nenhuma ausência cadastrada no período. Falta de leitura não é prova de ausência."
        />
      </PeoplePanel>
      <Notice
        title="Metodologia preservada"
        text="Férias não entram automaticamente no numerador de faltas. Sem jornada validada, as horas e a taxa de absenteísmo permanecem indisponíveis; não são convertidas em zero."
      />
      {editor && manage && (
        <PeopleRecordEditor
          key={editor.record?.id || "new"}
          {...editor}
          workspace={workspace}
          onClose={() => setEditor(null)}
        />
      )}
    </PeoplePageShell>
  );
}
