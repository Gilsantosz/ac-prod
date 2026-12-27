// Capacidade pelos lotes do PCP: quanto cada etapa precisa entregar para passar a meta da linha,
// lido do roteiro de cada peça, e quando os lotes terminam com a equipe disponível.
//
// A meta cadastrada nunca muda aqui, e não é capacidade: a capacidade vem das máquinas (capacidade real × horas ×
// pessoas). O cálculo compara o necessário com as duas. O banco conta as peças
// (cap_lot_*); o plano de corte roda neste computador, uma vez por lote, e fica salvo para todos.
import { CUT_PLAN_VERSION } from '@/lib/cutPlanEngine.mjs';
import { capacityLotRpc, fetchCapacityRelease } from '@/lib/capacityEngineService';

const num = (value) => (value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
// Etapa → operação do roteiro (mesma tabela de private.cap_route_key).
const ROUTE_KEYS = { corte: 'cut', colagem: 'edge', furacao: 'drill', usinagem: 'machining', marcenaria: 'joinery', separacao: 'separation', embalagem: 'packaging' };
export const routeKey = (stageCode) => ROUTE_KEYS[stageCode] ?? (/^montagem/.test(stageCode ?? '') ? 'all' : 'other');

export const chosenLots = (board) => (board?.lots?.lots ?? []).filter((lot) => lot.chosen);
export const openLots = (board) => (board?.lots?.lots ?? []).filter((lot) => lot.open);

/** Meta da linha: a meta da última etapa em peças (a Embalagem). */
export function lineGoal(board) {
  const stages = (board?.stages ?? []).filter((stage) => (stage.unit ?? 'pecas') === 'pecas' && num(stage.target) > 0);
  const last = stages.find((stage) => stage.stage_code === 'embalagem') ?? stages.at(-1);
  return last ? num(last.target) : null;
}

/** Fração das peças dos lotes que passa em cada etapa (lote com mais peças pendentes pesa mais). */
function pieceShares(lots) {
  const planned = lots.filter((lot) => lot.route_load && Number(lot.route_load.all) > 0);
  const pending = planned.reduce((sum, lot) => sum + (num(lot.pending) ?? 0), 0);
  const weight = (lot) => (pending > 0 ? num(lot.pending) ?? 0 : Number(lot.route_load.all));
  const total = planned.reduce((sum, lot) => sum + weight(lot), 0);
  return (key) => (total > 0 ? planned.reduce((sum, lot) => sum + weight(lot) * (num(lot.route_load[key]) ?? 0) / Number(lot.route_load.all), 0) / total : null);
}

/**
 * Leitura do painel por etapa. need = o que a etapa precisa entregar, na unidade dela, para a linha passar a meta;
 * needPieces = as mesmas unidades lidas como peças; load = necessário ÷ meta da etapa; use = necessário ÷ capacidade
 * das máquinas com a equipe completa (o quanto da capacidade os lotes ocupam).
 */
export function stageNeeds(board) {
  const goal = lineGoal(board);
  const share = pieceShares(chosenLots(board));
  return (board?.stages ?? []).map((stage) => {
    const perPiece = num(stage.per_piece), target = num(stage.target), available = num(stage.available), nominal = num(stage.nominal);
    const need = board?.by_lot && goal != null && perPiece != null ? goal * perPiece : null;
    const part = board?.by_lot ? share(routeKey(stage.stage_code)) : null;
    const state = need == null ? 'unknown' : need === 0 ? 'none'
      : nominal == null && available == null ? 'no_rate'            // falta a capacidade das máquinas na unidade da etapa
      : nominal != null && nominal < need * 0.995 ? 'machine_short' // nem com a equipe completa as máquinas fazem o necessário
        : available < need * 0.995 ? 'staff_short'                  // as máquinas fazem, falta gente
          : target != null && target < need * 0.995 ? 'goal_short'  // capacidade e gente cobrem, mas a meta da etapa é menor
            : 'ok';
    return { ...stage, target, available, nominal, need, needPieces: need != null && part != null ? goal * part : null, share: part,
      load: need != null && target > 0 ? need / target : null, use: need != null && nominal > 0 ? need / nominal : null, state };
  });
}

/**
 * Resumo da linha: quantas peças as máquinas passam com a equipe completa (a capacidade), a etapa que mais ocupa a
 * capacidade, quais não alcançam o necessário e quem está sem ninguém na escala (falta de gente não é falta de máquina).
 */
export function lineSummary(board) {
  const all = stageNeeds(board).filter((stage) => stage.need > 0);
  const capable = all.filter((stage) => stage.nominal > 0), goal = lineGoal(board);
  const byMachines = capable.length ? Math.min(...capable.map((stage) => stage.nominal / Number(stage.per_piece))) : null;
  const tight = capable.filter((stage) => stage.need !== goal || stage.use > 1).sort((a, b) => b.use - a.use)[0] ?? null;
  return { goal, byMachines, tight, short: all.filter((stage) => stage.state === 'machine_short').map((stage) => stage.stage_code),
    noCapacity: all.filter((stage) => stage.state === 'no_rate').map((stage) => stage.stage_code),
    unstaffed: capable.filter((stage) => !(stage.available > 0)).map((stage) => stage.stage_code) };
}

// ---------------------------------------------------------------- prazo
/**
 * Termina quando a última etapa entrega a última peça. Turno a turno, cada etapa anda o que tem disponível, mas nunca
 * passa das etapas anteriores: peça que ainda não foi cortada não pode ser colada nem embalada.
 */
export function simulateFinish(forecast, field = 'available') {
  const stages = (forecast?.stages ?? []).filter((stage) => num(stage.required) > 0);
  if (!stages.length) return { finish: null, stages: [], done: false };
  const progress = stages.map((stage) => 1 - Math.min(1, Math.max(0, (num(stage.pending) ?? 0) / Number(stage.required))));
  const finish = stages.map((_, index) => (progress[index] >= 1 - 1e-9 ? 'done' : null));
  for (const shift of forecast.shifts ?? []) {
    let upstream = 1;
    stages.forEach((stage, index) => {
      const able = progress[index] + (num(shift[field]?.[stage.stage_code]) ?? 0) / Number(stage.required);
      progress[index] = Math.min(1, Math.max(progress[index], Math.min(upstream, able)));
      upstream = Math.min(upstream, progress[index]);
      if (!finish[index] && progress[index] >= 1 - 1e-9) finish[index] = { date: shift.date, shift_code: shift.shift_code };
    });
    if (finish.every(Boolean)) break;
  }
  const done = finish.every(Boolean);
  const last = done ? finish.filter((x) => x !== 'done').sort((a, b) => `${a.date}${a.shift_code}`.localeCompare(`${b.date}${b.shift_code}`)).at(-1) ?? 'done' : null;
  return { finish: last, done, stages: stages.map((stage, index) => ({ stage_code: stage.stage_code, finish: finish[index], progress: progress[index] })) };
}

const pendingWithout = (forecast, field) => (forecast?.stages ?? []).filter((stage) => num(stage.pending) > 0
  && !(forecast.shifts ?? []).some((shift) => num(shift[field]?.[stage.stage_code]) > 0)).map((stage) => stage.stage_code);
/** Etapas dos lotes que nem com a equipe completa produzem: falta a capacidade das máquinas. */
export const stagesWithoutCapacity = (forecast) => pendingWithout(forecast, 'full');
/** Etapas dos lotes que não têm ninguém na escala em nenhum turno do período. */
export function unstaffedStages(forecast) {
  const noGoal = new Set(stagesWithoutCapacity(forecast));
  return pendingWithout(forecast, 'available').filter((code) => !noGoal.has(code));
}

export const fetchLotForecast = ({ from, days = 14, batches = null, signal }) => capacityLotRpc('cap_lot_forecast_v1', { p_from: from, p_days: days, p_batches: batches }, { signal });
export const fetchBoardSuggestions = ({ date, shiftCode, batches = null, signal }) => capacityLotRpc('cap_board_suggestions_v1', { p_date: date, p_shift_code: shiftCode, p_batches: batches }, { signal });
export const fetchLotPlans = ({ batches = null, signal } = {}) => capacityLotRpc('cap_lot_plans_v1', { p_batches: batches }, { signal });
export const saveLotScope = ({ mode, batches = [], cut = null }) => capacityLotRpc('cap_lot_scope_save_v1', { p_mode: mode, p_batches: batches, p_cut: cut });

// ---------------------------------------------------------------- plano de corte
/** Linhas do motor a partir das peças agrupadas do banco: a 1ª medida do PCP corre no comprimento (veio) da chapa. */
export const cutRows = (source) => (source?.materials ?? []).flatMap((group) => (group.pieces ?? []).map(([length, width, quantity]) => ({
  material: group.material, thickness: group.thickness, length, width, quantity })));

const round = (value, digits = 4) => Number(Number(value || 0).toFixed(digits));
/** Só o resumo vai para o banco; o desenho das chapas é refeito quando alguém abre. */
export const cutSummary = (plan) => ({ version: plan.version, materials: plan.materials.filter((m) => m.pieces > 0).map((m) => ({
  material: m.material, thickness: m.thickness, pieces: m.pieces + m.unmeasured, sheets: m.sheets, sheet_m2: round(m.sheetAreaM2), area_m2: round(m.areaM2),
  offcut_m2: round(m.offcutM2), scrap_m2: round(m.scrapM2), grain: m.grain, from_offcut: m.stockOffcut })) });

/** Roda o motor num Web Worker (ou direto, onde não existe). */
export function runCutPlan(rows, settings, { signal } = {}) {
  if (typeof Worker === 'undefined') return import('@/lib/cutPlanEngine.mjs').then(({ planLot }) => planLot(rows, settings));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./cutPlan.worker.js', import.meta.url), { type: 'module' });
    const finish = (settle, value) => { worker.terminate(); signal?.removeEventListener('abort', abort); settle(value); };
    const abort = () => finish(reject, new DOMException('O cálculo foi cancelado.', 'AbortError'));
    if (signal?.aborted) { abort(); return; }
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => (data.error ? finish(reject, new Error(data.error)) : finish(resolve, data.result));
    worker.onerror = () => finish(reject, new Error('Não foi possível montar o plano de corte.'));
    worker.postMessage({ requestId: 1, rows, settings });
  });
}

export async function loadCutPlan({ batchId, signal }) {
  const source = await capacityLotRpc('cap_lot_pieces_v1', { p_batch: batchId }, { signal });
  return runCutPlan(cutRows(source), source.cut_settings ?? {}, { signal });
}

export const needsPlan = (lot) => lot.chosen && (!lot.planned || lot.stale || lot.sheets == null || Number(lot.cut_version ?? 0) < CUT_PLAN_VERSION);

/** Prepara um lote: conta o roteiro, monta o corte e guarda. Sem plano de corte válido, guarda ao menos o roteiro. */
export async function prepareLotPlan(batchId, { signal } = {}) {
  let cut = null;
  try { cut = cutSummary(await loadCutPlan({ batchId, signal })); }
  catch (error) { if (error?.name === 'AbortError' || error?.code === 'SECTOR_CONTEXT_CHANGED') throw error; }
  try { return await capacityLotRpc('cap_lot_plan_save_v1', { p_batch: batchId, p_cut: cut }, { signal }); }
  catch (error) {
    if (cut && /plano de corte/.test(error?.message ?? '')) return capacityLotRpc('cap_lot_plan_save_v1', { p_batch: batchId, p_cut: null }, { signal });
    throw error;
  }
}

/** Depois da importação do PCP: deixa o lote pronto para a Capacidade. Nunca atrapalha nem falha a importação. */
export async function prepareImportedLot(batchId) {
  try {
    if ((await fetchCapacityRelease()).lotsReady) await prepareLotPlan(batchId);
  } catch { /* quem abrir a Capacidade prepara o lote */ }
}
