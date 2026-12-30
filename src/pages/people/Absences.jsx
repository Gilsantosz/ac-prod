import "@/components/people/peopleVacationReferences.css";
import "@/components/people/peopleAbsences.css";
import PeopleVacationReferenceFilters from "@/components/people/PeopleVacationReferenceFilters";
import PeopleAbsenceCalendar, { absenceTouchesDay } from "@/components/people/PeopleAbsenceCalendar";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildPeopleAbsenteeism, selectPeopleAbsenceRows } from '@/lib/peopleAbsenteeism';
import { Clock3, Plus, Pencil, UserRound, Users, Percent, Eye, FileText, MoreHorizontal, CalendarPlus, Search, Undo2, CalendarClock, Palmtree, Info, FolderUp, FileClock, Loader2, X } from "lucide-react";
import { Link } from 'react-router-dom';
import { canUserViewRoute } from '@/config/appRoutes';
import { absencePersonName, isManualReportAbsence, manualAbsenceReportLink } from '@/lib/manualReportAbsenceProjection';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { manualLeaveReturnIssue, saveManualLeaveReturn } from "@/lib/manualLeaveReturnService";
import { usePeopleWorkspace } from "@/hooks/usePeopleWorkspace";
import { LazyPeopleRecordEditor as PeopleRecordEditor, LazyPeopleSchedulePeriodDialog as PeopleSchedulePeriodDialog, LazyTimecardPanel as TimecardPanel } from "@/components/people/peopleLazy";
import { useTimecardImport } from "@/components/people/timecard/useTimecardImport";
import { filesFromDataTransfer } from "@/lib/timecard/timecardDrop";
import { getWorkspaceContext } from "@/lib/sectorWorkspaceRuntime.mjs";
import {
  PeopleScope,
  PeoplePageShell,
  PeoplePanel,
  PeopleTable,
  PeopleStatus,
  Notice,
  usePeopleFilters,
  usePeopleModuleLink,
} from "@/components/people/PeopleShared";
import LegacyAbsenceNotice from "@/components/people/capacity/LegacyAbsenceNotice";
import {
  instantLabel,
  personForEmployment,
  absenceLabel,
  isTimeBankAbsence,
  timeBankHoursLabel,
  civilDate,
  civilToday,
  fmtNumber,
} from "@/components/people/peoplePresentation";

const COUNTED_STATUSES = ['confirmed', 'closed', 'approved', 'in_progress', 'completed'];
const TYPE_FILTERS = [['', 'Todos'], ['falta', 'Faltas'], ['falta_parcial', 'Faltas parciais'], ['afastamento', 'Afastamentos'], ['banco_horas', 'Banco de horas']];
// Cada registro num filtro só: a falta paga com o banco de horas sai de "Faltas" e entra em "Banco de horas".
const kindOf = row => (isTimeBankAbsence(row) ? 'banco_horas' : row.type);
const initials = name => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toLocaleUpperCase('pt-BR') || '?';

/** Card de indicador no padrão das outras páginas do LeoFlow: ícone colorido à esquerda. */
function AbsenceKpi({ label, value, unit, hint, icon: Icon, tone, badge, compact = false, onClick, active = false, action = '' }) {
  // Com onClick o card vira atalho: filtra ou leva direto à informação que ele mostra.
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag className={`people-kpi people-absence-kpi${compact ? ' is-compact' : ''}${onClick ? ' is-action' : ''}`} data-tone={tone}
      {...(onClick ? { type: 'button', onClick, 'aria-pressed': active, title: action || undefined } : {})}>
      <span className="people-absence-kpi-icon" aria-hidden="true"><Icon /></span>
      <div className="min-w-0 flex-1">
        <div className="people-absence-kpi-head">
          <p className="people-kpi-label">{label}</p>
          {badge}
        </div>
        <strong className={value == null ? 'is-empty' : ''}>
          {fmtNumber(value)}
          {unit && value != null && <span>{unit}</span>}
        </strong>
        <small>{hint}</small>
      </div>
    </Tag>
  );
}

const ABSENCE_PRESET_TYPES = ['falta', 'falta_parcial', 'afastamento'];
/** Cadastro pré-preenchido: dia inteiro (00h às 00h do dia seguinte) e tipo válido; o resto o usuário confere. */
export function absencePreset({ employmentId, day, type } = {}) {
  const preset = {};
  if (employmentId) preset.employment_id = employmentId;
  if (ABSENCE_PRESET_TYPES.includes(type)) preset.type = type;
  if (/^\d{4}-\d{2}-\d{2}$/.test(day || '')) {
    preset.starts_at = `${day}T00:00`;
    if (preset.type !== 'afastamento') {
      const next = new Date(`${day}T12:00:00Z`);
      next.setUTCDate(next.getUTCDate() + 1);
      preset.ends_at = `${next.toISOString().slice(0, 10)}T00:00`;
    }
  }
  return preset;
}

export default function Absences() {
  return <PeopleScope component={AbsencePage} />;
}
function AbsencePage() {
  const filters = usePeopleFilters();
  const [showHours, setShowHours] = useState(true);
  const [editor, setEditor] = useState(null);
  // Afastamento lançado pelo relatório manual: o retorno é informado aqui, sem abrir o relatório.
  const [leaveReturn, setLeaveReturn] = useState(null);
  const [savingReturn, setSavingReturn] = useState(false);
  const [schedulePeriod, setSchedulePeriod] = useState(false);
  const folderInput = useRef(null);
  const filesInput = useRef(null);
  const workspace = usePeopleWorkspace({
    from: filters.from,
    to: filters.to,
    cell: filters.cells,
    shift: filters.shifts,
    capacity: showHours, goals: false, detail: showHours || !!editor,
    enabled: !filters.invalid && !filters.sectorMismatch,
  });
  const data = workspace.data || {};
  // Cartão de ponto: a pasta de PDFs é lida no navegador; a aba fica na URL (?vista=ponto).
  const sectorId = getWorkspaceContext()?.id || '';
  // Quem pode registrar ausências salva as cargas no sistema e consulta o histórico do setor.
  const canSaveTimecard = !!workspace.data && (workspace.data.permissions?.manage_hr_records === true || workspace.data.permissions?.manage_schedules === true);
  const timecard = useTimecardImport(workspace.user?.id ? `${workspace.user.id}:${sectorId}` : null, { persist: canSaveTimecard });
  const view = new URLSearchParams(filters.query).get('vista') === 'ponto' ? 'ponto' : 'registros';
  const setView = next => filters.setFilters({ vista: next === 'ponto' ? 'ponto' : '' });
  const loadTimecard = fileList => { const files = Array.from(fileList || []); if (!files.length) return; setView('ponto'); timecard.load(files); };
  const pickFolder = () => folderInput.current?.click();
  const pickFiles = () => filesInput.current?.click();
  const dropTimecard = dataTransfer => { filesFromDataTransfer(dataTransfer).then(loadTimecard).catch(() => {}); };
  const timecardPeople = timecard.result?.cards?.length || 0;
  const linkTo = usePeopleModuleLink({ from: workspace.data?.from, to: workspace.data?.to });
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  // Filtros dos atalhos: dia clicado no calendário, afastamentos em aberto e a lista por colaborador.
  const [dayFilter, setDayFilter] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [showPeople, setShowPeople] = useState(false);
  const manage = data.permissions?.manage_hr_records === true;
  const permissions = data.permissions || {};
  const canPlanVacation = (permissions.manage_hr_records || permissions.manage_vacations || permissions.manage_schedules) === true && (!workspace.user || canUserViewRoute(workspace.user, '/ferias'));
  const rows = filters.invalid ? [] : selectPeopleAbsenceRows(data, filters, { search, status });
  const isOpenLeave = row => row.type === "afastamento" && !row.ends_at && row.status !== "cancelled";
  const tableRows = rows.filter(row => (!manage || !typeFilter || kindOf(row) === typeFilter)
    && (!dayFilter || absenceTouchesDay(row, dayFilter)) && (!openOnly || isOpenLeave(row)));
  const metrics = useMemo(() => showHours && workspace.data && !filters.invalid ? buildPeopleAbsenteeism(workspace.data, filters, { search, status }) : null,
    [workspace.data, filters.from, filters.to, filters.query, filters.invalid, search, status, showHours]);
  const personOf = row => isManualReportAbsence(row) ? row.employee_id || `manual:${row.reported_name}` : row.employee_id || data.employments?.find(item => item.id === row.employment_id)?.employee_id;
  const counted = rows.filter(row => COUNTED_STATUSES.includes(row.status));
  const affected = metrics ? metrics.affected : new Set(counted.map(personOf).filter(Boolean)).size;
  const openLeaves = manage ? rows.filter(isOpenLeave).length : null;
  const nameOf = row => isManualReportAbsence(row) ? absencePersonName(data, row) : personForEmployment(data, row.employment_id, row.employee_id).name;
  const isUnlisted = row => { const person = (data.employees || []).find(item => item.id === (row.employee_id || personOf(row))); return person?.source === 'absence_entry' && !person.operator_id; };
  // Atalho "Registrar ausência" (?novo=ausencia): abre o cadastro já com o colaborador do filtro. A página Capacidade
  // manda o operador, o dia (?dia=AAAA-MM-DD) e o tipo (?tipo=falta|falta_parcial|afastamento) do calendário.
  const newParams = new URLSearchParams(filters.query);
  const requestedNew = newParams.get('novo') === 'ausencia';
  const loaded = !!workspace.data;
  // Pessoa vinda da Capacidade que não está entre os colaboradores que este usuário acompanha aqui.
  const operatorOutsideTeam = loaded && !!filters.operator && !filters.employee && !(data.employees || []).some(row => row.operator_id === filters.operator);
  // Dia e tipo pedidos pela Capacidade, guardados para "Lançar assim mesmo" (a URL é limpa em seguida).
  const [outsidePreset, setOutsidePreset] = useState({});
  useEffect(() => {
    if (!requestedNew || !loaded) return;
    setOutsidePreset({ day: newParams.get('dia'), type: newParams.get('tipo') });
    if (manage && !operatorOutsideTeam) {
      const employeeId = filters.employee || (filters.operator && (data.employees || []).find(row => row.operator_id === filters.operator)?.id);
      const employment = employeeId ? (data.employments || []).find(row => row.employee_id === employeeId && !['terminated', 'cancelled'].includes(row.status)) : null;
      const person = employeeId && !employment ? (data.employees || []).find(row => row.id === employeeId) : null;
      setEditor({ entity: 'absence', preset: { ...absencePreset({ employmentId: employment?.id, day: newParams.get('dia'), type: newParams.get('tipo') }),
        ...(person ? { person: { employee_id: person.id, name: person.name, corporate_id: person.corporate_id } } : {}) } });
    }
    filters.setFilters({ novo: '', dia: '', tipo: '' });
  }, [requestedNew, loaded, manage]);
  const selectedId=new URLSearchParams(filters.query).get('absence');
  const selectedAbsence=selectedId?rows.find(row=>row.id===selectedId):null;
  const hasFilters = !!(search || status || filters.employee || filters.cells.length || filters.shifts.length);
  const clearFilters = () => { setSearch(''); setStatus(''); setTypeFilter(''); setDayFilter(''); setOpenOnly(false); filters.setFilters({ employee: '', operator: '', cell: '', shift: '', source_revision: '' }); };
  const goTo = id => window.requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  const showRecords = ({ type = '', day = '', open = false, people = false } = {}) => { setTypeFilter(type); setDayFilter(day); setOpenOnly(open); setShowPeople(people); goTo('absence-records'); };
  // Colaboradores com ausência no recorte (sem cancelados), do que tem mais ocorrências para o que tem menos.
  const absentPeople = (() => {
    const groups = new Map();
    for (const row of rows.filter(item => item.status !== 'cancelled')) {
      const key = personOf(row) || `manual:${row.reported_name}`;
      const entry = groups.get(key) || { key, employeeId: isManualReportAbsence(row) ? row.employee_id || '' : row.employee_id || personOf(row) || '', name: nameOf(row), count: 0 };
      entry.count += 1;
      groups.set(key, entry);
    }
    return [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt-BR'));
  })();
  const pickPerson = person => {
    if (person.employeeId) filters.setFilters({ employee: person.employeeId, operator: '' });
    else setSearch(person.name);
    setShowPeople(false);
    goTo('absence-records');
  };
  const hasTimecard = (timecard.result?.cards?.length || 0) > 0 && timecard.result?.status !== 'archived';
  const today = civilToday();
  const openDays = row => {
    const start = isManualReportAbsence(row) ? row.started_on : new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(row.starts_at));
    if (!start || start > today) return null;
    return Math.round((Date.parse(`${today}T12:00Z`) - Date.parse(`${start}T12:00Z`)) / 86400000) + 1;
  };
  const periodDetail = row => {
    if (manage && isTimeBankAbsence(row)) return `${timeBankHoursLabel(row.time_bank_minutes)} do banco · ${row.type === 'falta' ? 'turno inteiro' : 'parte do turno'}`;
    if (row.actual_return_at) return `Retorno confirmado em ${instantLabel(row.actual_return_at)}`;
    if (row.expected_return_at) return `Retorno previsto em ${instantLabel(row.expected_return_at)}`;
    if (!row.ends_at && row.status !== 'cancelled') { const days = openDays(row); return days ? `${days} dia(s) até hoje · retorno não informado` : 'Retorno não informado'; }
    return null;
  };
  return (
    <PeoplePageShell
      title={<><span className="people-reference-eyebrow" aria-hidden="true">GESTÃO DE PESSOAS E OPERAÇÃO</span>Ausências</>}
      description="Registre intervalos de indisponibilidade e acompanhe o retorno sem inferir faltas por ausência de leituras."
      className="people-absences-reference people-absences-v2"
      icon={UserRound}
      filters={view === 'ponto' ? null : <PeopleVacationReferenceFilters filters={filters}>
        <select aria-label="Colaborador da ausência" className="people-field" value={filters.employee||''} onChange={event=>filters.setFilters({employee:event.target.value,operator:''})}><option value="">Todos os colaboradores</option>{[...(data.employees||[])].sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')).map(person=><option key={person.id} value={person.id}>{person.name}{person.corporate_id?` · ${person.corporate_id}`:''}</option>)}</select>
        <select aria-label="Situação da ausência" className="people-field" value={status} onChange={event=>setStatus(event.target.value)}><option value="">Todas as situações</option><option value="confirmed">Confirmadas</option><option value="open">Em aberto</option><option value="closed">Encerradas</option><option value="cancelled">Canceladas</option></select>
        <label className="people-reference-search"><Search aria-hidden="true" /><Input aria-label="Buscar colaborador" placeholder="Buscar colaborador ou matrícula" value={search} onChange={event=>setSearch(event.target.value)} /></label>
        {hasFilters && <button type="button" className="people-absence-clear" onClick={clearFilters}>Limpar filtros</button>}
      </PeopleVacationReferenceFilters>}
      workspace={workspace}
      actions={<>
        <button type="button" className="people-absence-secondary-action timecard-upload-action" onClick={pickFolder} disabled={!workspace.data || timecard.busy} aria-busy={timecard.busy || undefined}>
          {timecard.busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <FolderUp aria-hidden="true" />}Carregar pasta do ponto
        </button>
        {canPlanVacation && <Link className="people-absence-secondary-action" to={linkTo('/ferias', { novo: 'ferias', employee: filters.employee })}><CalendarPlus aria-hidden="true" />Planejar férias</Link>}
        {manage && (
          <Button className="people-button" onClick={() => setEditor({ entity: "absence" })}>
            <Plus className="size-4" />
            Registrar ausência
          </Button>
        )}
      </>}
    >
      {/* webkitdirectory/directory: seleção de pasta (Chrome, Edge, Firefox e Safari); o React não conhece os atributos. */}
      <input ref={folderInput} type="file" multiple hidden accept=".pdf,application/pdf" aria-hidden="true" tabIndex={-1}
        {...{ webkitdirectory: '', directory: '' }}
        onChange={event => { loadTimecard(event.target.files); event.target.value = ''; }} />
      <input ref={filesInput} type="file" multiple hidden accept=".pdf,application/pdf" aria-hidden="true" tabIndex={-1}
        onChange={event => { loadTimecard(event.target.files); event.target.value = ''; }} />
      <div className="people-absence-views" role="tablist" aria-label="Visão da página Ausências">
        <button type="button" role="tab" id="absence-view-records" aria-selected={view === 'registros'} onClick={() => setView('registros')}><UserRound aria-hidden="true" />Ausências registradas</button>
        <button type="button" role="tab" id="absence-view-timecard" aria-controls={view === 'ponto' ? 'absence-view-panel' : undefined} aria-selected={view === 'ponto'} onClick={() => setView('ponto')}><FileClock aria-hidden="true" />Cartão de ponto{timecardPeople > 0 && <span>{timecardPeople}</span>}</button>
      </div>
      {view === 'ponto' ? (
        <div id="absence-view-panel" role="tabpanel" aria-labelledby="absence-view-timecard">
          <TimecardPanel timecard={timecard} onPickFolder={pickFolder} onPickFiles={pickFiles} onDrop={dropTimecard} userName={workspace.user?.full_name || workspace.user?.name || ''}
            workspace={workspace} onOpenRecord={(record, cardSuggestion, preset) => setEditor(record ? { entity: 'absence', record, cardSuggestion } : { entity: 'absence', preset })} onShowRecords={period => filters.setFilters({ from: period.from, to: period.to, vista: '' })}
            openSchedules={new URLSearchParams(filters.query).get('jornadas') === '1'} onSchedulesOpened={() => filters.setFilters({ jornadas: '' })} />
        </div>
      ) : <>
        {operatorOutsideTeam && (
          <Notice warning title="Essa pessoa não está na equipe que você acompanha aqui">
            {permissions.manage_hr_records === true
              ? <p>Ela é de outra equipe ou ainda não tem matrícula no cadastro. Você pode lançar assim mesmo, procurando pelo nome, ou <Link className="people-absence-link" to="/operadores">completar o cadastro em Operadores</Link>.</p>
              : <p>A Capacidade mostra todo o setor, mas em Ausências você registra só os colaboradores da sua equipe. Peça o registro ao gestor da equipe dessa pessoa ou a um administrador.</p>}
            {manage && <button type="button" className="people-absence-link" onClick={() => setEditor({ entity: 'absence', preset: absencePreset(outsidePreset) })}>Lançar assim mesmo</button>}{manage && ' · '}
            <button type="button" className="people-absence-link" onClick={() => filters.setFilters({ operator: '' })}>Ver todas as ausências da equipe</button>
          </Notice>
        )}
        <section className="people-absence-kpis" aria-label="Resumo das ausências">
          <AbsenceKpi tone="pink" icon={UserRound} label="Ocorrências no período" value={workspace.data ? rows.length : null} hint={hasFilters ? 'Com os filtros e a busca atuais' : 'Todas as ausências do recorte'}
            onClick={workspace.data ? () => showRecords() : undefined} action="Ver todos os registros do período" />
          <AbsenceKpi tone="orange" icon={Clock3} label="Afastamentos em aberto" value={openLeaves} hint={manage ? 'Sem alta presumida' : 'Base insuficiente'}
            onClick={manage && workspace.data ? () => (openOnly ? showRecords() : showRecords({ type: 'afastamento', open: true })) : undefined} active={openOnly} action="Filtrar os afastamentos sem retorno" />
          <AbsenceKpi tone="blue" icon={Users} label="Colaboradores com ausência" value={workspace.data ? affected : null} hint={`${metrics ? metrics.occurrences : counted.length} ocorrência(s) confirmada(s) no recorte`}
            onClick={workspace.data ? () => (showPeople ? setShowPeople(false) : showRecords({ type: typeFilter, day: dayFilter, open: openOnly, people: true })) : undefined} active={showPeople} action="Ver quem teve ausência e filtrar por colaborador" />
          <AbsenceKpi tone="purple" icon={Percent} label="Taxa de absenteísmo" value={metrics?.totals?.absenteeism_pct ?? null} unit="%"
            badge={metrics?.pending ? <span className="people-absence-badge">Sem base</span> : null}
            onClick={showHours && metrics ? () => goTo(metrics.pending ? 'absence-setup' : 'absence-indicators') : undefined}
            action={metrics?.pending ? 'Ver o que falta para calcular a taxa' : 'Ver os indicadores de absenteísmo'}
            hint={!showHours ? 'Ative o cálculo de horas para ver a taxa' : metrics?.pending ? 'Faltam dados de jornada · clique para ver o que falta' : 'Horas de faltas ÷ horas previstas, sem férias'} />
        </section>

        <div className="people-absence-layout">
          <div className="people-absence-main">
            {selectedId&&workspace.data&&<section className="people-absence-selected" aria-label="Ausência selecionada">{selectedAbsence?<><div><strong>{nameOf(selectedAbsence)}</strong><p>{isManualReportAbsence(selectedAbsence)?'Relatório manual':'Registro de ausência'} · {isManualReportAbsence(selectedAbsence)?civilDate(selectedAbsence.started_on):instantLabel(selectedAbsence.starts_at)} · Revisão {selectedAbsence.revision}</p></div>{isManualReportAbsence(selectedAbsence)?<Link to={manualAbsenceReportLink(selectedAbsence)}>Abrir relatório de origem</Link>:manage&&<Button variant="outline" onClick={()=>setEditor({entity:'absence',record:selectedAbsence})}>Editar registro selecionado</Button>}</>:<p>O registro indicado não está disponível neste recorte autorizado. Confira o período e os filtros.</p>}</section>}
            <span id="absence-records" className="people-absence-anchor" aria-hidden="true" />
            <PeoplePanel
              title="Registros de ausência"
              description={`${tableRows.length} registro(s) no período · a visão operacional omite subcategorias e informações médicas.`}
              className="people-absence-records"
              actions={manage && rows.length > 0 && <div className="people-absence-type-filter" role="group" aria-label="Filtrar por tipo">
                {TYPE_FILTERS.filter(([value]) => value !== 'banco_horas' || typeFilter === value || rows.some(isTimeBankAbsence)).map(([value, label]) => <button key={value || 'all'} type="button" aria-pressed={typeFilter === value} onClick={() => setTypeFilter(value)}>{label}<span>{value ? rows.filter(row => kindOf(row) === value).length : rows.length}</span></button>)}
              </div>}
            >
              {(dayFilter || openOnly) && (
                <div className="people-absence-active-filters" role="group" aria-label="Filtros dos atalhos">
                  {dayFilter && <button type="button" onClick={() => setDayFilter('')}>Dia {civilDate(dayFilter)}<X aria-hidden="true" /><span className="sr-only">Tirar o filtro do dia</span></button>}
                  {openOnly && <button type="button" onClick={() => { setOpenOnly(false); setTypeFilter(''); }}>Afastamentos em aberto<X aria-hidden="true" /><span className="sr-only">Tirar o filtro</span></button>}
                </div>
              )}
              {showPeople && (
                <div className="people-absence-people" aria-label="Colaboradores com ausência">
                  <p>{absentPeople.length ? 'Clique num colaborador para ver só os registros dele.' : 'Ninguém com ausência neste recorte.'}</p>
                  <ul>
                    {absentPeople.map(person => (
                      <li key={person.key}><button type="button" onClick={() => pickPerson(person)}><i aria-hidden="true">{initials(person.name)}</i><span>{person.name}</span><em>{person.count}</em></button></li>
                    ))}
                  </ul>
                </div>
              )}
              <PeopleTable
                rows={tableRows}
                columns={[
                  {
                    key: "person",
                    label: "Colaborador",
                    render: (row) => {
                      const manual = isManualReportAbsence(row);
                      const name = nameOf(row);
                      return <span className="people-absence-person">
                        <i aria-hidden="true">{initials(name)}</i>
                        <span>
                          <strong>{name}</strong>
                          {!manual && isUnlisted(row) && <span className="people-absence-person-note">Lançado pelo nome, sem cadastro em Operadores</span>}
                          {manual && row.identity_status === 'pending' && <span className="people-absence-person-note">Vínculo a conferir no relatório</span>}
                          <span className="people-absence-person-meta">
                            {manual ? <><Link className="people-absence-origin" to={manualAbsenceReportLink(row)}><FileText aria-hidden="true" />Relatório manual</Link><span className="people-absence-source-details"> · {row.cell_name} · {row.shift}{row.reported_hours != null ? ` · ${row.reported_hours} h informadas` : ''}</span></> : row.source === 'cartao_ponto' ? 'Lançada pelo cartão de ponto' : 'Registro de ausência'}
                          </span>
                        </span>
                      </span>;
                    },
                  },
                  {
                    key: "type",
                    label: "Tipo",
                    render: (row) => <span className="people-absence-type" data-kind={manage ? kindOf(row) : 'hidden'}>{manage ? absenceLabel(row, "Indisponibilidade") : "Indisponibilidade"}</span>,
                  },
                  {
                    key: "period",
                    label: "Período",
                    render: (row) => {
                      const manual = isManualReportAbsence(row);
                      const start = manual ? civilDate(row.started_on) : instantLabel(row.starts_at);
                      const end = manual && row.ends_at
                        ? (row.type === 'afastamento' ? `Retorno em ${civilDate(row.ended_on)}` : `Dia produtivo ${civilDate(row.started_on)}`)
                        : row.ends_at ? instantLabel(row.ends_at) : null;
                      const detail = periodDetail(row);
                      return <span className="people-absence-period">
                        <span><strong>{start}</strong> → {end ? <strong>{end}</strong> : <PeopleStatus status="open">Em aberto</PeopleStatus>}</span>
                        {detail && <small>{detail}</small>}
                      </span>;
                    },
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
                          render: (row) => isManualReportAbsence(row) ? <div className="people-absence-actions"><Link aria-label="Abrir relatório de origem" title="Abrir relatório de origem" to={manualAbsenceReportLink(row)}><Eye aria-hidden="true" /><span className="sr-only">Abrir relatório de origem</span></Link>{manage && row.type === 'afastamento' && row.status !== 'cancelled' && <button type="button" className="people-absence-return" onClick={() => setLeaveReturn({ row, date: row.ended_on || '' })}><Undo2 aria-hidden="true" />{row.ended_on ? 'Alterar retorno' : 'Informar retorno'}</button>}<Popover><PopoverTrigger asChild><button type="button" className="people-absence-info-trigger" aria-label={'Mais informações de '+absencePersonName(data,row)}><MoreHorizontal aria-hidden="true" /></button></PopoverTrigger><PopoverContent align="end" side="top" collisionPadding={12} className="people-absence-info-popover" aria-label={'Informações de '+absencePersonName(data,row)}><p>Relatório manual · Revisão {row.revision}<br />{row.cell_name} · {row.shift}</p></PopoverContent></Popover></div> : (
                            <div className="people-absence-actions">
                              {row.type === 'afastamento' && !row.ends_at && row.status !== 'cancelled' && (
                                <button type="button" className="people-absence-return" onClick={() => setEditor({ entity: "absence", record: row })}>
                                  <Undo2 aria-hidden="true" />Registrar retorno
                                </button>
                              )}
                              <Button variant="ghost" size="sm" title="Editar / encerrar" onClick={() => setEditor({ entity: "absence", record: row })}>
                                <Pencil className="size-4" /><span className="sr-only">Editar / encerrar</span>
                              </Button>
                            </div>
                          ),
                        },
                      ]
                    : []),
                ]}
                empty={typeFilter ? "Nenhuma ausência deste tipo no período." : "Nenhuma ausência cadastrada no período. Falta de leitura não é prova de ausência."}
              />
            </PeoplePanel>
            {workspace.data && !filters.invalid && <PeopleAbsenceCalendar rows={rows} from={filters.from} to={filters.to} byDay={metrics?.byDay} showTypes={manage}
              nameOf={nameOf} selectedDay={dayFilter} onSelectDay={day => (day ? showRecords({ type: typeFilter, day }) : setDayFilter(''))} />}
          </div>

          <aside className="people-absence-side" aria-label="Indicadores e orientações">
            {metrics?.pending && (
              <section id="absence-setup" className="people-absence-setup" aria-label="Dados que faltam para a taxa">
                <h2>Taxa de absenteísmo indisponível</h2>
                <p>Falta de dados não equivale a 0%. Confira estes cadastros para liberar a taxa e as horas:</p>
                <ul>
                  <li>Jornadas dos colaboradores no período</li>
                  <li>Vínculos com célula e turno</li>
                  <li>Horários de início e fim das ausências</li>
                  <li>Permissão para consultar a classificação</li>
                </ul>
                {data.permissions?.manage_schedules === true && hasTimecard && <button type="button" className="people-absence-setup-action" onClick={() => filters.setFilters({ vista: 'ponto', jornadas: '1' })}><FileClock aria-hidden="true" />Cadastrar pelo cartão de ponto</button>}
                {data.permissions?.manage_schedules === true && <button type="button" className={hasTimecard ? "people-absence-setup-secondary" : "people-absence-setup-action"} onClick={() => setSchedulePeriod(true)}><CalendarClock aria-hidden="true" />Cadastrar jornadas do período</button>}
                {(!workspace.user || canUserViewRoute(workspace.user, '/capacidade-pessoas')) && <Link to={linkTo('/capacidade-pessoas')}>Abrir cadastros de capacidade →</Link>}
              </section>
            )}

            <span id="absence-indicators" className="people-absence-anchor" aria-hidden="true" />
            <PeoplePanel
              title="Indicadores de absenteísmo"
              description="Horas do período, célula, turno e colaboradores dos filtros."
              className="people-absence-indicators"
              actions={<button type="button" role="switch" aria-label="Calcular impacto em horas" title="Calcular impacto em horas" aria-checked={showHours} onClick={()=>setShowHours(value=>!value)} className="people-hours-switch"><span /></button>}
            >
              {metrics ? <>
                <div className="people-absence-hours">
                  <AbsenceKpi compact tone="pink" icon={Clock3} label="Horas de faltas" value={metrics.totals.absence_hours} unit="h" hint="Faltas integrais e parciais" />
                  <AbsenceKpi compact tone="orange" icon={CalendarClock} label="Horas em afastamento" value={metrics.totals.leave_hours} unit="h" hint="Fora do índice de faltas" />
                  <AbsenceKpi compact tone="blue" icon={Palmtree} label="Horas em férias" value={metrics.totals.vacation_hours} unit="h" hint="Indisponibilidade planejada" />
                  <AbsenceKpi compact tone="slate" icon={Users} label="Horas previstas, sem férias" value={metrics.totals.expected_hours} unit="h" hint="Jornada menos pausas e férias" />
                </div>
                <p className="people-absence-footnote">Na escala: <strong>{fmtNumber(metrics.totals.scheduled_hours)} h</strong> no período. Férias e afastamentos não entram nas horas de faltas; períodos sobrepostos da mesma pessoa contam uma vez.</p>
              </> : <p className="people-absence-footnote">Ative o cálculo para consultar as horas deste recorte.</p>}
            </PeoplePanel>

            {metrics && (
              <section className="people-panel people-absence-cells" aria-label="Absenteísmo por célula e turno">
                <header className="people-panel-heading"><div><h2>Por célula e turno</h2></div></header>
                {metrics.byCellShift.length ? (
                  <table className="people-table">
                    <thead><tr><th scope="col">Célula · turno</th><th scope="col" className="text-right">Faltas</th><th scope="col" className="text-right">Taxa</th></tr></thead>
                    <tbody>{metrics.byCellShift.map(row => <tr key={row.id}><th scope="row">{row.label}</th><td className="text-right">{row.known ? `${fmtNumber(row.absence_hours)} h` : '—'}</td><td className="text-right">{row.absenteeism_pct == null ? '—' : `${fmtNumber(row.absenteeism_pct)}%`}</td></tr>)}</tbody>
                  </table>
                ) : <p className="people-absence-footnote">Nenhuma jornada neste recorte.</p>}
              </section>
            )}

            <LegacyAbsenceNotice />

            <details className="people-absence-method">
              <summary><Info aria-hidden="true" />Orientações sobre os registros</summary>
              <Notice
                methodology title="Intervalos e retorno"
                text="Relatórios manuais salvos aparecem nesta lista e são corrigidos no relatório de origem. O retorno encerra o afastamento a partir do dia informado. Horas parciais sem horário e nomes sem vínculo confirmado exigem conferência antes do cálculo de disponibilidade."
              />
              <Notice
                methodology title="Metodologia preservada"
                text="Férias não entram automaticamente no numerador de faltas. Sem jornada validada, as horas e a taxa de absenteísmo permanecem indisponíveis; não são convertidas em zero."
              />
            </details>
          </aside>
        </div>
      </>}
      {leaveReturn && manage && (() => {
        const { row, date } = leaveReturn;
        const issue = manualLeaveReturnIssue(row, date);
        const save = async (value) => {
          setSavingReturn(true);
          try {
            const result = await saveManualLeaveReturn({ row, endedOn: value });
            toast.success(value ? (result?.changed === false ? 'O retorno já estava com esta data.' : 'Retorno do afastamento salvo.') : 'Data de retorno retirada.');
            setLeaveReturn(null);
            await workspace.refetch();
          } catch (error) { toast.error(error.message); }
          finally { setSavingReturn(false); }
        };
        return (
          <Dialog open onOpenChange={(open) => { if (!open && !savingReturn) setLeaveReturn(null); }}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle>Retorno do afastamento</DialogTitle>
                <DialogDescription>{absencePersonName(data, row)} · afastamento desde {civilDate(row.started_on)}. A data vale para o cadastro, para os próximos relatórios e para as mensagens automáticas.</DialogDescription>
              </DialogHeader>
              <label className="grid gap-1 text-sm font-medium">Data de retorno
                <Input type="date" aria-label="Data de retorno" min={row.started_on} value={date} disabled={savingReturn}
                  onChange={(event) => setLeaveReturn({ row, date: event.target.value })} aria-invalid={issue ? true : undefined} />
              </label>
              {issue && <p role="alert" className="text-sm text-destructive">{issue}</p>}
              <DialogFooter className="gap-2">
                {row.ended_on && <Button type="button" variant="ghost" disabled={savingReturn} onClick={() => save('')}>Tirar a data</Button>}
                <Button type="button" variant="outline" disabled={savingReturn} onClick={() => setLeaveReturn(null)}>Cancelar</Button>
                <Button type="button" disabled={savingReturn || !date || Boolean(issue)} onClick={() => save(date)}>{savingReturn ? 'Salvando…' : 'Salvar retorno'}</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        );
      })()}
      {editor && manage && (
        <PeopleRecordEditor
          key={editor.record?.id || "new"}
          {...editor}
          workspace={workspace}
          onClose={() => setEditor(null)}
        />
      )}
      {schedulePeriod && workspace.data && (
        <PeopleSchedulePeriodDialog workspace={workspace} range={{ from: filters.from, to: filters.to }} onClose={() => setSchedulePeriod(false)} />
      )}
    </PeoplePageShell>
  );
}
