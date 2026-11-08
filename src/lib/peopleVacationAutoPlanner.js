import { registeredPeopleTeam } from './peopleRegisteredTeam';
import { buildPeopleControlImpact } from './peopleControlImpact';
import { addCivilDays, daysInclusive } from './peopleCapacityDomain';
import { validPeopleDateRange } from './peopleDashboardNavigation';
import { acquisitiveVacationNeed, isAllowedVacationStart } from './vacationAcquisitivePeriods';

export function compareVacationScores(a,b) { for(let i=0;i<Math.max(a.length,b.length);i++){const difference=(a[i]||0)-(b[i]||0);if(difference)return difference;}return 0;}

export function vacationProductionPrerequisites({data,from,to,today},{productionSource:source,historicalFrom,historicalTo}={}) {
  const pending=[];
  if(!data?.schedules?.some(row=>row.work_date>=from&&row.work_date<=to))pending.push('Cadastre jornadas individuais na janela proposta.');
  if(!data?.capacity_models?.some(row=>row.validation_status==='validated'&&row.planning_active!==false))pending.push('Confirme um modelo de capacidade validado para o recurso.');
  const historical=source?.state==='ready'&&source.complete===true&&source.sector_id===data?.sector_id&&source.from===historicalFrom&&source.to===historicalTo&&historicalFrom<=historicalTo&&historicalTo<from&&historicalTo<today;
  if(!historical)pending.push('A produção histórica encerrada ainda não foi confirmada neste setor.');
  if(!historical||![...(source?.rows||[]),...(source?.resourceRows||[])].some(row=>row.observed&&Number.isFinite(row.realized_quantity)))pending.push('Sem amostra observada confirmada para comparar a produção.');
  return pending;
}

const cancelled = row => ['cancelled', 'rejected'].includes(row.status);
const overlaps = (a, b) => a.start_date <= b.end_date && a.end_date >= b.start_date;
const civil = value => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(value));
const referenceFor = (data, person, start, end, today) => {
  const employmentIds = new Set((data.employments || []).filter(e => e.employee_id === person.id).map(e => e.id));
  const periods = (data.vacation_periods || []).filter(p => employmentIds.has(p.employment_id))
    .sort((a, b) => String(a.concession_end || '9999').localeCompare(String(b.concession_end || '9999')) || a.id.localeCompare(b.id));
  const regular = periods.find(p => p.acquisition_end < today && start > p.acquisition_end && end <= p.concession_end);
  const period = regular || periods.find(p => !p.concession_end || p.concession_end >= start) || periods.at(-1);
  const employment = (data.employments || []).find(e => e.id === period?.employment_id)
    || (data.employments || []).find(e => e.employee_id === person.id);
  return { employment_id: employment?.id, period_id: period?.id || null,
    approval_kind: period && !regular ? 'emergency' : 'regular',
    reference_pending: !period, deadline: period?.concession_end || null };
};

// Deterministic, bounded staffing heuristic. It evaluates every possible start,
// prioritizes regular acquisition/concession windows, then minimizes simultaneous
// absences by cell/shift. Suggestions are never persisted or approved here.
// mode 'acquisitive': cada pessoa recebe o saldo do período aquisitivo mais antigo
// (até 30 dias), dentro do prazo concessivo, com aviso de 30 dias e início de
// segunda a quarta-feira. mode 'fixed': mesma duração para todos (comportamento original).
export function generateVacationPlan({ data = {}, from, to, days, mode = 'fixed', cells = [], shifts = [], employee = '', today = civil(new Date()), evaluateCandidate, productionCandidateLimit = 8, onProgress } = {}) {
  const acquisitive = mode === 'acquisitive';
  const length = acquisitive ? 30 : Number(days);
  if (!validPeopleDateRange(from, to) || daysInclusive(from, to) > 366 || (!acquisitive && (!Number.isInteger(length) || length < 1 || length > 61)))
    throw new Error('Defina uma janela de até 366 dias e férias de 1 a 61 dias.');
  if (!acquisitive && daysInclusive(from, to) < length) throw new Error('A janela precisa comportar todos os dias de férias.');
  const filters = { from, to, cells, shifts };
  const team = registeredPeopleTeam(data, filters);
  const ids = new Set(team.map(p => p.id));
  const existing = (data.vacations || []).filter(v => ids.has(v.employee_id) && !cancelled(v));
  const groups = [];
  const cellNames = [...new Set(team.flatMap(p => p.cell_name.split(', ')).filter(v => v !== 'A definir'))];
  const shiftNames = [...new Set(team.flatMap(p => p.shift.split(', ')).filter(v => v !== 'A definir'))];
  for (const cell of cellNames) for (const shift of shiftNames) {
    const roster = registeredPeopleTeam(data, { from, to, cells: [cell], shifts: [shift] }).filter(p => ids.has(p.id));
    if (roster.length) groups.push({ key: `${cell}/${shift}`, cell, shift, ids: new Set(roster.map(p => p.id)) });
  }
  if (team.some(p => p.cell_name === 'A definir' || p.shift === 'A definir') || !groups.length)
    groups.push({ key: 'selected-team', cell: 'Equipe selecionada', shift: 'Contexto a conferir', ids, context_pending: true });

  const dates = Array.from({ length: daysInclusive(from, to) }, (_, i) => addCivilDays(from, i));
  const unavailable = new Map(dates.map(day => [day, new Set(existing.filter(v => v.start_date <= day && v.end_date >= day).map(v => v.employee_id))]));
  for (const absence of data.absences || []) {
    if (!ids.has(absence.employee_id) || !['confirmed', 'closed', 'open'].includes(absence.status) || !absence.starts_at) continue;
    if (!['falta', 'afastamento'].includes(absence.type) && !(absence.source === 'manual_daily_report' && absence.interval_basis === 'work_date')) continue;
    const first = civil(absence.starts_at), last = absence.ends_at ? civil(new Date(Date.parse(absence.ends_at) - 1)) : to;
    for (const date of dates) if (date >= first && date <= last) unavailable.get(date).add(absence.employee_id);
  }
  const counts = new Map(groups.map(group => [group.key, new Map(dates.map(day => [day, [...unavailable.get(day)].filter(id => group.ids.has(id)).length]))]));
  const count = (group, day) => counts.get(group.key).get(day);
  const beforeDays = new Map(dates.map(day => [day, new Set(unavailable.get(day))]));
  const needs = new Map(acquisitive ? team.map(p => [p.id, acquisitiveVacationNeed(data, p, { from, to, today })]) : []);
  const selected = team.filter(p => !employee || employee === p.id).sort((a, b) => {
    const deadline = p => (acquisitive ? needs.get(p.id)?.deadline : referenceFor(data, p, from, addCivilDays(from, length - 1), today).deadline) || '9999';
    return deadline(a).localeCompare(deadline(b)) || a.name.localeCompare(b.name, 'pt-BR') || a.id.localeCompare(b.id);
  });
  const suggestions = [], skipped = [];
  for (const person of selected) {
    const need = needs.get(person.id);
    if (acquisitive && need?.skip) { skipped.push({ employee_id: person.id, name: person.name, reason: need.skip }); continue; }
    const personLength = acquisitive ? need.days : length;
    if (!acquisitive && existing.some(v => v.employee_id === person.id && overlaps(v, { start_date: from, end_date: to }))) {
      skipped.push({ employee_id: person.id, name: person.name, reason: 'Já possui férias salvas nesta janela; o registro foi preservado.' });
      continue;
    }
    const affected = groups.filter(g => g.ids.has(person.id));
    let best;
    const candidates=[];
    for (let offset = 0; offset <= dates.length - personLength; offset++) {
      const start = dates[offset], end = dates[offset + personLength - 1];
      if (acquisitive && (start < need.windowStart || start > need.windowEnd || !isAllowedVacationStart(start)
        || (need.approval_kind === 'regular' && end > need.deadline))) continue;
      const interval = dates.slice(offset, offset + personLength);
      if (interval.some(day => unavailable.get(day).has(person.id))) continue;
      const reference = acquisitive
        ? { employment_id: need.employment_id, period_id: need.period_id, approval_kind: need.approval_kind, reference_pending: false,
            deadline: need.deadline, acquisition_start: need.period.acquisition_start, acquisition_end: need.period.acquisition_end, derived_period: need.derived_period }
        : referenceFor(data, person, start, end, today);
      let worst = 1, crowding = 0;
      for (const group of affected) for (const day of interval) {
        const absent = count(group, day) + 1;
        worst = Math.min(worst, (group.ids.size - absent) / group.ids.size);
        crowding += absent * absent / group.ids.size;
      }
      const score = [reference.approval_kind === 'emergency' ? 1 : 0, -worst, crowding, offset];
      const candidate = { employee_id: person.id, name: person.name, corporate_id: person.corporate_id, start_date: start, end_date: end, days: personLength, score, ...reference,
          impact: affected.map(group => ({ cell: group.cell, shift: group.shift, context_pending: !!group.context_pending,
            registered_people: group.ids.size,
            before: Math.min(...interval.map(day => group.ids.size - count(group, day))),
            after: Math.min(...interval.map(day => group.ids.size - count(group, day) - 1)) })) };
      candidates.push(candidate);
      if (!best || compareVacationScores(candidate.score,best.score)<0) best=candidate;
    }
    if (best && evaluateCandidate) {
      const evaluated=candidates.sort((a,b)=>compareVacationScores(a.score,b.score)).slice(0,Math.max(1,Math.min(8,Number(productionCandidateLimit)||8))).map(candidate=>({...candidate,production_impact:evaluateCandidate({...candidate,additionalVacations:[...suggestions]})}));
      const bases=new Set(evaluated.map(candidate=>candidate.production_impact?.score_basis));
      const sameBasis=bases.size===1&&['goal_deficit','model_loss'].includes([...bases][0]);
      const comparable=evaluated.length>0&&sameBasis&&evaluated.every(candidate=>candidate.production_impact?.complete&&Number.isFinite(candidate.production_impact.score));
      const basisPending=sameBasis?[]:[bases.size>1?'As janelas avaliadas usam bases produtivas diferentes; a sugestão mantém a cobertura da equipe.':'A base do indicador produtivo não foi confirmada; a sugestão mantém a cobertura da equipe.'];
      const ranked=comparable?evaluated.sort((a,b)=>compareVacationScores([a.score[0],a.production_impact.score,...a.score.slice(1)],[b.score[0],b.production_impact.score,...b.score.slice(1)])):evaluated;
      const chosen=comparable?ranked[0]:evaluated.find(candidate=>candidate.start_date===best.start_date)||best;
      best={...chosen,production_ranked:comparable,production_candidates:evaluated.length,production_pending:[...new Set([...evaluated.flatMap(candidate=>candidate.production_impact?.pending||[]),...basisPending])]};
    }
    if (!best) { skipped.push({ employee_id: person.id, name: person.name, reason: acquisitive
      ? `Não há início livre (segunda a quarta) entre ${need.windowStart.split('-').reverse().join('/')} e ${need.windowEnd.split('-').reverse().join('/')} para ${personLength} dias.`
      : 'Não há uma janela livre com a duração solicitada.' }); continue; }
    suggestions.push(best);
    onProgress?.({completed:suggestions.length+skipped.length,total:selected.length});
    for (const date of dates) if (date >= best.start_date && date <= best.end_date) {
      unavailable.get(date).add(person.id);
      for (const group of affected) counts.get(group.key).set(date, count(group, date) + 1);
    }
  }
  const groupImpact = groups.map(group => {
    const peak = map => Math.max(...dates.map(day => [...map.get(day)].filter(id => group.ids.has(id)).length));
    return { cell: group.cell, shift: group.shift, registered_people: group.ids.size, context_pending: !!group.context_pending,
      before: group.ids.size - peak(beforeDays), after: group.ids.size - peak(unavailable) };
  });
  const baseline = buildPeopleControlImpact(data, filters);
  return { suggestions, skipped, groups: groupImpact, registered_people: team.length,
    before: baseline.days.length ? Math.min(...baseline.days.map(d => d.projected_people)) : null,
    after: Math.min(...dates.map(day => team.length - unavailable.get(day).size)),
    from, to, days: acquisitive ? null : length, mode, workspace_revision: data.config?.revision ?? null };
}
