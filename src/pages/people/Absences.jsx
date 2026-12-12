import "@/components/people/peopleVacationReferences.css";
import PeopleVacationReferenceFilters from "@/components/people/PeopleVacationReferenceFilters";
import PeopleAbsenteeism from '@/components/people/PeopleAbsenteeism';
import { useEffect, useMemo, useState } from "react";
import { buildPeopleAbsenteeism, selectPeopleAbsenceRows } from '@/lib/peopleAbsenteeism';
import { Clock3, Plus, Pencil, UserRound, BarChart3, Eye, FileText, MoreHorizontal } from "lucide-react";
import { Link } from 'react-router-dom';
import { absencePersonName, isManualReportAbsence, manualAbsenceReportLink } from '@/lib/manualReportAbsenceProjection';
import { Button } from "@/components/ui/button";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { LazyPeopleRecordEditor as PeopleRecordEditor } from "@/components/people/peopleLazy";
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
  instantLabel,
  personForEmployment,
  ABSENCE_LABELS,
  civilDate,
  fmtNumber,
} from "@/components/people/peoplePresentation";

export default function Absences() {
  return <PeopleScope component={AbsencePage} />;
}
function AbsencePage() {
  const filters = usePeopleFilters();
  const [showHours, setShowHours] = useState(true);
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
  const rows = filters.invalid ? [] : selectPeopleAbsenceRows(data, filters, { search, status });
  const metrics = useMemo(() => showHours && workspace.data && !filters.invalid ? buildPeopleAbsenteeism(workspace.data, filters, { search, status }) : null,
    [workspace.data, filters.from, filters.to, filters.query, filters.invalid, search, status, showHours]);
  // Atalho "Registrar ausência" (?novo=ausencia): abre o cadastro já com o colaborador do filtro.
  const requestedNew = new URLSearchParams(filters.query).get('novo') === 'ausencia';
  const loaded = !!workspace.data;
  useEffect(() => {
    if (!requestedNew || !loaded) return;
    if (manage) {
      const employment = filters.employee ? (data.employments || []).find(row => row.employee_id === filters.employee && !['terminated', 'cancelled'].includes(row.status)) : null;
      setEditor({ entity: 'absence', preset: employment ? { employment_id: employment.id } : {} });
    }
    filters.setFilters({ novo: '' });
  }, [requestedNew, loaded, manage]);
  const selectedId=new URLSearchParams(filters.query).get('absence');
  const selectedAbsence=selectedId?rows.find(row=>row.id===selectedId):null;
  return (
    <PeoplePageShell
      title={<><span className="people-reference-eyebrow" aria-hidden="true">GESTÃO DE PESSOAS E OPERAÇÃO</span>Ausências</>}
      description="Registre intervalos de indisponibilidade e acompanhe o retorno sem inferir faltas por ausência de leituras."
      className="people-absences-reference"
      icon={UserRound}
      filters={<PeopleVacationReferenceFilters filters={filters}>
        <select aria-label="Colaborador da ausência" className="people-field" value={filters.employee||''} onChange={event=>filters.setFilters({employee:event.target.value,operator:''})}><option value="">Todos os colaboradores</option>{[...(data.employees||[])].sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')).map(person=><option key={person.id} value={person.id}>{person.name}{person.corporate_id?` · ${person.corporate_id}`:''}</option>)}</select>
        <select aria-label="Situação da ausência" className="people-field" value={status} onChange={event=>setStatus(event.target.value)}><option value="">Todas as situações</option><option value="confirmed">Confirmadas</option><option value="open">Em aberto</option><option value="closed">Encerradas</option><option value="cancelled">Canceladas</option></select>
      </PeopleVacationReferenceFilters>}
      workspace={workspace}
      actions={
        manage && (
          <Button
            className="people-button"
            onClick={() => setEditor({ entity: "absence" })}
          >
            <Plus className="size-4" />
            Novo registro
          </Button>
        )
      }
    >
      <LegacyAbsenceNotice />

      <div className="people-absence-metrics">
        <PeopleStatCard
          label="Ocorrências cadastradas"
          icon={UserRound}
          value={workspace.data ? rows.length : null}
          hint="Nos filtros e na busca selecionados"
        />
        <PeopleStatCard
          label="Afastamentos em aberto"
          icon={Clock3}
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
        <section className="people-hours-panel"><header><h2><BarChart3 aria-hidden="true" />Calcular impacto em horas</h2><button type="button" role="switch" aria-label="Calcular impacto em horas" aria-checked={showHours} onClick={()=>setShowHours(value=>!value)} className="people-hours-switch"><span /></button></header><div className="people-hours-values"><div><p>Horas indisponíveis</p><strong>{fmtNumber(metrics?.totals?.absence_hours)} <small>h</small></strong><p>Soma do período selecionado.</p></div><div><p>Horas previstas na escala</p><strong>{fmtNumber(metrics?.totals?.scheduled_hours)} <small>h</small></strong><p>No período selecionado.</p></div></div>{!showHours&&<p className="people-hours-pending">Ative o cálculo para consultar as horas deste recorte.</p>}</section>
      </div>
      {metrics && <PeopleAbsenteeism metrics={metrics} />}
      {selectedId&&workspace.data&&<section className="people-absence-selected" aria-label="Ausência selecionada">{selectedAbsence?<><div><strong>{isManualReportAbsence(selectedAbsence)?absencePersonName(data,selectedAbsence):personForEmployment(data,selectedAbsence.employment_id,selectedAbsence.employee_id).name}</strong><p>{isManualReportAbsence(selectedAbsence)?'Relatório manual':'Registro de ausência'} · {isManualReportAbsence(selectedAbsence)?civilDate(selectedAbsence.started_on):instantLabel(selectedAbsence.starts_at)} · Revisão {selectedAbsence.revision}</p></div>{isManualReportAbsence(selectedAbsence)?<Link to={manualAbsenceReportLink(selectedAbsence)}>Abrir relatório de origem</Link>:manage&&<Button variant="outline" onClick={()=>setEditor({entity:'absence',record:selectedAbsence})}>Editar registro selecionado</Button>}</>:<p>O registro indicado não está disponível neste recorte autorizado. Confira o período e os filtros.</p>}</section>}
      <PeoplePanel
        title="Registros de ausência"
        description="A visão operacional omite subcategorias e informações médicas."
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
              key: 'source', label: 'Origem', render: row => isManualReportAbsence(row) ? <span><Link className="people-absence-origin" to={manualAbsenceReportLink(row)}><FileText aria-hidden="true" />Relatório manual</Link><span className="people-absence-source-details block text-xs text-muted-foreground">{row.cell_name} · {row.shift}{row.reported_hours != null ? ` · ${row.reported_hours} h informadas` : ''}</span></span> : 'Registro de ausência',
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
                    render: (row) => isManualReportAbsence(row) ? <div className="people-absence-actions"><Link aria-label="Abrir relatório de origem" title="Abrir relatório de origem" to={manualAbsenceReportLink(row)}><Eye aria-hidden="true" /><span className="sr-only">Abrir relatório de origem</span></Link><Popover><PopoverTrigger asChild><button type="button" className="people-absence-info-trigger" aria-label={'Mais informações de '+absencePersonName(data,row)}><MoreHorizontal aria-hidden="true" /></button></PopoverTrigger><PopoverContent align="end" side="top" collisionPadding={12} className="people-absence-info-popover" aria-label={'Informações de '+absencePersonName(data,row)}><p>Relatório manual · Revisão {row.revision}<br />{row.cell_name} · {row.shift}</p></PopoverContent></Popover></div> : (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          setEditor({ entity: "absence", record: row })
                        }
                      >
                        <Pencil className="size-4" /><span className="sr-only">Editar / encerrar</span>
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
          empty="Nenhuma ausência cadastrada no período. Falta de leitura não é prova de ausência."
        />
      </PeoplePanel>
      <details className="people-absence-method"><summary>Buscar colaborador e orientações</summary><label>Buscar colaborador<input className="people-field" aria-label="Buscar colaborador" placeholder="Nome ou matrícula" value={search} onChange={event=>setSearch(event.target.value)} /></label>
      <Notice
        methodology title="Intervalos e retorno"
        text="Relatórios manuais salvos aparecem nesta lista e são corrigidos no relatório de origem. O retorno encerra o afastamento a partir do dia informado. Horas parciais sem horário e nomes sem vínculo confirmado exigem conferência antes do cálculo de disponibilidade."
      />
      <Notice
        methodology title="Metodologia preservada"
        text="Férias não entram automaticamente no numerador de faltas. Sem jornada validada, as horas e a taxa de absenteísmo permanecem indisponíveis; não são convertidas em zero."
      />
      </details>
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
