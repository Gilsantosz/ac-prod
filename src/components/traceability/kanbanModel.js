/**
 * Regras de exibição do Kanban de produção: resumo de cada lote, indicadores,
 * filtros e agrupamentos. Funções puras para o quadro, o painel do lote e o Modo TV.
 */
import { KANBAN_STAGES, STAGE_NEXT, translateStage } from '@/hooks/useTraceability';

export const STAGE_ACCENTS = {
  imported: '#64748b',
  released: '#0284c7',
  cut: '#ea580c',
  edge: '#2563eb',
  drill: '#0891b2',
  cnc: '#9333ea',
  joinery: '#d97706',
  separation: '#0d9488',
  packaging: '#16a34a',
  waiting_shipping: '#4f46e5',
  shipping: '#7c3aed',
  completed: '#059669',
};

/** Lote sem nenhuma leitura nova por este tempo aparece como "parado". */
export const IDLE_ALERT_HOURS = 48;

const HOUR = 36e5;

function toTime(value) {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : null;
}

/**
 * Momento da última leitura de coleta do lote. Datas de criação ou atualização
 * do lote não contam: baixas externas e sincronizações mudam essas datas sem
 * dizer quando o lote andou de verdade. Sem leitura, devolve null.
 */
export function lastMovementAt(lot = {}) {
  const readings = Array.isArray(lot.production_stage_readings) ? lot.production_stage_readings : [];
  const candidates = [
    lot.latest_reading?.created_at,
    ...readings.map((reading) => reading?.created_at),
  ].map(toTime).filter((time) => time !== null);
  return candidates.length ? Math.max(...candidates) : null;
}

export function formatIdle(hours) {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return 'sem leitura';
  if (hours < 1) return 'agora';
  if (hours < 24) return `${Math.floor(hours)}h`;
  const days = Math.floor(hours / 24);
  const rest = Math.floor(hours % 24);
  return rest ? `${days}d ${rest}h` : `${days}d`;
}

const stageLabel = (code) => KANBAN_STAGES.find((stage) => stage.code === code)?.label;

function routeHas(lot, names, itemFlag) {
  const route = lot.route_progress || [];
  const items = lot.production_lot_items || lot.lot_items || [];
  return route.some((step) => names.includes(String(step.stage_code || step.step_name || '').toLowerCase()))
    || items.some((item) => item?.[itemFlag]);
}

/** Tudo o que o cartão, o painel do lote e o Modo TV mostram de um lote. */
export function summarizeLot(lot = {}, now = Date.now()) {
  const order = lot.production_orders || {};
  const items = lot.production_lot_items || lot.lot_items || [];
  const progress = lot.traceability_progress || {};
  const steps = (lot.route_progress || []).map((step, index) => {
    const total = Number(step.total || 0);
    const done = Number(step.collected || 0);
    return {
      key: step.id || `${step.step_order ?? index}-${step.step_name}`,
      label: translateStage(step.step_name),
      done,
      total,
      state: total > 0 && done >= total ? 'done' : done > 0 ? 'partial' : 'pending',
    };
  });
  const operationsTotal = steps.reduce((sum, step) => sum + step.total, 0);
  const operationsDone = steps.reduce((sum, step) => sum + step.done, 0);
  const pieces = Number(progress.total || items.length || lot.planned_quantity || 0);
  const completedPieces = Number(progress.completed || 0);
  const pendingPieces = Number(progress.pending ?? Math.max(0, pieces - completedPieces));
  const percent = Math.max(0, Math.min(100, Math.round(Number(progress.percent || 0))));
  const dueDate = order.delivery_date || order.finalization_date || null;
  const isCompleted = lot.current_stage === 'completed';
  const isLate = Boolean(dueDate && toTime(dueDate) !== null && toTime(dueDate) < now && !isCompleted);
  const movedAt = lastMovementAt(lot);
  const idleHours = movedAt === null ? null : Math.max(0, (now - movedAt) / HOUR);
  const nextStage = isCompleted ? null : STAGE_NEXT[lot.current_stage] || null;
  return {
    id: lot.id,
    code: lot.lot_code || '—',
    customer: order.customer_trade_name || order.customer_name || lot.customer_name || 'Cliente não informado',
    orderNumber: order.order_number || order.order_code || lot.order_number || '',
    loadCode: lot.pcp_order_load_code || '',
    generalLot: lot.pcp_import_batch?.general_lot_code || '',
    stage: lot.current_stage,
    stageLabel: stageLabel(lot.current_stage) || translateStage(lot.current_stage),
    currentStep: translateStage(lot.current_step),
    currentCell: lot.current_cell ? translateStage(lot.current_cell) : '',
    pieces,
    completedPieces,
    pendingPieces,
    percent,
    steps,
    operationsTotal,
    operationsDone,
    dueDate,
    isBlocked: lot.status === 'blocked',
    blockedReason: lot.blocked_reason || '',
    isLate,
    isCompleted,
    idleHours,
    hasReading: idleHours !== null,
    idleLabel: formatIdle(idleHours),
    isIdle: !isCompleted && idleHours !== null && idleHours >= IDLE_ALERT_HOURS,
    hasCnc: routeHas(lot, ['cnc', 'usinagem'], 'requires_cnc'),
    hasJoinery: routeHas(lot, ['joinery', 'marcenaria'], 'requires_joinery'),
    nextStage,
    nextLabel: nextStage ? stageLabel(nextStage) : '',
  };
}

export const LOT_FILTERS = [
  { key: 'all', label: 'Todos', test: () => true },
  { key: 'blocked', label: 'Bloqueados', test: (s) => s.isBlocked },
  { key: 'late', label: 'Atrasados', test: (s) => s.isLate },
  { key: 'idle', label: `Parados +${IDLE_ALERT_HOURS}h`, test: (s) => s.isIdle },
  { key: 'cnc', label: 'Com CNC', test: (s) => s.hasCnc },
  { key: 'joinery', label: 'Com marcenaria', test: (s) => s.hasJoinery },
];

export function filterTest(key) {
  return (LOT_FILTERS.find((filter) => filter.key === key) || LOT_FILTERS[0]).test;
}

export function matchesSearch(summary, query) {
  const clean = String(query || '').trim().toLowerCase();
  if (!clean) return true;
  return [summary.code, summary.customer, summary.orderNumber, summary.loadCode, summary.generalLot]
    .some((value) => String(value || '').toLowerCase().includes(clean));
}

export const GROUP_MODES = [
  { key: 'cover', label: 'Cliente' },
  { key: 'load', label: 'Carga' },
  { key: 'batch', label: 'Lote geral' },
  { key: 'none', label: 'Sem grupo' },
];

function groupKey(lot, summary, mode) {
  if (mode === 'cover') {
    return lot.customer_cover_id
      ? { key: `cover-${lot.customer_cover_id}`, name: lot.customer_name || summary.customer }
      : { key: `customer-${summary.customer}`, name: summary.customer };
  }
  if (mode === 'load') return summary.loadCode ? { key: `load-${summary.loadCode}`, name: `Carga ${summary.loadCode}` } : { key: 'load-none', name: 'Sem carga' };
  if (mode === 'batch') {
    const id = lot.pcp_import_batch_id || 'none';
    return { key: `batch-${id}`, name: summary.generalLot ? `Lote geral ${summary.generalLot}` : 'Sem lote geral' };
  }
  return { key: 'all', name: '' };
}

/** Agrupa [{ lot, summary }] mantendo a ordem de chegada. */
export function groupLots(entries, mode) {
  const groups = new Map();
  entries.forEach((entry) => {
    const { key, name } = groupKey(entry.lot, entry.summary, mode);
    if (!groups.has(key)) groups.set(key, { key, name, entries: [] });
    groups.get(key).entries.push(entry);
  });
  return [...groups.values()].map((group) => {
    const pieces = group.entries.reduce((sum, entry) => sum + entry.summary.pieces, 0);
    const total = group.entries.reduce((sum, entry) => sum + entry.summary.operationsTotal, 0);
    const done = group.entries.reduce((sum, entry) => sum + entry.summary.operationsDone, 0);
    return { ...group, pieces, percent: total ? Math.round((done * 100) / total) : 0 };
  });
}

/** Prioridade de atenção: bloqueado, atrasado, parado e depois o mais antigo. */
export function attentionRank(summary) {
  if (summary.isBlocked) return 0;
  if (summary.isLate) return 1;
  if (summary.isIdle) return 2;
  return 3;
}

export function computeBoardKpis(summaries) {
  const active = summaries.filter((summary) => !summary.isCompleted);
  const activePieces = active.reduce((sum, summary) => sum + summary.pieces, 0);
  const pendingPieces = active.reduce((sum, summary) => sum + summary.pendingPieces, 0);
  return {
    total: summaries.length,
    active: active.length,
    activePieces,
    pendingPieces,
    blocked: summaries.filter((summary) => summary.isBlocked).length,
    late: summaries.filter((summary) => summary.isLate).length,
    idle: summaries.filter((summary) => summary.isIdle).length,
    completed: summaries.length - active.length,
  };
}

export function share(part, whole) {
  return whole > 0 ? Math.round((part * 100) / whole) : 0;
}
