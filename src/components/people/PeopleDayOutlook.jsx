import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { CalendarClock, CalendarPlus, Hourglass, Loader2, UserMinus, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { buildPeopleDayOutlook, buildVacationDeadlineAlerts } from '@/lib/peopleDayOutlook';
import { isDefinitiveVacation, vacationStage } from '@/lib/peopleVacationStatus';
import { ABSENCE_LABELS, civilAdd, civilDate, civilToday, instantLabel } from './peoplePresentation';
import { PeopleStatus, usePeopleModuleLink } from './PeopleShared';
import './peopleDayOutlook.css';

const MAX_GROUPS = 6;
const fmt = value => Number(value || 0).toLocaleString('pt-BR');

function DayColumn({ label, outlook, onPerson }) {
  if (!outlook) return null;
  const groups = outlook.rows.filter(row => row.away.length || row.planned.length);
  return <section className="people-day-column" aria-label={`${label}: quem está fora`}>
    <header><h3>{label}<small>{civilDate(outlook.day)}</small></h3>
      <p><strong>{fmt(outlook.away)}</strong> fora · <strong>{outlook.uncertain ? `${fmt(outlook.available)} a ${fmt(outlook.available + outlook.uncertain)}` : fmt(outlook.available)}</strong> de {fmt(outlook.registered)} disponíveis{outlook.planned ? ` · ${fmt(outlook.planned)} em planejamento` : ''}</p></header>
    {!outlook.registered ? <p className="people-day-empty">Sem equipe cadastrada neste recorte.</p>
      : !groups.length ? <p className="people-day-empty">Equipe completa: ninguém de férias ou ausente.</p>
      : <ul>{groups.slice(0, MAX_GROUPS).map(group => <li key={group.key} data-tone={group.share != null && group.share < 0.8 ? 'warning' : undefined}>
        <div className="people-day-group"><strong>{group.cell}</strong><span>{group.shift}</span><span className="people-day-count">{group.uncertain ? `${fmt(group.available)}–${fmt(group.available + group.uncertain)}` : fmt(group.available)}/{fmt(group.registered)}</span></div>
        <div className="people-day-people">{[...group.away, ...group.planned].map(item => <button type="button" key={`${item.kind}-${item.id}`} onClick={() => onPerson?.(item.id)} data-kind={item.reason === 'Férias em planejamento' ? 'planned' : item.kind}>
          {item.name}<small>{item.reason}{item.partial ? ' (parcial)' : item.restricted ? ' (detalhe restrito)' : ''}{item.until ? ` até ${civilDate(item.until)}` : ''}</small></button>)}</div>
      </li>)}{groups.length > MAX_GROUPS && <li className="people-day-more">+ {groups.length - MAX_GROUPS} célula(s) com ausências</li>}</ul>}
  </section>;
}

/** Quem está fora hoje e amanhã, por célula e turno, e as férias perto do limite. */
export default function PeopleDayOutlook({ data, deadlines: deadlineRead = null, filters, teamIds = null, onPerson }) {
  const today = civilToday();
  const tomorrow = civilAdd(today, 1);
  const scope = { cells: filters.cells, shifts: filters.shifts, employee: filters.employee, operator: filters.operator };
  const [todayOutlook, tomorrowOutlook] = useMemo(() => [buildPeopleDayOutlook(data, scope, today), buildPeopleDayOutlook(data, scope, tomorrow)],
    [data, today, tomorrow, filters.cells, filters.shifts, filters.employee, filters.operator]);
  // A leitura leve do resumo não traz períodos aquisitivos: eles vêm da leitura completa,
  // feita só quando a pessoa pede (ou já presentes quando a base completa está carregada).
  const periodSource = deadlineRead?.data?.vacation_periods ? deadlineRead.data : data.control_mode ? null : data;
  const deadlines = useMemo(() => periodSource ? buildVacationDeadlineAlerts(periodSource, today, { employeeIds: teamIds }) : [], [periodSource, today, teamIds]);
  const linkTo = usePeopleModuleLink({ from: data.from, to: data.to });
  const loaded = data.from && data.to && today >= data.from && tomorrow <= data.to;
  const showDeadlines = deadlines.length > 0 || !periodSource || deadlineRead?.requested;
  return <div className="people-day-outlook">
    <section className="people-panel people-day-panel" aria-label="Hoje e amanhã">
      <header className="people-panel-heading"><div><h2><CalendarClock className="size-4" aria-hidden="true" />Hoje e amanhã</h2><p>Quem está de férias ou ausente, por célula e turno. Clique no nome para abrir a ficha.</p></div></header>
      {loaded ? <div className="people-day-columns"><DayColumn label="Hoje" outlook={todayOutlook} onPerson={onPerson} /><DayColumn label="Amanhã" outlook={tomorrowOutlook} onPerson={onPerson} /></div>
        : <p className="people-day-empty">O período selecionado não inclui hoje e amanhã. <Link to={linkTo('/pessoas-capacidade', { from: '', to: '', year: '' })}>Voltar ao período atual</Link></p>}
    </section>
    {showDeadlines && <section className="people-panel people-deadline-panel" aria-label="Férias perto do limite">
      <header className="people-panel-heading"><div><h2><Hourglass className="size-4" aria-hidden="true" />Férias perto do limite</h2><p>Períodos com limite concessivo em até 60 dias e sem férias marcadas. Lembrete de apoio; o saldo oficial é o do cadastro.</p></div></header>
      {!periodSource ? <div className="people-deadline-check">
          {deadlineRead?.error ? <p role="alert" className="people-day-empty">Não foi possível consultar os períodos aquisitivos. Tente de novo.</p> : null}
          <Button type="button" variant="outline" size="sm" disabled={!deadlineRead?.onCheck || deadlineRead?.loading} onClick={() => deadlineRead?.onCheck?.()}>
            {deadlineRead?.loading ? <><Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />Consultando períodos…</> : 'Verificar prazos de férias'}
          </Button>
        </div>
        : !deadlines.length ? <p className="people-day-empty">Nenhum período vence nos próximos 60 dias sem férias marcadas.</p>
        : <ul className="people-deadline-list">{deadlines.slice(0, 8).map(row => <li key={row.id} data-tone={row.overdue ? 'danger' : row.days_left <= 30 ? 'warning' : undefined}>
        <button type="button" onClick={() => onPerson?.(row.employee_id)}>{row.name}</button>
        <span>{row.overdue ? `Venceu em ${civilDate(row.concession_end)}` : `Limite ${civilDate(row.concession_end)} · ${row.days_left === 0 ? 'hoje' : `em ${row.days_left} dia(s)`}`}{row.available_days != null ? ` · saldo ${fmt(row.available_days)} dia(s)` : ''}</span>
        <Link to={linkTo('/ferias', { novo: 'ferias', employee: row.employee_id })}><CalendarPlus className="size-3.5" aria-hidden="true" />Planejar</Link>
      </li>)}</ul>}
      {deadlines.length > 8 && <p className="people-day-empty">+ {deadlines.length - 8} período(s). <Link to={linkTo('/ferias', { tab: 'periods' })}>Ver períodos aquisitivos</Link></p>}
    </section>}
  </div>;
}

/** Ficha do colaborador: dados do cadastro, férias e ausências no período carregado, e atalhos. */
export function PeopleEmployeeProfile({ data, deadlineData = null, employeeId, team = [], onClose, onEdit }) {
  const linkTo = usePeopleModuleLink({ from: data.from, to: data.to });
  const person = (data.employees || []).find(row => row.id === employeeId);
  if (!person) return null;
  const placement = team.find(row => row.id === employeeId) || {};
  const permissions = data.permissions || {};
  const today = civilToday();
  const vacations = (data.vacations || []).filter(row => row.employee_id === employeeId && !['cancelled', 'rejected'].includes(row.status)).sort((a, b) => b.start_date.localeCompare(a.start_date));
  const absences = (data.absences || []).filter(row => row.employee_id === employeeId && row.status !== 'cancelled').sort((a, b) => String(b.starts_at).localeCompare(String(a.starts_at)));
  const deadlines = buildVacationDeadlineAlerts(deadlineData?.vacation_periods ? deadlineData : data, today, { withinDays: 3650, employeeIds: new Set([employeeId]) });
  const operator = person.operator_id ? (data.operators || []).find(row => row.id === person.operator_id) : null;
  const canAbsence = permissions.manage_hr_records === true;
  const canVacation = (permissions.manage_hr_records || permissions.manage_vacations || permissions.manage_schedules) === true;
  const facts = [['Matrícula', person.corporate_id || '—'], ['Célula', placement.cell_name || person.source_details?.cell_name || '—'], ['Turno', placement.shift || person.source_details?.shift || '—'],
    ['Gestor', person.supervisor_name || 'Sem gestor atribuído'], ['Operador vinculado', operator?.name || (person.operator_id ? 'Vinculado' : 'Sem vínculo')], ['Situação', person.active === false ? 'Inativo' : 'Ativo']];
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}><DialogContent className="leoflow-design-dialog people-dialog people-profile-dialog max-h-[calc(100dvh-2rem)] overflow-y-auto">
    <DialogHeader><DialogTitle className="flex items-center gap-2"><UserRound className="size-5" aria-hidden="true" />{person.name}</DialogTitle><DialogDescription>Ficha do colaborador no período {civilDate(data.from)} a {civilDate(data.to)}.</DialogDescription></DialogHeader>
    <dl className="people-profile-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {deadlines[0] && <p className="people-profile-alert" role="status">Férias perto do limite: {deadlines[0].overdue ? 'venceu em' : 'limite em'} {civilDate(deadlines[0].concession_end)}{deadlines[0].available_days != null ? ` · saldo ${fmt(deadlines[0].available_days)} dia(s)` : ''}.</p>}
    <section className="people-profile-section" aria-label="Férias"><h3>Férias</h3>{vacations.length ? <ul>{vacations.slice(0, 6).map(row => <li key={row.id}><span>{civilDate(row.start_date)} a {civilDate(row.end_date)}</span><PeopleStatus status={isDefinitiveVacation(row) ? row.status : 'draft'}>{vacationStage(row)}</PeopleStatus></li>)}</ul> : <p>Sem férias neste período.</p>}</section>
    <section className="people-profile-section" aria-label="Ausências"><h3>Ausências</h3>{absences.length ? <ul>{absences.slice(0, 6).map(row => <li key={row.id}><span>{ABSENCE_LABELS[row.type] || 'Ausência'} · {instantLabel(row.starts_at)}</span><PeopleStatus status={row.status}>{row.status === 'open' ? 'Em aberto' : row.status === 'closed' ? 'Encerrada' : 'Confirmada'}</PeopleStatus></li>)}</ul> : <p>Sem ausências neste período.</p>}</section>
    <footer className="flex flex-wrap justify-end gap-2">
      {canAbsence && <Button asChild variant="outline"><Link to={linkTo('/ausencias', { novo: 'ausencia', employee: employeeId })}><UserMinus className="size-4" />Registrar ausência</Link></Button>}
      {canVacation && <Button asChild variant="outline"><Link to={linkTo('/ferias', { novo: 'ferias', employee: employeeId })}><CalendarPlus className="size-4" />Planejar férias</Link></Button>}
      {permissions.manage_hr_records && onEdit && <Button variant="outline" onClick={() => onEdit(person)}>Editar cadastro</Button>}
      <Button onClick={onClose}>Fechar</Button>
    </footer>
  </DialogContent></Dialog>;
}
