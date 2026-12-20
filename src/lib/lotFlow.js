// Fluxo dos lotes em produção e produção do dia por etapa.
//
// Responde, com leituras que o sistema já faz, o que o chão de fábrica pergunta:
// qual lote está andando, quanto dele já foi produzido, quanto está pronto para a
// separação, quanto foi separado e quanto foi embalado — e, por etapa, quanto saiu
// hoje, de qual lote, contra a meta do turno.
//
// Fontes (nenhuma consulta nova no banco):
// - lotes abertos: get_shift_center_summary_v1 (mesmo resumo da Central do Turno);
// - andamento por etapa do lote e de cada pedido: get_lot_route_stage_progress;
// - número e cliente dos pedidos: production_lots;
// - produção do dia: production_entries já normalizados pela análise de metas
//   (cada bipagem grava o lote geral em pcp_import_batch_id).
//
// Unidades nunca são somadas entre si: o lote é acompanhado em peças; cada etapa
// mostra a própria unidade (Corte em chapas, Bordo em metros, demais em peças).
import { ROUTE_STAGES, sameName, stageCodeForCell } from '@/lib/shiftCenter';
import { paceFor, PACE_STATUS } from '@/lib/shiftCenterPace';
import { formatHours } from '@/lib/shiftClock';

export const PRODUCTION_STAGE_CODES = Object.freeze(['cut', 'edge', 'drill', 'cnc', 'joinery']);
export const FLOW_ACTIVE_MINUTES = 30;
const STAGE_LABEL = Object.fromEntries(ROUTE_STAGES.map(stage => [stage.code, stage.label]));
const STAGE_INDEX = Object.fromEntries(ROUTE_STAGES.map((stage, index) => [stage.code, index]));
const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
const percent = (done, total) => (total > 0 ? Math.round((Math.min(done, total) / total) * 1000) / 10 : null);
const fmt = value => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const instant = value => { const time = Date.parse(value || ''); return Number.isFinite(time) ? time : null; };
const completedOf = stage => Math.max(0, Math.min(num(stage.required_pieces), num(stage.completed_pieces ?? stage.effective_completed_pieces)));

export const ORDER_STATE = Object.freeze({
  packed: { label: 'Embalado', tone: 'good', rank: 6 },
  packing: { label: 'Embalando', tone: 'info', rank: 5 },
  separated: { label: 'Separado', tone: 'info', rank: 4 },
  separating: { label: 'Separando', tone: 'info', rank: 3 },
  ready: { label: 'Pronto para separar', tone: 'go', rank: 2 },
  replacement: { label: 'Aguardando reposição', tone: 'warn', rank: 1 },
  production: { label: 'Em produção', tone: 'none', rank: 0 },
});
const RELEASED = new Set(['ready', 'separating', 'separated', 'packing', 'packed']);

/**
 * Situação de um pedido pelas etapas do seu roteiro (lot_stages do pedido).
 * Pronto para separar = todas as etapas produtivas que as peças do pedido exigem
 * concluídas e nenhuma peça aguardando reposição.
 */
export function orderFlowState(stages = []) {
  const byCode = new Map((stages || []).filter(stage => num(stage.required_pieces) > 0).map(stage => [stage.stage_code, stage]));
  if (!byCode.size) return null;
  const pieces = Math.max(...[...byCode.values()].map(stage => num(stage.required_pieces)));
  let required = 0, completed = 0, pending = 0;
  for (const code of PRODUCTION_STAGE_CODES) {
    const stage = byCode.get(code);
    if (!stage) continue;
    required += num(stage.required_pieces);
    completed += completedOf(stage);
    pending = Math.max(pending, num(stage.required_pieces) - completedOf(stage));
  }
  const replacement = Math.max(0, ...[...byCode.values()].map(stage => num(stage.replacement_pending_pieces)));
  const separation = byCode.get('separation'), packaging = byCode.get('packaging');
  const separated = separation ? completedOf(separation) : 0;
  const packed = packaging ? completedOf(packaging) : 0;
  const productionDone = completed >= required && replacement === 0;
  const state = packaging && packed >= num(packaging.required_pieces) ? 'packed'
    : packed > 0 ? 'packing'
      : separation && separated >= num(separation.required_pieces) ? 'separated'
        : separated > 0 ? 'separating'
          : productionDone ? 'ready'
            : replacement > 0 ? 'replacement' : 'production';
  return {
    pieces, state, replacement, missing: Math.max(pending, replacement),
    production: { required, completed, percent: required > 0 ? percent(completed, required) : 100 },
    separated: separation ? { pieces: separated, required: num(separation.required_pieces), percent: percent(separated, num(separation.required_pieces)) } : null,
    packed: packaging ? { pieces: packed, required: num(packaging.required_pieces), percent: percent(packed, num(packaging.required_pieces)) } : null,
  };
}

function stageCodeOfEntry(entry) {
  return stageCodeForCell(entry.cell) || stageCodeForCell(entry.process_step) || stageCodeForCell(entry.step_code) || null;
}

/**
 * Um lote aberto com tudo o que o card, o roteiro e os pedidos mostram.
 * `route` ausente (ainda carregando ou com falha) mantém o lote visível, sem números
 * do roteiro: nada é estimado para cobrir a falta.
 */
export function buildLotFlow({ lot, route = null, orders = [], entries = [], now = Date.now() }) {
  const totalParts = num(lot.total_parts);
  const meta = new Map((orders || []).map(order => [order.id, order]));
  const stages = ROUTE_STAGES.map(stage => {
    const row = (route?.batch_stages || []).find(item => item.stage_code === stage.code);
    const required = num(row?.required_pieces);
    const replacement = Math.min(required, num(row?.replacement_pending_pieces));
    const completed = row ? completedOf(row) : 0;
    return { code: stage.code, label: stage.label, required, completed, replacement,
      pending: Math.max(0, required - completed - replacement), progress: percent(completed, required) };
  });
  const production = stages.filter(stage => PRODUCTION_STAGE_CODES.includes(stage.code))
    .reduce((sum, stage) => ({ required: sum.required + stage.required, completed: sum.completed + stage.completed }), { required: 0, completed: 0 });
  const orderRows = Object.entries(route?.lot_stages || {}).map(([id, list]) => {
    const flow = orderFlowState(list);
    if (!flow) return null;
    const info = meta.get(id) || {};
    return { id, order: info.order || info.lotCode || '', customer: info.customer || '', ...flow };
  }).filter(Boolean).sort((a, b) => String(a.order).localeCompare(String(b.order), 'pt-BR', { numeric: true }));
  const pieces = totalParts || orderRows.reduce((sum, row) => sum + row.pieces, 0);
  const releasedRows = orderRows.filter(row => RELEASED.has(row.state));
  const releasedPieces = releasedRows.reduce((sum, row) => sum + row.pieces, 0);
  const separation = stages.find(stage => stage.code === 'separation');
  const packaging = stages.find(stage => stage.code === 'packaging');
  const replacementRows = orderRows.filter(row => row.replacement > 0);
  const heaviest = stages.filter(stage => PRODUCTION_STAGE_CODES.includes(stage.code) && stage.pending + stage.replacement > 0)
    .sort((a, b) => (b.pending + b.replacement) - (a.pending + a.replacement) || STAGE_INDEX[a.code] - STAGE_INDEX[b.code])[0] || null;
  // Etapas com bipagem do lote nos últimos 30 min (o lote "está em andamento" nelas).
  const lastByStage = new Map();
  for (const entry of entries) {
    if (entry.pcp_import_batch_id !== lot.batch_id) continue;
    const code = stageCodeOfEntry(entry);
    const time = instant(entry.created_at);
    if (!code || time == null) continue;
    if (!lastByStage.has(code) || time > lastByStage.get(code)) lastByStage.set(code, time);
  }
  const active = [...lastByStage.entries()].filter(([, time]) => now - time <= FLOW_ACTIVE_MINUTES * 60_000)
    .sort((a, b) => STAGE_INDEX[a[0]] - STAGE_INDEX[b[0]]).map(([code]) => STAGE_LABEL[code]);
  const lastActivityAt = lastByStage.size ? new Date(Math.max(...lastByStage.values())).toISOString() : null;
  const loaded = Boolean(route);
  const started = production.completed > 0 || lastByStage.size > 0;
  const packedDone = packaging.required > 0 && packaging.completed >= packaging.required;
  const status = !loaded ? 'loading' : packedDone ? 'packed' : !started ? 'queue' : separation.completed > 0 || packaging.completed > 0 ? 'separating' : 'production';
  return {
    id: lot.batch_id, code: lot.code, customers: num(lot.customers_count), orderCount: orderRows.length || null,
    pieces, createdAt: lot.created_at || null, loaded, started, status, stages, active, lastActivityAt,
    production: { ...production, percent: percent(production.completed, production.required) },
    released: { pieces: releasedPieces, orders: releasedRows.length, percent: loaded ? percent(releasedPieces, pieces) : null },
    separated: separation.required ? { pieces: separation.completed, percent: percent(separation.completed, separation.required) } : null,
    packed: packaging.required ? { pieces: packaging.completed, percent: percent(packaging.completed, packaging.required) } : null,
    replacement: { pieces: replacementRows.reduce((sum, row) => sum + row.replacement, 0), orders: replacementRows.length },
    readyOrders: orderRows.filter(row => row.state === 'ready' || row.state === 'separating'),
    heaviest: heaviest ? { code: heaviest.code, label: heaviest.label, pending: heaviest.pending + heaviest.replacement } : null,
    orders: orderRows,
  };
}

export const LOT_STATUS_LABEL = Object.freeze({
  loading: ['none', 'Consultando roteiro'], queue: ['none', 'Na fila do corte'], production: ['info', 'Em produção'],
  separating: ['info', 'Em separação'], packed: ['good', 'Embalado'],
});

/** Lotes abertos do resumo, do mais antigo para o mais novo (ordem de saída da fábrica). */
export function buildLotFlows({ lots = [], routes = {}, orders = [], entries = [], stalled = null, now = Date.now() } = {}) {
  const stalledByLot = new Map((stalled?.byLot || []).map(row => [row.batchId, row.count]));
  const byBatch = new Map();
  for (const order of orders || []) {
    if (!byBatch.has(order.batchId)) byBatch.set(order.batchId, []);
    byBatch.get(order.batchId).push(order);
  }
  return [...(lots || [])].filter(lot => lot?.batch_id)
    .sort((a, b) => (instant(a.created_at) ?? 0) - (instant(b.created_at) ?? 0) || String(a.code).localeCompare(String(b.code), 'pt-BR', { numeric: true }))
    .map(lot => ({ ...buildLotFlow({ lot, route: routes[lot.batch_id] || null, orders: byBatch.get(lot.batch_id) || [], entries, now }),
      stalled: stalledByLot.get(lot.batch_id) || 0 }));
}

/** Pedidos com todas as peças prontas (para separar agora) e os que estão perto disso. */
export function separationQueue(flows = [], { nearPieces = 10 } = {}) {
  const ready = [], near = [];
  for (const lot of flows) for (const order of lot.orders) {
    if (order.state === 'ready' || order.state === 'separating') ready.push({ lot, order });
    else if (order.state === 'replacement' || (order.state === 'production' && order.missing > 0 && order.missing <= nearPieces)) near.push({ lot, order });
  }
  near.sort((a, b) => a.order.missing - b.order.missing);
  return { ready, near };
}

const HOUR = value => { const match = /^\s*(\d{1,2})/.exec(String(value ?? '')); return match && Number(match[1]) <= 23 ? Number(match[1]) : null; };

/** Por que o percentual da meta não é calculado (mesmas regras dos cards anteriores). */
export const STAGE_SUSPENDED_REASON = {
  unavailable: 'Indisponível: aguardando todas as fontes',
  measurement: 'Medição parcial: falta conferir a base completa',
  unassigned: 'Baixa sem turno informado: volume exibido, atingimento sem base',
  link: 'Confira o vínculo com as metas',
};
function suspendedReason(cell, available) {
  if (!available) return 'unavailable';
  if (!(num(cell.target) > 0) || cell.attainment != null) return null;
  if (num(cell.measurementPending)) return 'measurement';
  // Meta sem nenhum apontamento ainda: 0% e o ritmo seguem valendo.
  if (!num(cell.count)) return null;
  return num(cell.unassignedShiftCount) ? 'unassigned' : 'link';
}

/**
 * Um card por célula/unidade com meta ou produção no recorte: realizado na unidade da
 * célula, meta, situação do ritmo (mesma regra da Central), produção por hora,
 * divisão por lote e qual lote está passando agora.
 * O percentual da meta é o atingimento oficial da análise (volume comparável ÷ metas
 * compatíveis). Sem base completa ou com fonte em falha, ele fica suspenso e o card diz o porquê.
 */
export function buildStageCards({ cells = [], entries = [], clock = null, clockFor = null, lotCodes = new Map(), now = Date.now(), available = true } = {}) {
  return (cells || []).filter(cell => num(cell.target) > 0 || num(cell.produced) > 0).map(cell => {
    const unit = cell.metric_unit;
    const own = (entries || []).filter(entry => sameName(entry.cell, cell.cell) && entry.metric_unit === unit);
    const hourly = new Map();
    const byLot = new Map();
    let pieces = 0, latest = null;
    for (const entry of own) {
      const value = num(entry.produced);
      pieces += num(entry.pieces_quantity) || (unit === 'pieces' ? value : 0);
      const hour = HOUR(entry.hour);
      if (hour != null) hourly.set(hour, (hourly.get(hour) || 0) + value);
      const batch = entry.pcp_import_batch_id || '';
      const lot = byLot.get(batch) || { id: batch, code: batch ? lotCodes.get(batch) || 'Lote' : 'Sem lote', value: 0 };
      lot.value += value; byLot.set(batch, lot);
      const time = instant(entry.created_at);
      if (time != null && batch && (!latest || time > latest.time)) latest = { time, batch };
    }
    // Cada célula projeta sobre os turnos em que ela tem meta (uma meta só do 1º turno não se espalha pelo dia todo).
    const reason = suspendedReason(cell, available);
    const comparable = cell.produced == null ? 0 : num(cell.comparableProduced ?? cell.produced);
    const rawPace = paceFor({ produced: comparable, target: cell.target }, (clockFor && clockFor(cell)) || clock);
    const pace = reason ? { ...rawPace, currentRate: null, neededRate: null, projected: null, projectedAttainment: null, status: 'suspended' } : rawPace;
    const hours = [...hourly.keys()];
    const first = hours.length ? Math.min(...hours) : null, last = hours.length ? Math.max(...hours) : null;
    const target = cell.target == null ? null : num(cell.target);
    return {
      key: `${cell.cell}|${unit}`, cell: cell.cell, stageCode: stageCodeForCell(cell.cell), unit, unitLabel: cell.unitLabel || '',
      produced: num(cell.produced), target,
      attainment: cell.attainment == null ? null : Math.round(num(cell.attainment) * 10) / 10,
      // Meta sem apontamento ainda conta 0%; com base incompleta, nenhum percentual é mostrado.
      share: reason || !(target > 0) ? null : cell.attainment != null ? Math.round(num(cell.attainment) * 10) / 10 : 0,
      reason, measurementPending: num(cell.measurementPending), unassignedShiftCount: num(cell.unassignedShiftCount),
      // Só dias não úteis no recorte: não é falta de meta, é o calendário.
      outsideCalendar: !(target > 0) && num(cell.nonWorkday) > 0 && num(cell.nonWorkday) === num(cell.buckets),
      pieces, pace, status: pace.status,
      hourly: first == null ? [] : Array.from({ length: last - first + 1 }, (_, index) => ({ hour: first + index, value: hourly.get(first + index) || 0 })),
      byLot: [...byLot.values()].sort((a, b) => b.value - a.value),
      nowLot: latest && now - latest.time <= FLOW_ACTIVE_MINUTES * 60_000 ? lotCodes.get(latest.batch) || null : null,
    };
  }).sort((a, b) => (a.stageCode == null ? 99 : STAGE_INDEX[a.stageCode]) - (b.stageCode == null ? 99 : STAGE_INDEX[b.stageCode])
    || String(a.cell).localeCompare(String(b.cell), 'pt-BR'));
}

/** Situação do ritmo para o selo do card (mesma régua da Central: 100% e 85%). */
export function stageStatus(card) {
  const map = { done: ['good', 'Meta atingida', 'green'], on_track: ['good', 'No ritmo', 'green'], at_risk: ['warn', 'Atenção', 'amber'],
    off_track: ['crit', 'Fora do ritmo', 'rose'], missed: ['crit', 'Meta não alcançada', 'rose'], early: ['none', PACE_STATUS.early.label, 'blue'],
    no_target: ['none', card.outsideCalendar ? 'Dia não útil' : 'Sem meta', 'violet'], suspended: ['none', card.reason === 'unavailable' ? 'Indisponível' : 'Sem base', 'violet'] };
  return map[card.status] || map.no_target;
}

/** Atingimento por célula/unidade e dia, a partir dos grupos de meta da análise do período. */
export function buildStageHistory(goalBuckets = [], { dates = [] } = {}) {
  const rows = new Map();
  for (const bucket of goalBuckets || []) {
    if (!dates.includes(bucket.date)) continue;
    const key = `${bucket.cell}|${bucket.metric_unit}`;
    const row = rows.get(key) || { key, cell: bucket.cell, stageCode: stageCodeForCell(bucket.cell), unitLabel: bucket.unitLabel, days: new Map() };
    const day = row.days.get(bucket.date) || { produced: 0, target: 0, comparable: true };
    day.produced += num(bucket.comparableProduced ?? bucket.produced);
    if (num(bucket.target) > 0 && !bucket.measurementPending && !bucket.unavailable) day.target += num(bucket.target);
    row.days.set(bucket.date, day);
    rows.set(key, row);
  }
  return [...rows.values()].map(row => ({ ...row, days: dates.map(date => {
    const day = row.days.get(date);
    return { date, attainment: day && day.target > 0 ? Math.round((day.produced / day.target) * 100) : null };
  }) })).filter(row => row.days.some(day => day.attainment != null))
    .sort((a, b) => (a.stageCode == null ? 99 : STAGE_INDEX[a.stageCode]) - (b.stageCode == null ? 99 : STAGE_INDEX[b.stageCode]) || a.cell.localeCompare(b.cell, 'pt-BR'));
}

const lotHref = lot => `/?lote=${encodeURIComponent(lot.id)}#roteiro-lote`;

/**
 * Itens de "Atenção agora" que vêm dos lotes: peças em reposição travando pedidos
 * e pedidos prontos esperando a separação. Mesmo formato de buildAttentionItems.
 */
export function lotAttentionItems(flows = [], { now = Date.now(), replacementAgeByLot = new Map() } = {}) {
  const items = [];
  for (const lot of flows) {
    if (lot.replacement.pieces > 0) {
      const oldest = replacementAgeByLot.get(lot.code);
      const hours = oldest == null ? null : (now - oldest) / 3_600_000;
      items.push({ id: `lot-replacement-${lot.id}`, severity: hours != null && hours > 24 ? 'high' : 'medium', tone: hours != null && hours > 24 ? 'rose' : 'amber', kind: 'replacement',
        title: `${fmt(lot.replacement.pieces)} peça(s) aguardando reposição travam ${lot.replacement.orders} pedido(s) do lote ${lot.code}`,
        detail: `${hours != null ? `Mais antiga há ${formatHours(hours)}. ` : ''}Sem a peça, o pedido não vai para a separação.`, href: lotHref(lot) });
    }
    const waiting = lot.orders.filter(order => order.state === 'ready');
    if (waiting.length) {
      items.push({ id: `lot-ready-${lot.id}`, severity: 'low', tone: 'blue', kind: 'ready',
        title: `${waiting.length} pedido(s) pronto(s) para separar no lote ${lot.code}`,
        detail: `${waiting.slice(0, 4).map(order => order.order || 'sem número').join(', ')}${waiting.length > 4 ? '…' : ''} · ${fmt(waiting.reduce((sum, order) => sum + order.pieces, 0))} peças. Liberar para a separação.`,
        href: lotHref(lot) });
    }
  }
  return items;
}

/** Números do resumo do turno, comuns ao Painel, à Central e ao Modo TV. */
export function buildShiftSummary({ cards = [], flows = [], stalled = null, downtime = null } = {}) {
  const comparable = cards.filter(card => card.target > 0 && !['early', 'no_target', 'suspended'].includes(card.status));
  const onTrack = comparable.filter(card => ['on_track', 'done'].includes(card.status)).length;
  const queue = separationQueue(flows);
  const toSeparate = queue.ready.reduce((sum, row) => sum + Math.max(0, row.order.pieces - (row.order.separated?.pieces || 0)), 0);
  const replacement = flows.reduce((sum, lot) => ({ pieces: sum.pieces + lot.replacement.pieces, orders: sum.orders + lot.replacement.orders }), { pieces: 0, orders: 0 });
  const minutes = downtime ? num(downtime.occurrence_minutes) + num(downtime.entry_minutes) : null;
  const occurrences = downtime ? num(downtime.occurrences) + num(downtime.entries_with_downtime) : null;
  return {
    onTrack: comparable.length ? { value: onTrack, of: comparable.length } : null,
    ready: { orders: queue.ready.length, pieces: toSeparate },
    replacement, stalled: stalled ? { pieces: stalled.total, truncated: stalled.truncated } : null,
    downtime: downtime ? { minutes, occurrences } : null,
  };
}
