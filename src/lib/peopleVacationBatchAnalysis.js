import { suggestBatchVacations, batchTeamImpact } from './peopleVacationBatchPlanning';
import { vacationEnd } from './vacationSchedule';
import { prepareVacationProductionImpact, evaluateVacationProductionImpact } from './peopleVacationProductionImpact';

export function analyzeVacationBatch({ data, rows, selected, from, to, cells = [], shifts = [], today, production, suggest = false }) {
  const proposals = suggest ? suggestBatchVacations({ data, selected, from, to, cells, shifts, today }) : rows;
  const valid = proposals.filter(row => Number(row.days) > 0 && vacationEnd(row.start_date, row.days)
    && row.start_date >= from && vacationEnd(row.start_date, row.days) <= to);
  const team = batchTeamImpact(data, valid, { from, to, cells, shifts });
  const prior = [], resources = new Map(), pending = new Set();
  let complete = valid.length > 0;
  for (const row of valid) {
    const end = vacationEnd(row.start_date, row.days);
    const prepared = prepareVacationProductionImpact({ ...production, data, today,
      filters: { from: row.start_date, to: end, cells, shifts } });
    const result = evaluateVacationProductionImpact(prepared, { ...row, end_date: end, additionalVacations: prior });
    complete = complete && result.complete;
    for (const message of result.pending || []) pending.add(message);
    for (const resource of result.rows) {
      const previous = resources.get(resource.id);
      const before = previous ? previous.before_capacity : resource.before_capacity;
      const after = resource.after_capacity;
      resources.set(resource.id, { ...resource, before_capacity: before,
        delta_capacity: typeof before === 'number' && typeof after === 'number' ? after - before : null,
        comparable: resource.comparable && (!previous || previous.comparable) });
    }
    prior.push({ ...row, end_date: end });
  }
  return { rows: proposals, team, production: { complete, rows: [...resources.values()], pending: [...pending] } };
}
