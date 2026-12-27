// Ritmo e projeção por célula a partir da mesma análise meta x realizado da
// Central (buildShiftCenterGoalAnalysis) e do relógio do turno (shiftClock).
// Nenhum número é inventado: sem meta ou sem tempo decorrido suficiente, a
// projeção fica suspensa e a célula diz o porquê.

const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
export const PACE_STATUS = {
  done: { label: 'Meta alcançada', tone: 'green', rank: 5 },
  on_track: { label: 'No ritmo', tone: 'green', rank: 4 },
  at_risk: { label: 'Em risco', tone: 'amber', rank: 2 },
  off_track: { label: 'Abaixo do ritmo', tone: 'rose', rank: 1 },
  missed: { label: 'Meta não alcançada', tone: 'rose', rank: 0 },
  early: { label: 'Turno no início', tone: 'slate', rank: 6 },
  no_target: { label: 'Sem meta', tone: 'slate', rank: 7 },
};
export const PACE_AT_RISK_PERCENT = 85;

export function paceFor({ produced, target }, clock) {
  const done = num(produced);
  const goal = target == null ? null : num(target);
  const base = { produced: done, target: goal, currentRate: null, neededRate: null, projected: null, projectedAttainment: null };
  if (!(goal > 0)) return { ...base, status: 'no_target' };
  if (done >= goal) return { ...base, status: 'done', currentRate: clock?.elapsedHours > 0 ? done / clock.elapsedHours : null };
  if (!clock || !clock.started) return { ...base, status: 'early' };
  if (clock.ended) return { ...base, status: 'missed' };
  const currentRate = clock.elapsedHours > 0 ? done / clock.elapsedHours : 0;
  const neededRate = clock.remainingHours > 0 ? (goal - done) / clock.remainingHours : null;
  if (!clock.projectable) return { ...base, currentRate, neededRate, status: 'early' };
  const projected = currentRate * clock.totalHours;
  const projectedAttainment = projected / goal * 100;
  return { ...base, currentRate, neededRate, projected, projectedAttainment,
    status: projectedAttainment >= 100 ? 'on_track' : projectedAttainment >= PACE_AT_RISK_PERCENT ? 'at_risk' : 'off_track' };
}

/** Uma linha por célula/unidade com meta ou produção, pior situação primeiro. */
export function buildCellPace(cells = [], clock) {
  return (cells || []).filter(cell => num(cell.target) > 0 || num(cell.produced) > 0).map(cell => ({
    key: `${cell.cell}|${cell.metric_unit || cell.unitLabel || ''}`, cell: cell.cell, metric_unit: cell.metric_unit,
    unitLabel: cell.unitLabel || '', ...paceFor(cell, clock),
  })).sort((a, b) => PACE_STATUS[a.status].rank - PACE_STATUS[b.status].rank
    || (a.projectedAttainment ?? 999) - (b.projectedAttainment ?? 999) || String(a.cell).localeCompare(String(b.cell), 'pt-BR'));
}

/** Projeção por unidade (peças, chapas, metros) para o card de metas. */
export function unitProjection(row, clock) {
  const pace = paceFor({ produced: row.produced, target: row.target }, clock);
  return pace.projected == null ? null : { projected: pace.projected, attainment: pace.projectedAttainment, status: pace.status };
}
