import { analyzeGoalProgress } from '../../supabase/functions/_shared/productionReports/goalProgress.js';
import { buildPeopleControlImpact } from './peopleControlImpact';
import { createRegisteredPeopleTeamReader } from './peopleRegisteredTeam';
import { addCivilDays, daysInclusive } from './peopleCapacityDomain';
const localDayFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
const localDay = value => localDayFormatter.format(new Date(value));

// Read-only planning hypothesis: native cell capacity × available/registered
// people. It never invents a calibrated rate or substitutes a target for capacity.
export function buildOperationalCapacity(data = {}, { from, to, cells = [], shifts = [] } = {}) {
  let length;
  try { length = daysInclusive(from, to); } catch { return []; }
  if (length < 1 || length > 366) return [];
  const nativeCells = (data.cells || []).filter(c => c.active !== false && (!cells.length || cells.includes(c.id) || cells.includes(c.name)));
  const teamReader = createRegisteredPeopleTeamReader(data);
  const context = { goals: (data.goalContext?.goals || []).map(row => ({ ...row, sector_id: row.sector_id || data.sector_id })), calendar: (data.goalContext?.calendar || []).map(row => ({ ...row, sector_id: row.sector_id || data.sector_id })) };
  const buckets = data.goalError ? [] : analyzeGoalProgress([], context, {
    period: { from, to }, cellNames: nativeCells.map(c => c.name), includeInsights: false,
    filters: { sector_id: data.sector_id },
  }).goalBuckets || [];
  const byKey = new Map(buckets.map(b => [JSON.stringify([b.date, b.cell, b.shift, b.metric_unit]), b]));
  const byDayCell = new Map();
  for (const b of buckets) { const key = JSON.stringify([b.date, b.cell]); if (!byDayCell.has(key)) byDayCell.set(key, []); byDayCell.get(key).push(b); }
  const rows = [];
  for (let i = 0; i < length; i++) {
    const day = addCivilDays(from, i);
    for (const cell of nativeCells) {
      const team = teamReader({ from: day, to: day, cells: [cell.id], shifts });
      const dayBuckets = (byDayCell.get(JSON.stringify([day, cell.name])) || []).filter(b => !shifts.length || shifts.includes(b.shift));
      const contexts = new Map(dayBuckets.map(b => [JSON.stringify([b.shift, b.metric_unit]), [b.shift, b.metric_unit]]));
      for (const person of team) if (person.shift !== 'A definir' && !person.shift.includes(',')) {
        if (![...contexts.values()].some(([s]) => s === person.shift)) contexts.set(person.shift, [person.shift, null]);
      }
      if (!contexts.size) contexts.set('pending', [shifts.length === 1 ? shifts[0] : 'A definir', null]);
      for (const [shift, unit] of contexts.values()) {
        const goal = byKey.get(JSON.stringify([day, cell.name, shift, unit]));
        const impact = buildPeopleControlImpact(data, { from: day, to: day, cells: [cell.id], shifts: [shift] }, { teamReader });
        const people = impact.days[0];
        const ambiguous = impact.team.some(p => p.allocation_conflict || p.cell_name.includes(',') || p.shift.includes(','));
        const partialAllocation = impact.team.some(p => p.allocation_partial);
        const nominal = goal?.capacity == null ? null : Number(goal.capacity);
        const ids = new Set(impact.team.map(p => p.id));
        const partials = (data.absences || []).filter(a => ids.has(a.employee_id) && ['confirmed','closed','open'].includes(a.status)
          && (a.type === 'falta_parcial' || a.interval_basis === 'reported_hours')
          && localDay(a.starts_at) <= day && (!a.ends_at || localDay(Date.parse(a.ends_at) - 1) >= day)
          && (!a.cell_id || a.cell_id === cell.id) && (!a.shift || a.shift === shift));
        // Without an individual schedule, a partial day's intersection cannot be
        // guessed from headcount. Keep the automatic estimate pending rather than
        // displaying full capacity for a person known to be absent part of the day.
        const partialPending = partials.length > 0;
        const ratio = people?.registered_people > 0 && !ambiguous && !partialPending && !partialAllocation ? people.available_people / people.registered_people : null;
        rows.push({ id: JSON.stringify([day, cell.id, shift, unit]), date: day, cell: cell.name, cell_id: cell.id, shift, unit,
          goal: goal?.target ?? null, goal_date: goal?.goal_date, nominal_capacity: nominal,
          registered_people: people?.registered_people || 0, available_people: people?.available_people ?? null,
          planned_people: people?.planned_people ?? null, projected_people: people?.projected_people ?? null,
          estimated_capacity: nominal != null && ratio != null ? nominal * ratio : null,
          planned_capacity: nominal != null && people?.registered_people > 0 && !ambiguous && !partialPending && !partialAllocation ? nominal * people.projected_people / people.registered_people : null,
          issue: data.goalError || (partialPending ? 'Falta parcial: confira a jornada na análise por horas.' : ambiguous ? 'Confira a lotação única de cada pessoa.' : partialAllocation ? 'Equipe com participação parcial: confira a capacidade na análise por horas.' : !people?.registered_people ? 'Sem equipe cadastrada neste turno.' : nominal == null ? 'Capacidade nominal não cadastrada nas metas vigentes.' : null),
        });
      }
    }
  }
  return rows;
}
