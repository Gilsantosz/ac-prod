import { useMemo } from 'react';
import { isManualReportAbsence } from '@/lib/manualReportAbsenceProjection';
import { absenceLabel, civilAdd, civilDate, civilToday, fmtNumber, isTimeBankAbsence, TIME_BANK_LABEL } from './peoplePresentation';

// Maior intervalo desenhado como calendário; acima disso a grade fica ilegível.
export const ABSENCE_CALENDAR_MAX_DAYS = 62;
const WEEKDAYS = ['SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB', 'DOM'];
const KINDS = [
  ['falta', 'Falta'],
  ['falta_parcial', 'Falta parcial'],
  ['afastamento', 'Afastamento'],
  ['banco_horas', TIME_BANK_LABEL],
];
const kindOf = row => (isTimeBankAbsence(row) ? 'banco_horas' : row.type || 'falta');
const DETAIL_LIMIT = 8;
// Brasil sem horário de verão desde 2019: o dia civil de Brasília vai de 03:00Z a 03:00Z.
const dayStart = date => Date.parse(`${date}T00:00:00-03:00`);
const weekdayIndex = date => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
const personKey = row => row.employee_id || row.employment_id || row.reported_name || row.id;
const localParts = value => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(value)).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
};
const shortDate = date => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

function touchesDay(row, date) {
  if (isManualReportAbsence(row)) return row.started_on <= date && (!row.ended_on || row.ended_on > date);
  const start = dayStart(date), end = dayStart(civilAdd(date, 1));
  return Date.parse(row.starts_at) < end && (!row.ends_at || Date.parse(row.ends_at) > start);
}
export { touchesDay as absenceTouchesDay };

/** Quando a ausência acontece naquele dia: horário, dia inteiro ou o intervalo de dias. */
export function absenceDayTime(row, date) {
  if (isManualReportAbsence(row)) {
    if (row.type === 'afastamento') return row.ended_on ? `${shortDate(row.started_on)} a ${shortDate(civilAdd(row.ended_on, -1))}` : `desde ${shortDate(row.started_on)}`;
    return row.reported_hours != null ? `${String(row.reported_hours).replace('.', ',')} h informadas` : 'dia inteiro';
  }
  const start = localParts(row.starts_at);
  const end = row.ends_at ? localParts(row.ends_at) : null;
  if (!end) return `desde ${shortDate(start.date)} · sem retorno`;
  const endDay = end.time === '00:00' ? civilAdd(end.date, -1) : end.date;
  if (start.date === endDay) return start.time === '00:00' && end.time === '00:00' ? 'dia inteiro' : `${start.time} às ${end.time}`;
  if (start.date < date || endDay > date) return `${shortDate(start.date)} a ${shortDate(endDay)}`;
  return `${start.time} às ${end.time}`;
}

/** Pessoas ausentes por dia, separadas pelo tipo da ausência. Registros cancelados não contam. */
export function absenceCalendarDays(rows, from, to) {
  const active = rows.filter(row => row.status !== 'cancelled');
  const days = [];
  for (let date = from; date <= to && days.length < ABSENCE_CALENDAR_MAX_DAYS; date = civilAdd(date, 1)) {
    const counts = {};
    const records = active.filter(row => touchesDay(row, date));
    for (const [kind] of KINDS) counts[kind] = new Set(records.filter(row => kindOf(row) === kind).map(personKey)).size;
    days.push({ date, counts, records, total: Object.values(counts).reduce((sum, value) => sum + value, 0) });
  }
  return days;
}

/**
 * Calendário do período. Ao passar o mouse (ou focar) num dia, mostra quem estava ausente, o tipo e o
 * horário; ao clicar, filtra os registros daquele dia (clicar de novo tira o filtro).
 */
export default function PeopleAbsenceCalendar({ rows, from, to, byDay = [], showTypes = true, nameOf = row => row.reported_name || 'Colaborador', selectedDay = '', onSelectDay }) {
  const span = Math.round((dayStart(to) - dayStart(from)) / 86400000) + 1;
  const tooLong = !(span > 0) || span > ABSENCE_CALENDAR_MAX_DAYS;
  const days = useMemo(() => tooLong ? [] : absenceCalendarDays(rows, from, to), [rows, from, to, tooLong]);
  const rates = useMemo(() => new Map(byDay.map(row => [row.label, row])), [byDay]);
  const today = civilToday();
  const leading = days.length ? weekdayIndex(days[0].date) : 0;
  const weeks = Math.ceil((leading + days.length) / 7);
  return (
    <section className="people-panel people-absence-calendar" aria-label="Calendário de ausências">
      <header className="people-panel-heading">
        <div>
          <h2>Calendário do período</h2>
          <p>Passe o mouse num dia para ver quem faltou e clique para ver só os registros daquele dia.</p>
        </div>
        {showTypes && <ul className="people-absence-legend" aria-label="Legenda">
          {KINDS.filter(([kind]) => kind !== 'banco_horas' || days.some(day => day.counts[kind])).map(([kind, label]) => <li key={kind}><i data-kind={kind} aria-hidden="true" />{label}</li>)}
        </ul>}
      </header>
      {tooLong ? (
        <p className="people-absence-calendar-empty">Escolha um período de até {ABSENCE_CALENDAR_MAX_DAYS} dias para ver o calendário.</p>
      ) : (
        <div className="people-absence-calendar-body">
          <div className="people-absence-calendar-grid" aria-hidden="true">
            {WEEKDAYS.map(day => <span key={day} className="people-absence-weekday">{day}</span>)}
          </div>
          <ol className="people-absence-calendar-grid">
            {Array.from({ length: leading }, (_, index) => <li key={`blank-${index}`} className="is-blank" aria-hidden="true" />)}
            {days.map((day, index) => {
              const rate = rates.get(day.date);
              const column = weekdayIndex(day.date);
              const row = Math.floor((leading + index) / 7);
              const weekend = column >= 5;
              const summary = day.total
                ? KINDS.filter(([kind]) => day.counts[kind]).map(([kind, label]) => `${day.counts[kind]} ${showTypes ? label.toLocaleLowerCase('pt-BR') : 'indisponível'}`).join(', ')
                : 'Ninguém ausente';
              const rateText = rate?.known && rate.absenteeism_pct != null ? ` · taxa ${fmtNumber(rate.absenteeism_pct)}%` : '';
              const selected = selectedDay === day.date;
              const shown = day.records.slice(0, DETAIL_LIMIT);
              return (
                <li key={day.date} className={`${weekend ? 'is-weekend' : ''} ${day.date === today ? 'is-today' : ''} ${day.total ? 'has-absence' : ''} ${selected ? 'is-selected' : ''}`}>
                  <button type="button" className="people-absence-day" aria-pressed={selected} disabled={!onSelectDay}
                    aria-label={`${civilDate(day.date)}: ${summary}${rateText}. ${selected ? 'Tirar o filtro do dia' : 'Ver os registros deste dia'}`}
                    onClick={() => onSelectDay?.(selected ? '' : day.date)}>
                    <span className="people-absence-day-number">{Number(day.date.slice(8, 10))}</span>
                    {day.total > 0 && <span className="people-absence-day-marks">
                      {(showTypes ? KINDS : [['falta']]).map(([kind]) => {
                        const value = showTypes ? day.counts[kind] : day.total;
                        return value ? <b key={kind} data-kind={kind}>{value}</b> : null;
                      })}
                    </span>}
                  </button>
                  <div className="people-absence-day-card" role="tooltip" data-align={column >= 4 ? 'end' : 'start'} data-side={row >= weeks - 2 && weeks > 3 ? 'top' : 'bottom'}>
                    <strong>{civilDate(day.date)}{rateText && <em>{rateText.replace(' · ', '')}</em>}</strong>
                    {day.records.length ? (
                      <ul>
                        {shown.map(record => (
                          <li key={record.id}>
                            {showTypes && <i data-kind={kindOf(record)} aria-hidden="true" />}
                            <span><b>{nameOf(record)}</b><small>{showTypes ? `${absenceLabel(record)} · ` : ''}{absenceDayTime(record, day.date)}</small></span>
                          </li>
                        ))}
                        {day.records.length > shown.length && <li className="is-more">e mais {day.records.length - shown.length}</li>}
                      </ul>
                    ) : <p>Ninguém ausente.</p>}
                    {day.records.length > 0 && onSelectDay && <small className="people-absence-day-hint">{selected ? 'Clique para tirar o filtro' : 'Clique para ver os registros deste dia'}</small>}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}
