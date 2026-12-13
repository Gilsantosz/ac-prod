import { useMemo } from 'react';
import { isManualReportAbsence } from '@/lib/manualReportAbsenceProjection';
import { civilAdd, civilDate, civilToday, fmtNumber } from './peoplePresentation';

// Maior intervalo desenhado como calendário; acima disso a grade fica ilegível.
export const ABSENCE_CALENDAR_MAX_DAYS = 62;
const WEEKDAYS = ['SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB', 'DOM'];
const KINDS = [
  ['falta', 'Falta'],
  ['falta_parcial', 'Falta parcial'],
  ['afastamento', 'Afastamento'],
];
// Brasil sem horário de verão desde 2019: o dia civil de Brasília vai de 03:00Z a 03:00Z.
const dayStart = date => Date.parse(`${date}T00:00:00-03:00`);
const weekdayIndex = date => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
const personKey = row => row.employee_id || row.employment_id || row.reported_name || row.id;

function touchesDay(row, date) {
  if (isManualReportAbsence(row)) return row.started_on <= date && (!row.ended_on || row.ended_on > date);
  const start = dayStart(date), end = dayStart(civilAdd(date, 1));
  return Date.parse(row.starts_at) < end && (!row.ends_at || Date.parse(row.ends_at) > start);
}

/** Pessoas ausentes por dia, separadas pelo tipo da ausência. Registros cancelados não contam. */
export function absenceCalendarDays(rows, from, to) {
  const active = rows.filter(row => row.status !== 'cancelled');
  const days = [];
  for (let date = from; date <= to && days.length < ABSENCE_CALENDAR_MAX_DAYS; date = civilAdd(date, 1)) {
    const counts = {};
    for (const [kind] of KINDS) counts[kind] = new Set(active.filter(row => (row.type || 'falta') === kind && touchesDay(row, date)).map(personKey)).size;
    days.push({ date, counts, total: Object.values(counts).reduce((sum, value) => sum + value, 0) });
  }
  return days;
}

export default function PeopleAbsenceCalendar({ rows, from, to, byDay = [], showTypes = true }) {
  const span = Math.round((dayStart(to) - dayStart(from)) / 86400000) + 1;
  const tooLong = !(span > 0) || span > ABSENCE_CALENDAR_MAX_DAYS;
  const days = useMemo(() => tooLong ? [] : absenceCalendarDays(rows, from, to), [rows, from, to, tooLong]);
  const rates = useMemo(() => new Map(byDay.map(row => [row.label, row])), [byDay]);
  const today = civilToday();
  const leading = days.length ? weekdayIndex(days[0].date) : 0;
  return (
    <section className="people-panel people-absence-calendar" aria-label="Calendário de ausências">
      <header className="people-panel-heading">
        <div>
          <h2>Calendário do período</h2>
          <p>Pessoas ausentes por dia no recorte dos filtros. Passe o mouse num dia para ver a taxa.</p>
        </div>
        {showTypes && <ul className="people-absence-legend" aria-label="Legenda">
          {KINDS.map(([kind, label]) => <li key={kind}><i data-kind={kind} aria-hidden="true" />{label}</li>)}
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
            {days.map(day => {
              const rate = rates.get(day.date);
              const weekend = weekdayIndex(day.date) >= 5;
              const summary = day.total
                ? KINDS.filter(([kind]) => day.counts[kind]).map(([kind, label]) => `${day.counts[kind]} ${showTypes ? label.toLocaleLowerCase('pt-BR') : 'indisponível'}`).join(', ')
                : 'Ninguém ausente';
              const rateText = rate?.known && rate.absenteeism_pct != null ? ` · taxa ${fmtNumber(rate.absenteeism_pct)}%` : '';
              return (
                <li key={day.date} className={`${weekend ? 'is-weekend' : ''} ${day.date === today ? 'is-today' : ''} ${day.total ? 'has-absence' : ''}`}
                  title={`${civilDate(day.date)}: ${summary}${rateText}`} aria-label={`${civilDate(day.date)}: ${summary}${rateText}`}>
                  <span className="people-absence-day-number">{Number(day.date.slice(8, 10))}</span>
                  {day.total > 0 && <span className="people-absence-day-marks">
                    {(showTypes ? KINDS : [['falta']]).map(([kind]) => {
                      const value = showTypes ? day.counts[kind] : day.total;
                      return value ? <b key={kind} data-kind={kind}>{value}</b> : null;
                    })}
                  </span>}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}
