/**
 * AC.Prod — Serviço de Histórico de Produção com Paginação Real
 *
 * Substitui os limites fixos de 50/30 registros por paginação real com
 * contagem total no banco (count: 'exact' do Supabase).
 */

import { supabase } from '@/lib/supabaseClient';
import { postgrestSearchTerm } from '@/lib/postgrestSearchTerm';
import { attachPcpOrderLoadCodes } from './pcpOrderLoadService';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

const SCHEMA_ERROR_RE = /PGRST202|PGRST204|schema cache|does not exist|could not find/i;
const COMPLETED_STATUSES = new Set(['completed', 'shipped']);
const BLOCKED_STATUSES = new Set(['rejected', 'blocked', 'scrap', 'cancelled']);

const emptyProgress = () => ({
  total: 0,
  completed: 0,
  pending: 0,
  blocked: 0,
  inProgress: 0,
  approvedReadings: 0,
  rejectedReadings: 0,
  percent: 0,
});

const isSchemaError = (error) => SCHEMA_ERROR_RE.test(`${error?.code || ''} ${error?.message || ''}`);
const toNumber = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const firstValue = (...values) => values.find((value) => String(value ?? '').trim()) || '';
const normalizeStatus = (status) => String(status || '').toLowerCase();
const normalizeSearch = (value) => String(value ?? '').trim().toLowerCase();
const normalizeKey = (value) => normalizeSearch(value)
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '');

const STEP_STAGE_MAP = {
  imported: 'imported',
  importado: 'imported',
  released: 'released',
  liberado: 'released',
  cut: 'cut',
  corte: 'cut',
  edge: 'edge',
  bordo: 'edge',
  drill: 'drill',
  furacao: 'drill',
  cnc: 'cnc',
  usinagem: 'cnc',
  joinery: 'joinery',
  marcenaria: 'joinery',
  separation: 'separation',
  separacao: 'separation',
  packaging: 'packaging',
  embalagem: 'packaging',
  waiting_shipping: 'waiting_shipping',
  aguardando_envio: 'waiting_shipping',
  shipping: 'shipping',
  expedicao: 'shipping',
  completed: 'completed',
  finalizado: 'completed',
  finalizada: 'completed',
};

function uniqueById(rows = []) {
  const map = new Map();
  rows.forEach((row) => {
    if (row?.id && !map.has(row.id)) map.set(row.id, row);
  });
  return Array.from(map.values());
}

function uniqueValues(values = []) {
  return [...new Set(values.filter(Boolean))];
}

function groupBy(rows = [], keyFn) {
  return rows.reduce((acc, row) => {
    const key = keyFn(row);
    if (!key) return acc;
    if (!acc.has(key)) acc.set(key, []);
    acc.get(key).push(row);
    return acc;
  }, new Map());
}

function readingTime(reading = {}) {
  return new Date(reading.created_at || `${reading.date || ''}T${reading.hour || '00:00'}`).getTime() || 0;
}

function sortReadings(readings = []) {
  return [...readings].sort((a, b) => readingTime(a) - readingTime(b));
}

function stageFromStep(value, fallback = 'imported') {
  const key = normalizeKey(value).replace(/\s+/g, '_');
  return STEP_STAGE_MAP[key] || STEP_STAGE_MAP[normalizeKey(value)] || fallback;
}

function stepKey(value) {
  const key = normalizeKey(value).replace(/\s+/g, '_');
  return STEP_STAGE_MAP[key] || key;
}

function isActivePiece(piece = {}) {
  return !['cancelled', 'replaced'].includes(normalizeStatus(piece.status));
}

// Groups carry an exact count, while individual pieces retain weight one.
const pieceWeight = (piece) => piece.piece_count === undefined ? 1 : Number(piece.piece_count);
const pieceCompletedSteps = (piece) => [
  ...(piece.completed_steps || []), ...(piece.approved_steps || []),
].map(stepKey);

function buildApprovedPieceSteps(readings = []) {
  return new Set(
    readings
      .filter((reading) => reading.status === 'approved' && reading.piece_id)
      .map((reading) => `${reading.piece_id}::${stepKey(reading.step_name)}`)
  );
}

function isPieceFullyCompleted(piece, approvedPieceSteps) {
  const route = (piece.route_steps || []).map(stepKey);
  if (route.length > 0) {
    const completedSteps = new Set(pieceCompletedSteps(piece));
    return route.every((step) => completedSteps.has(step) || approvedPieceSteps.has(`${piece.id}::${step}`));
  }
  return COMPLETED_STATUSES.has(normalizeStatus(piece.status));
}

function hasPieceStepEvidence(piece, step, approvedPieceSteps) {
  const targetStep = stepKey(step);
  const completedSteps = new Set(pieceCompletedSteps(piece));
  if (completedSteps.has(targetStep) || approvedPieceSteps.has(`${piece.id}::${targetStep}`)) {
    return true;
  }
  const route = (piece.route_steps || []).map(stepKey);
  if (route.length > 0 || (piece.completed_steps && piece.completed_steps.length > 0)) {
    return false;
  }
  return COMPLETED_STATUSES.has(normalizeStatus(piece.status));
}

function normalizeOrder(order = null) {
  if (!order) return null;
  return {
    ...order,
    order_number: firstValue(order.order_number, order.order_code, order.system_order_number, order.customer_order_number),
    load_number: firstValue(order.load_number),
    customer_trade_name: firstValue(order.customer_trade_name, order.customer_name, order.customer_legal_name),
    customer_legal_name: firstValue(order.customer_legal_name, order.customer_name, order.customer_trade_name),
    finalization_date: firstValue(order.finalization_date, order.delivery_date),
  };
}

function normalizeLot(lot = null) {
  if (!lot) return null;
  return {
    ...lot,
    current_step: firstValue(lot.current_step, lot.current_stage),
    current_status: firstValue(lot.current_status, lot.status),
    order_number: firstValue(lot.order_number),
  };
}

function getLotOrderId(lot = {}) {
  return lot.production_order_id || lot.order_id || null;
}

function sumReadingQuantity(readings = [], status) {
  return readings
    .filter((reading) => reading.status === status)
    .reduce((sum, reading) => sum + (toNumber(reading.quantity) || 1), 0);
}

function buildRoutesByLot(routes = []) {
  return groupBy(routes, (route) => route.lot_id);
}

function sortRoutes(routes = []) {
  return [...routes].sort((a, b) => (toNumber(a.step_order) || 0) - (toNumber(b.step_order) || 0));
}

function routeIndex(route = [], stepName) {
  const target = normalizeSearch(stepName);
  return route.findIndex((step) => normalizeSearch(step.step_name) === target);
}

function deriveItemStates(items = [], readings = [], routes = []) {
  const readingsByItem = groupBy(readings, (reading) => reading.item_id);
  const routesByLot = Array.isArray(routes) ? buildRoutesByLot(routes) : routes;

  return items.map((item) => {
    const itemReadings = sortReadings(readingsByItem.get(item.id) || []);
    const approvedReadings = itemReadings.filter((reading) => reading.status === 'approved');
    const rejectedReadings = itemReadings.filter((reading) => reading.status === 'rejected');
    const latestReading = itemReadings[itemReadings.length - 1] || null;
    const latestApproved = approvedReadings[approvedReadings.length - 1] || null;
    const route = sortRoutes(routesByLot.get(item.lot_id) || []);
    const approvedStepIndex = routeIndex(route, latestApproved?.step_name);
    const nextStep = approvedStepIndex >= 0 ? route[approvedStepIndex + 1] || null : null;
    const itemStatus = normalizeStatus(item.status);
    const routeCompleted = COMPLETED_STATUSES.has(itemStatus) || (!!latestApproved && route.length > 0 && approvedStepIndex === route.length - 1);
    const collected = routeCompleted || approvedReadings.length > 0;
    const blocked = BLOCKED_STATUSES.has(itemStatus) || rejectedReadings.length > 0;

    return {
      ...item,
      derived_status: routeCompleted ? 'completed' : blocked ? itemStatus || 'blocked' : collected ? 'in_progress' : item.status,
      derived_current_step: routeCompleted ? 'Finalizado' : firstValue(nextStep?.step_name, item.current_step, route[0]?.step_name),
      derived_current_cell: routeCompleted ? '' : firstValue(nextStep?.cell_name, item.current_cell, route[0]?.cell_name),
      latest_reading: latestReading,
      latest_approved_reading: latestApproved,
      approved_reading_count: approvedReadings.length,
      rejected_reading_count: rejectedReadings.length,
      is_collected: collected,
      is_route_completed: routeCompleted,
      is_blocked: blocked,
    };
  });
}

function buildRouteProgress(lot, items = [], readings = [], routes = []) {
  const sortedRoutes = sortRoutes(routes);
  const approvedReadings = readings.filter((reading) => reading.status === 'approved');
  const rejectedReadings = readings.filter((reading) => reading.status === 'rejected');
  const total = Math.max(items.length, toNumber(lot?.planned_quantity));
  const isFinished = lot?.status === 'completed' || lot?.status === 'shipped' || lot?.current_stage === 'completed' || lot?.current_step === 'Finalizado';

  return sortedRoutes.map((route) => {
    const stepReadings = approvedReadings.filter((reading) => stepKey(reading.step_name) === stepKey(route.step_name));
    const itemIds = uniqueValues(stepReadings.map((reading) => reading.item_id));
    let collected = itemIds.length || stepReadings.reduce((sum, reading) => sum + (toNumber(reading.quantity) || 1), 0);

    if (collected === 0 && isFinished) collected = total;

    const rejected = rejectedReadings.filter((reading) => stepKey(reading.step_name) === stepKey(route.step_name)).length;
    const pending = Math.max(0, total - collected);
    return {
      id: route.id,
      lot_id: route.lot_id,
      step_order: route.step_order,
      step_name: route.step_name,
      stage_code: stageFromStep(route.step_name),
      cell_name: route.cell_name,
      total,
      collected,
      pending,
      rejected,
      percent: total > 0 ? Math.min(100, Math.round((collected / total) * 100)) : 0,
    };
  });
}

const PIECE_ROUTE_ORDER = ['cut', 'edge', 'drill', 'cnc', 'canal', 'maranello', 'portajoias', 'sorrento', 'usi_especial', 'rasgo_freggio', 'joinery', 'separation', 'packaging', 'shipping'];

function routesFromPieces(pieces = [], lotId = null) {
  const steps = uniqueValues(
    pieces.flatMap((piece) => Array.isArray(piece.route_steps) ? piece.route_steps.map(stepKey) : [])
  );
  return steps
    .sort((a, b) => {
      const aIndex = PIECE_ROUTE_ORDER.indexOf(normalizeKey(a));
      const bIndex = PIECE_ROUTE_ORDER.indexOf(normalizeKey(b));
      return (aIndex < 0 ? 999 : aIndex) - (bIndex < 0 ? 999 : bIndex);
    })
    .map((step, index) => ({
      id: `piece-route-${lotId || 'lot'}-${step}`,
      lot_id: lotId,
      step_order: index + 1,
      step_name: step,
      cell_name: stageFromStep(step),
      required: true,
    }));
}

export function buildPieceRouteProgress(lot, pieces = [], readings = []) {
  const activePieces = pieces.filter(isActivePiece);
  const routes = routesFromPieces(activePieces, lot?.id);
  const approvedByPieceStep = buildApprovedPieceSteps(readings);

  return routes.map((route) => {
    const requiredPieces = activePieces.filter((piece) => (
      (piece.route_steps || []).some((step) => stepKey(step) === stepKey(route.step_name))
    ));
    const collected = requiredPieces.filter((piece) => (
      hasPieceStepEvidence(piece, route.step_name, approvedByPieceStep)
    )).reduce((sum, piece) => sum + pieceWeight(piece), 0);
    const total = requiredPieces.reduce((sum, piece) => sum + pieceWeight(piece), 0);

    const rejected = readings.filter((reading) => (
      reading.status === 'rejected'
      && stepKey(reading.step_name) === stepKey(route.step_name)
    )).reduce((sum, reading) => sum + Number(reading.reading_count ?? 1), 0);
    return {
      ...route,
      stage_code: stageFromStep(route.step_name),
      total,
      collected,
      pending: Math.max(0, total - collected),
      rejected,
      percent: total > 0 ? Math.min(100, Math.round((collected / total) * 100)) : 0,
    };
  });
}

export function buildPieceProgress(pieces = [], readings = [], fallback = {}) {
  const active = pieces.filter(isActivePiece);
  const approvedByPieceStep = buildApprovedPieceSteps(readings);
  const approvedPieceIds = new Set(
    readings
      .filter((reading) => reading.status === 'approved' && reading.piece_id)
      .map((reading) => reading.piece_id)
  );
  const total = active.reduce((sum, piece) => sum + pieceWeight(piece), 0);
  const completed = active.filter((piece) => isPieceFullyCompleted(piece, approvedByPieceStep))
    .reduce((sum, piece) => sum + pieceWeight(piece), 0);
  const blocked = active.filter((piece) => BLOCKED_STATUSES.has(normalizeStatus(piece.status)))
    .reduce((sum, piece) => sum + pieceWeight(piece), 0);
  const inProgress = active.filter((piece) => (
    !isPieceFullyCompleted(piece, approvedByPieceStep)
    && !BLOCKED_STATUSES.has(normalizeStatus(piece.status))
    && (
      (Array.isArray(piece.completed_steps) && piece.completed_steps.length > 0)
      || (Array.isArray(piece.approved_steps) && piece.approved_steps.length > 0)
      || approvedPieceIds.has(piece.id)
    )
  )).reduce((sum, piece) => sum + pieceWeight(piece), 0);
  const totalOperations = active.reduce(
    (sum, piece) => sum + pieceWeight(piece) * uniqueValues((piece.route_steps || []).map(stepKey)).length,
    0
  );
  const completedOperations = active.reduce((sum, piece) => {
    const required = uniqueValues((piece.route_steps || []).map(stepKey));
    return sum + pieceWeight(piece) * required.filter((step) => hasPieceStepEvidence(piece, step, approvedByPieceStep)).length;
  }, 0);
  const calculatedPercent = totalOperations > 0
    ? Number(((completedOperations / totalOperations) * 100).toFixed(2))
    : Math.max(0, Math.min(100, toNumber(fallback.progress_percent)));

  return {
    total,
    completed,
    pending: Math.max(0, total - completed),
    blocked,
    inProgress,
    approvedReadings: completedOperations,
    rejectedReadings: 0,
    percent: calculatedPercent,
  };
}

export function buildLotRuntimeSummary(lot, items = [], readings = [], routes = [], tags = [], pieces = []) {
  const pieceRoutes = routesFromPieces(pieces, lot?.id);
  const sortedRoutes = sortRoutes(pieceRoutes.length ? pieceRoutes : routes);
  const derivedItems = deriveItemStates(items, readings, sortedRoutes);
  const progress = pieces.length
    ? buildPieceProgress(pieces, readings, lot)
    : buildProgress(items, readings, lot?.planned_quantity, lot, sortedRoutes);
  const routeProgress = pieces.length
    ? buildPieceRouteProgress(lot, pieces, readings)
    : buildRouteProgress(lot, items, readings, sortedRoutes);
  const latestApproved = sortReadings(readings.filter((reading) => reading.status === 'approved')).at(-1) || null;
  const allCollected = progress.total > 0 && progress.pending === 0;
  const firstIncompleteRoute = routeProgress.find((step) => step.total > 0 && step.pending > 0) || null;
  const currentRoute = allCollected ? null : firstIncompleteRoute || sortedRoutes[0] || null;
  const isInitialStage = ['imported', 'released'].includes(lot?.current_stage);
  const hasProductionEvidence = progress.approvedReadings > 0 || !!latestApproved;
  const currentStage = allCollected
    ? 'completed'
    : (isInitialStage && !hasProductionEvidence)
      ? lot.current_stage
      : stageFromStep(currentRoute?.step_name || currentRoute?.stage_code || lot?.current_step || lot?.current_stage, stageFromStep(lot?.current_stage, 'imported'));

  const activeStep = routeProgress.find(
    (step) => stepKey(step.step_name) === stepKey(currentRoute?.step_name || lot?.current_step || lot?.current_stage)
  );

  if (activeStep) {
    progress.completed = activeStep.collected;
    progress.pending = activeStep.pending;
    progress.percent = activeStep.percent;
  }

  return {
    currentStage,
    currentStep: allCollected
      ? 'Finalizado'
      : (isInitialStage && !hasProductionEvidence)
        ? (lot?.current_stage === 'released' ? 'Liberado' : 'Importado')
        : firstValue(currentRoute?.step_name, lot?.current_step, lot?.current_stage),
    currentCell: allCollected ? '' : firstValue(currentRoute?.cell_name, lot?.current_cell),
    latestReading: latestApproved,
    progress,
    routeProgress,
    items: derivedItems,
    missingPieces: buildMissingPieces(items, tags, [lot], readings, sortedRoutes),
  };
}

function buildProgress(items = [], readings = [], plannedQuantity = 0, fallback = {}, routes = []) {
  const hasItems = items.length > 0;
  const derivedItems = hasItems ? deriveItemStates(items, readings, routes) : [];
  const planned = Math.max(toNumber(plannedQuantity), hasItems ? items.length : 0);
  const fallbackCompleted = toNumber(fallback.completed ?? fallback.collected ?? fallback.approved_quantity ?? fallback.produced_quantity);
  const fallbackBlocked = toNumber(fallback.blocked ?? fallback.rejected_quantity ?? fallback.scrap_count);
  const completed = hasItems
    ? derivedItems.filter((item) => item.is_collected).length
    : (uniqueValues(readings.filter((reading) => reading.status === 'approved').map((reading) => reading.item_id)).length || fallbackCompleted);
  const blocked = hasItems
    ? derivedItems.filter((item) => item.is_blocked).length
    : fallbackBlocked;
  const inProgress = hasItems
    ? derivedItems.filter((item) => item.is_collected && !item.is_route_completed && !item.is_blocked).length
    : Math.max(0, planned - completed - blocked);
  const pending = Math.max(0, planned - completed);
  const approvedReadings = sumReadingQuantity(readings, 'approved') || toNumber(fallback.approved_quantity);
  const rejectedReadings = sumReadingQuantity(readings, 'rejected') || toNumber(fallback.rejected_quantity);
  const percent = planned > 0 ? Math.min(100, Math.round((completed / planned) * 100)) : 0;

  return {
    total: planned,
    completed,
    pending,
    blocked,
    inProgress,
    approvedReadings,
    rejectedReadings,
    percent,
  };
}

function buildMissingPieces(items = [], tags = [], lots = [], readings = [], routes = [], limit = 80) {
  const lotById = new Map(lots.map((lot) => [lot.id, normalizeLot(lot)]));
  const derivedItems = deriveItemStates(items, readings, routes);
  const tagsByItem = tags.reduce((acc, tag) => {
    if (!tag?.item_id || tag.active === false) return acc;
    if (!acc.has(tag.item_id)) acc.set(tag.item_id, []);
    acc.get(tag.item_id).push(tag);
    return acc;
  }, new Map());

  return derivedItems
    .filter((item) => !item.is_collected && !item.is_blocked)
    .sort((a, b) => {
      const lotA = lotById.get(a.lot_id)?.lot_code || '';
      const lotB = lotById.get(b.lot_id)?.lot_code || '';
      return `${lotA}-${a.derived_current_step || a.current_step || ''}-${a.item_code || ''}`.localeCompare(`${lotB}-${b.derived_current_step || b.current_step || ''}-${b.item_code || ''}`);
    })
    .slice(0, limit)
    .map((item) => {
      const lot = lotById.get(item.lot_id);
      const itemTags = tagsByItem.get(item.id) || [];
      const tag = itemTags.find((candidate) => candidate.tag_type === 'barcode') || itemTags[0] || null;
      return {
        id: item.id,
        lot_id: item.lot_id,
        lot_code: lot?.lot_code || '',
        item_code: firstValue(item.item_code, item.piece_code, item.id),
        product_name: firstValue(item.product_name, item.piece_name, lot?.product_name),
        current_step: firstValue(item.derived_current_step, item.current_step, lot?.current_step, 'Sem etapa definida'),
        current_cell: firstValue(item.derived_current_cell, item.current_cell, lot?.current_cell, 'Sem célula definida'),
        status: firstValue(item.derived_status, item.status, 'pending'),
        tag_value: firstValue(tag?.tag_value, tag?.barcode_value, tag?.epc_code),
      };
    });
}

async function fetchLotsByOrder(orderId, warnings) {
  if (!orderId) return [];
  const rows = [];
  for (const column of ['production_order_id', 'order_id']) {
    const { data, error } = await supabase
      .from('production_lots')
      .select('*')
      .eq(column, orderId)
      .order('created_at', { ascending: false })
      .range(0, 4999);
    if (error) {
      if (!isSchemaError(error)) warnings.push(`Lotes: ${error.message}`);
      continue;
    }
    rows.push(...(data || []));
  }
  return uniqueById(rows);
}

async function fetchRowsForLots(tableName, lotIds, warnings) {
  if (!lotIds.length) return [];
  const rows = [];
  let total;
  do {
    const { data, error, count } = await supabase
      .from(tableName)
      .select('*', rows.length ? undefined : { count: 'exact' })
      .in('lot_id', lotIds)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(rows.length, rows.length + 499);
    if (error) {
      if (isSchemaError(error) && rows.length === 0) {
        warnings.push(`${tableName}: ${error.message}`);
        return [];
      }
      throw error;
    }
    if (total === undefined) {
      if (!Number.isSafeInteger(count) || count < 0) throw new Error(`Contagem indisponível: ${tableName}`);
      total = count;
    }
    if (!data?.length && rows.length < total) throw new Error(`Leitura incompleta: ${tableName}`);
    rows.push(...(data || []));
  } while (rows.length < total);
  return uniqueById(rows);
}

async function fetchBoardPieceGroups(lotIds, { signal, assertScope = () => {} } = {}) {
  if (!lotIds.length) return { groups: [], rejected: [], latest_approved: [] };
  const ids = [...new Set(lotIds)];
  // Indexed ownership makes larger complete reads efficient; keep the timeout
  // subdivision and at most two concurrent requests for a busy database.
  const batchSize = 24;
  const batches = Array.from({ length: Math.ceil(ids.length / batchSize) }, (_, i) => ids.slice(i * batchSize, (i + 1) * batchSize));
  const results = new Array(batches.length);
  let next = 0, stopped = false, fallback = false;
  const readBatch = async batch => {
    assertScope();
    let request = supabase.rpc('get_traceability_piece_groups_v1', { p_lot_ids: batch });
    if (signal && request.abortSignal) request = request.abortSignal(signal);
    const { data, error } = await request;
    assertScope();
    if (error) {
      if (['PGRST202', '42883'].includes(error.code)) { fallback = true; return null; }
      // A busy database may need smaller reads; never retry authorization errors.
      if (error.code === '57014' && batch.length > 1) {
        const half = Math.ceil(batch.length / 2);
        const left = await readBatch(batch.slice(0, half));
        const right = fallback ? null : await readBatch(batch.slice(half));
        return left && right ? { groups: [...left.groups, ...right.groups], rejected: [...left.rejected, ...right.rejected], latest_approved: [...left.latest_approved, ...right.latest_approved] } : null;
      }
      throw error;
    }
    const allowed = new Set(batch);
    if (data?.version !== 1 || !Array.isArray(data.groups) || !Array.isArray(data.rejected)
      || !Array.isArray(data.latest_approved)
      || data.groups.some(group => !allowed.has(group.lot_id) || !Number.isSafeInteger(Number(group.piece_count)) || Number(group.piece_count) < 1)
      || [...data.rejected, ...data.latest_approved].some(row => !allowed.has(row.lot_id))
      || data.groups.reduce((sum, group) => sum + Number(group.piece_count), 0) !== Number(data.piece_count)) {
      throw new Error('Resumo incompleto da rastreabilidade. Atualize novamente.');
    }
    return data;
  };
  const worker = async () => {
    while (!stopped && !fallback && next < batches.length) {
      const index = next++;
      try { results[index] = await readBatch(batches[index]); }
      catch (error) { stopped = true; throw error; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(2, batches.length) }, worker));
  assertScope();
  if (fallback) return null;
  return {
    groups: results.flatMap(result => result.groups),
    rejected: results.flatMap(result => result.rejected),
    latest_approved: results.flatMap(result => result.latest_approved),
  };
}

function normalizeRpcSummary(data = null) {
  if (!data) return null;
  const lot = normalizeLot(data.lot);
  const order = normalizeOrder(data.order);
  const lotProgress = data.lotProgress || (lot ? buildProgress([], [], lot.planned_quantity, lot) : emptyProgress());
  const orderProgress = data.orderProgress || emptyProgress();
  return {
    ...data,
    lot,
    order,
    lotProgress,
    orderProgress,
    missingPieces: data.missingPieces || [],
    orderMissingPieces: data.orderMissingPieces || [],
    lots: data.lots || [],
    warnings: data.warnings || [],
    contextFound: data.contextFound ?? !!(lot || order),
  };
}

async function fetchCollectionContextSummaryDirect(lotId = null, orderId = null) {
  const warnings = [];
  let lot = null;
  let order = null;

  if (lotId) {
    const { data, error } = await supabase
      .from('production_lots')
      .select('*')
      .eq('id', lotId)
      .maybeSingle();
    if (error) throw error;
    lot = normalizeLot(data);
  }

  const resolvedOrderId = orderId || getLotOrderId(lot);
  if (resolvedOrderId) {
    const { data, error } = await supabase
      .from('production_orders')
      .select('*')
      .eq('id', resolvedOrderId)
      .maybeSingle();
    if (error) {
      if (!isSchemaError(error)) warnings.push(`Pedido: ${error.message}`);
    } else {
      order = normalizeOrder(data);
    }
  }

  let lots = await fetchLotsByOrder(resolvedOrderId, warnings);
  if (!lot && lots.length) lot = normalizeLot(lots[0]);
  if (lot && !lots.some((row) => row.id === lot.id)) lots = [lot, ...lots];
  lots = uniqueById(lots).map(normalizeLot);

  const lotIds = lots.map((row) => row.id).filter(Boolean);
  const [items, readings, tags, routes] = await Promise.all([
    fetchRowsForLots('production_lot_items', lotIds, warnings),
    fetchRowsForLots('production_stage_readings', lotIds, warnings),
    fetchRowsForLots('production_tags', lotIds, warnings),
    fetchRowsForLots('production_routes', lotIds, warnings),
  ]);

  const currentLotItems = lot ? items.filter((item) => item.lot_id === lot.id) : [];
  const currentLotReadings = lot ? readings.filter((reading) => reading.lot_id === lot.id) : [];
  const currentLotRoutes = lot ? routes.filter((route) => route.lot_id === lot.id) : [];
  const lotProgress = lot ? buildProgress(currentLotItems, currentLotReadings, lot.planned_quantity, lot, currentLotRoutes) : emptyProgress();
  const plannedOrderTotal = lots.reduce((sum, row) => sum + Math.max(toNumber(row.planned_quantity), items.filter((item) => item.lot_id === row.id).length), 0);
  const orderProgress = buildProgress(items, readings, plannedOrderTotal, {
    completed: lots.reduce((sum, row) => sum + toNumber(row.produced_quantity || row.approved_quantity), 0),
    rejected_quantity: lots.reduce((sum, row) => sum + toNumber(row.rejected_quantity || row.scrap_count), 0),
  }, routes);

  return {
    lot,
    order,
    lots,
    lotProgress,
    orderProgress,
    routes,
    readings,
    missingPieces: buildMissingPieces(currentLotItems, tags, lots, currentLotReadings, currentLotRoutes),
    orderMissingPieces: buildMissingPieces(items, tags, lots, readings, routes),
    warnings,
    contextFound: !!(lot || order),
  };
}

function mergeSummaries(rpcSummary, directSummary) {
  if (!rpcSummary) return directSummary;
  if (!directSummary?.contextFound) return rpcSummary;
  return {
    ...rpcSummary,
    ...directSummary,
    lot: directSummary.lot || rpcSummary.lot,
    order: directSummary.order || rpcSummary.order,
    warnings: [...(rpcSummary.warnings || []), ...(directSummary.warnings || [])],
    contextFound: directSummary.contextFound || rpcSummary.contextFound,
  };
}

async function fetchOrdersByIds(orderIds = [], warnings = []) {
  const ids = uniqueValues(orderIds);
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from('production_orders')
    .select('*')
    .in('id', ids)
    .range(0, 4999);
  if (error) {
    if (!isSchemaError(error)) warnings.push(`Pedidos: ${error.message}`);
    return [];
  }
  return data || [];
}

async function fetchPcpBatchesByIds(batchIds = [], warnings = []) {
  const ids = uniqueValues(batchIds);
  if (!ids.length) return [];
  const { data, error } = await supabase
    .from('promob_import_batches')
    .select(`
      id, general_lot_code, file_name, imported_at, total_parts, status,
      completed_parts, pending_parts, progress_percent,
      total_operations, completed_operations
    `)
    .in('id', ids)
    .range(0, 4999);
  if (error) {
    if (!isSchemaError(error)) warnings.push(`Lotes PCP: ${error.message}`);
    return [];
  }
  return data || [];
}

function lotMatchesSearch(lot, order, items = [], tags = [], pieces = [], query = '') {
  const clean = normalizeSearch(query);
  if (!clean) return true;
  const haystack = [
    lot?.lot_code,
    lot?.customer_name,
    lot?.order_number,
    lot?.product_name,
    lot?.product_code,
    order?.order_number,
    order?.order_code,
    order?.system_order_number,
    order?.customer_order_number,
    order?.customer_name,
    order?.customer_legal_name,
    order?.customer_trade_name,
    lot?.pcp_import_batch?.general_lot_code,
    lot?.pcp_import_batch?.file_name,
    ...items.flatMap((item) => [item.item_code, item.product_code, item.product_name]),
    ...tags.flatMap((tag) => [tag.tag_value, tag.barcode_value, tag.epc_code, tag.qr_value]),
    ...pieces.flatMap((piece) => [piece.piece_uid, piece.piece_name, piece.traceability_code]),
  ].join(' ').toLowerCase();
  return haystack.includes(clean);
}

/**
 * Carrega o Kanban real de rastreabilidade sem joins ambiguos do Supabase.
 * Combina lotes importados, itens modernos, rotas e leituras de coleta.
 */
export async function fetchTraceabilityBoardLots({ stageFilter = null, searchQuery = '', limit = 500, signal } = {}) {
  const scope = getWorkspaceContext();
  const assertScope = () => {
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
    if (getWorkspaceContext() !== scope) throw workspaceError();
  };
  assertScope();
  const warnings = [];
  let matchedLotIds = new Set();
  let matchedOrphanPieces = [];
  const hasSearch = searchQuery && searchQuery.trim().length > 0;

  if (hasSearch) {
    const cleanQuery = searchQuery.trim();
    // Só para os filtros `.or(...)`: vírgula e parênteses no termo quebravam a consulta.
    const orQuery = postgrestSearchTerm(cleanQuery);

    // 0. Lote geral/carga PCP (nome informado na importação ou nome do arquivo)
    const { data: batchesByCode } = await supabase
      .from('promob_import_batches')
      .select('id')
      .eq('production_archived', false)
      .or(`general_lot_code.ilike.%${orQuery}%,file_name.ilike.%${orQuery}%`)
      .limit(200);
    if (batchesByCode?.length) {
      const batchIds = batchesByCode.map(batch => batch.id);
      const { data: lotsByBatch } = await supabase
        .from('active_traceability_lots')
        .select('id')
        .in('pcp_import_batch_id', batchIds)
        .limit(500);
      lotsByBatch?.forEach(lot => matchedLotIds.add(lot.id));
    }
    
    // 1. Busca por código de lote, cliente ou número de pedido diretamente em production_lots
    const { data: lotsByCode } = await supabase
      .from('active_traceability_lots')
      .select('id')
      .or(`lot_code.ilike.%${orQuery}%,customer_name.ilike.%${orQuery}%,order_number.ilike.%${orQuery}%`)
      .limit(200);
    lotsByCode?.forEach(l => matchedLotIds.add(l.id));

    // 2. Busca em production_orders
    const { data: ordersByCode } = await supabase
      .from('production_orders')
      .select('id')
      .or(`order_code.ilike.%${orQuery}%,customer_name.ilike.%${orQuery}%,load_number.ilike.%${orQuery}%`)
      .limit(200);
    if (ordersByCode && ordersByCode.length > 0) {
      const orderIds = ordersByCode.map(o => o.id);
      const { data: lotsByOrders } = await supabase
        .from('active_traceability_lots')
        .select('id')
        .in('production_order_id', orderIds)
        .limit(200);
      lotsByOrders?.forEach(l => matchedLotIds.add(l.id));

      const { data: piecesByOrders } = await supabase
        .from('active_traceability_pieces')
        .select('lot_id')
        .in('production_order_id', orderIds)
        .limit(500);
      piecesByOrders?.forEach(piece => { if (piece.lot_id) matchedLotIds.add(piece.lot_id); });
    }

    // 3. Busca nas peças modernas (production_pieces)
    const { data: piecesByCode } = await supabase
      .from('active_traceability_pieces')
      .select('*')
      .or(`piece_uid.ilike.%${orQuery}%,traceability_code.ilike.%${orQuery}%,piece_name.ilike.%${orQuery}%`)
      .limit(200);
    
    piecesByCode?.forEach(p => {
      if (p.lot_id) {
        matchedLotIds.add(p.lot_id);
      } else {
        matchedOrphanPieces.push(p);
      }
    });

    // 4. Código individual da peça/produto vindo da linha PCP (ex.: PRA01...)
    const { data: itemsByCode } = await supabase
      .from('production_lot_items')
      .select('lot_id')
      .or(`item_code.ilike.%${orQuery}%,product_code.ilike.%${orQuery}%,product_name.ilike.%${orQuery}%,customer_name.ilike.%${orQuery}%,order_number.ilike.%${orQuery}%`)
      .limit(500);
    itemsByCode?.forEach(item => { if (item.lot_id) matchedLotIds.add(item.lot_id); });

    // 5. Busca nas tags (production_tags)
    const { data: tagsDirect } = await supabase
      .from('production_tags')
      .select('lot_id')
      .or(`tag_value.ilike.%${orQuery}%,barcode_value.ilike.%${orQuery}%`)
      .limit(200);
    tagsDirect?.forEach(t => { if (t.lot_id) matchedLotIds.add(t.lot_id); });

    // Se nenhum lote foi casado e não temos peças avulsas, retorna vazio diretamente
    if (matchedLotIds.size === 0 && matchedOrphanPieces.length === 0) {
      return [];
    }
  }

  let dbQuery = supabase.from('active_traceability_lots').select('*');
  
  if (hasSearch) {
    dbQuery = dbQuery.in('id', Array.from(matchedLotIds));
  } else {
    dbQuery = dbQuery.order('created_at', { ascending: false }).range(0, Math.max(0, limit - 1));
  }

  if (signal && dbQuery.abortSignal) dbQuery = dbQuery.abortSignal(signal);
  const { data: lotsRaw, error } = await dbQuery;
  assertScope();
  if (error) throw error;

  const lots = (lotsRaw || []).map(normalizeLot);
  const lotIds = lots.map((lot) => lot.id).filter(Boolean);
  const orderIds = lots.map(getLotOrderId).filter(Boolean);
  const batchIds = lots.map((lot) => lot.pcp_import_batch_id).filter(Boolean);

  const grouped = await fetchBoardPieceGroups(lotIds, { signal, assertScope });
  const groupedLotIds = new Set(grouped?.groups.map(group => group.lot_id) || []);
  const detailLotIds = grouped ? lotIds.filter(id => !groupedLotIds.has(id)) : lotIds;
  const [ordersRaw, batchesRaw, items, detailReadings, tags, routes, detailPieces] = await Promise.all([
    fetchOrdersByIds(orderIds, warnings),
    fetchPcpBatchesByIds(batchIds, warnings),
    fetchRowsForLots('production_lot_items', detailLotIds, warnings),
    fetchRowsForLots('production_stage_readings', detailLotIds, warnings),
    fetchRowsForLots('production_tags', detailLotIds, warnings),
    fetchRowsForLots('production_routes', detailLotIds, warnings),
    grouped ? Promise.resolve([]) : fetchRowsForLots('active_traceability_pieces', lotIds, warnings),
  ]);
  assertScope();
  const pieces = grouped ? grouped.groups : detailPieces;
  const readings = grouped ? [...detailReadings,
    ...grouped.rejected.filter(row => groupedLotIds.has(row.lot_id)),
    ...grouped.latest_approved.filter(row => groupedLotIds.has(row.lot_id))] : detailReadings;

  const pieceOrderIds = pieces.map(piece => piece.production_order_id).filter(Boolean);
  const extraOrders = await fetchOrdersByIds(pieceOrderIds.filter(id => !orderIds.includes(id)), warnings);
  assertScope();
  const allOrders = [...ordersRaw, ...extraOrders];

  const ordersById = new Map(allOrders.map((order) => [order.id, normalizeOrder(order)]));
  const batchesById = new Map(batchesRaw.map((batch) => [batch.id, batch]));
  const itemsByLot = groupBy(items, (item) => item.lot_id);
  const readingsByLot = groupBy(readings, (reading) => reading.lot_id);
  const tagsByLot = groupBy(tags, (tag) => tag.lot_id);
  const routesByLot = groupBy(routes, (route) => route.lot_id);
  const piecesByLot = groupBy(pieces, (piece) => piece.lot_id);

  const finalLots = lots
    .map((lot) => {
      const order = ordersById.get(getLotOrderId(lot)) || null;
      const lotItems = itemsByLot.get(lot.id) || [];
      const lotReadings = readingsByLot.get(lot.id) || [];
      const lotTags = tagsByLot.get(lot.id) || [];
      const lotRoutes = routesByLot.get(lot.id) || [];
      const lotPieces = piecesByLot.get(lot.id) || [];
      const lotOrders = uniqueValues(lotPieces.map(piece => piece.production_order_id))
        .map(orderId => ordersById.get(orderId))
        .filter(Boolean);

      const runtime = buildLotRuntimeSummary(lot, lotItems, lotReadings, lotRoutes, lotTags, lotPieces);

      return {
        ...lot,
        current_stage: runtime.currentStage,
        current_step: runtime.currentStep,
        current_cell: runtime.currentCell,
        progress_percent: runtime.progress.percent,
        missing_count: runtime.progress.pending,
        production_orders: order,
        production_orders_list: lotOrders.length ? lotOrders : (order ? [order] : []),
        pcp_import_batch: batchesById.get(lot.pcp_import_batch_id) || null,
        production_lot_items: runtime.items,
        lot_items: runtime.items,
        production_routes: sortRoutes(lotRoutes),
        production_tags: lotTags,
        production_stage_readings: lotReadings,
        production_pieces: grouped ? [] : lotPieces,
        traceability_progress: runtime.progress,
        route_progress: runtime.routeProgress,
        latest_reading: runtime.latestReading,
        missing_pieces: runtime.missingPieces,
        traceability_warnings: warnings,
      };
    });

  if (matchedOrphanPieces.length > 0) {
    const orphanLotPromises = matchedOrphanPieces.map(async (piece) => {
      const { data: reading } = await supabase
        .from('production_stage_readings')
        .select('*')
        .or(`tag_value.eq.${piece.piece_uid},piece_code.eq.${piece.piece_uid}`)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const cellName = reading?.cell_name || (piece.current_stage === 'Corte' ? 'Corte' : piece.current_stage === 'Bordo' ? 'Borda' : piece.current_stage);

      return {
        id: `virtual-lot-${piece.id}`,
        lot_code: `Peça Avulsa: ${piece.piece_uid}`,
        status: piece.status === 'completed' ? 'shipped' : 'in_progress',
        current_stage: stageFromStep(piece.current_stage, piece.current_stage),
        current_step: piece.current_stage,
        current_cell: cellName,
        progress_percent: piece.status === 'completed' ? 100 : 0,
        missing_count: piece.status === 'completed' ? 0 : 1,
        production_orders: {
          customer_name: 'Geral',
          order_code: 'Avulso',
          load_number: 'N/A'
        },
        production_lot_items: [{
          id: piece.id,
          item_code: piece.piece_uid,
          product_name: piece.piece_name,
          status: piece.status,
          quantity: 1
        }],
        lot_items: [{
          id: piece.id,
          piece_name: piece.piece_name,
          piece_code: piece.piece_uid,
          status: piece.status,
          quantity: 1
        }],
        production_pieces: [piece],
        production_routes: [],
        production_tags: [],
        production_stage_readings: reading ? [reading] : [],
        traceability_progress: {
          total: 1,
          completed: piece.status === 'completed' ? 1 : 0,
          pending: piece.status === 'completed' ? 0 : 1,
          percent: piece.status === 'completed' ? 100 : 0
        },
        route_progress: [
          { step_name: piece.current_stage, total: 1, collected: piece.status === 'completed' ? 1 : 0, pending: piece.status === 'completed' ? 0 : 1 }
        ],
        latest_reading: reading,
        missing_pieces: piece.status === 'completed' ? [] : [piece.piece_uid],
        traceability_warnings: []
      };
    });

    const orphanLots = await Promise.all(orphanLotPromises);
    finalLots.push(...orphanLots);
  }

  const visibleLots = finalLots
    .filter((lot) => !stageFilter || stageFilter === 'all' || lot.current_stage === stageFilter)
    .filter((lot) => (hasSearch && matchedLotIds.has(lot.id)) || lotMatchesSearch(
      lot,
      lot.production_orders,
      lot.production_lot_items,
      lot.production_tags,
      lot.production_pieces || [],
      searchQuery,
    ));
  const withLoads = await attachPcpOrderLoadCodes(visibleLots, signal).catch(() => visibleLots);
  assertScope();
  return withLoads;
}

// ─── Production Entries ───────────────────────────────────────────────────────

/**
 * Busca entradas de produção com paginação e filtros.
 * @param {object} filters
 * @param {number} page — 0-indexed
 * @param {number} pageSize
 * @returns {{ data: object[], total: number, page: number, pageSize: number }}
 */
export async function fetchProductionEntriesPage(filters = {}, page = 0, pageSize = 20) {
  let q = supabase
    .from('production_entries')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(page * pageSize, (page + 1) * pageSize - 1);

  q = applyEntryFilters(q, filters);

  const { data, error, count } = await q;
  if (error) throw error;

  return { data: data || [], total: count ?? 0, page, pageSize };
}

/**
 * Conta total de entradas com filtros.
 */
export async function countProductionEntries(filters = {}) {
  let q = supabase
    .from('production_entries')
    .select('id', { count: 'exact', head: true });

  q = applyEntryFilters(q, filters);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

function applyEntryFilters(q, filters) {
  if (filters.date) q = q.eq('date', filters.date);
  if (filters.dateFrom) q = q.gte('date', filters.dateFrom);
  if (filters.dateTo) q = q.lte('date', filters.dateTo);
  if (filters.cell) q = q.eq('cell', filters.cell);
  if (filters.shift) q = q.eq('shift', filters.shift);
  if (filters.operator) q = q.ilike('operator', `%${filters.operator}%`);
  if (filters.lotCode) q = q.ilike('lot_code', `%${filters.lotCode}%`);
  if (filters.orderNumber) q = q.ilike('order_number', `%${filters.orderNumber}%`);
  if (filters.productName) q = q.ilike('product_name', `%${filters.productName}%`);
  return q;
}

// ─── Production Stage Readings ────────────────────────────────────────────────

/**
 * Busca leituras de coleta com paginação e filtros.
 */
export async function fetchStageReadingsPage(filters = {}, page = 0, pageSize = 30) {
  let q = supabase
    .from('production_stage_readings')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(page * pageSize, (page + 1) * pageSize - 1);

  q = applyReadingFilters(q, filters);

  const { data, error, count } = await q;
  if (error) throw error;

  return { data: data || [], total: count ?? 0, page, pageSize };
}

/**
 * Conta total de leituras com filtros.
 */
export async function countStageReadings(filters = {}) {
  let q = supabase
    .from('production_stage_readings')
    .select('id', { count: 'exact', head: true });

  q = applyReadingFilters(q, filters);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

function applyReadingFilters(q, filters) {
  if (filters.date) q = q.eq('date', filters.date);
  if (filters.dateFrom) q = q.gte('date', filters.dateFrom);
  if (filters.dateTo) q = q.lte('date', filters.dateTo);
  if (filters.cellName) q = q.eq('cell_name', filters.cellName);
  if (filters.shift) q = q.eq('shift', filters.shift);
  if (filters.operator) q = q.ilike('operator', `%${filters.operator}%`);
  if (filters.tagValue) q = q.ilike('tag_value', `%${filters.tagValue}%`);
  if (filters.status) q = q.eq('status', filters.status);
  if (filters.lotId) q = q.eq('lot_id', filters.lotId);
  if (filters.stepName) q = q.eq('step_name', filters.stepName);
  return q;
}

// ─── Contexto de coleta por lote/pedido ──────────────────────────────────────

/**
 * Busca o contexto de coleta enriquecido (lote + pedido + contagens).
 * @param {string|null} lotId
 * @param {string|null} orderId
 */
export async function fetchCollectionContextSummary(lotId = null, orderId = null) {
  let rpcSummary = null;
  let rpcError = null;

  try {
    const { data, error } = await supabase.rpc('get_collection_context_summary', {
      p_lot_id: lotId || null,
      p_order_id: orderId || null,
    });
    if (error) throw error;
    rpcSummary = normalizeRpcSummary(data);
    // The server has deliberately removed whole-lot progress from this DTO.
    // Legacy direct enrichment would reintroduce global fields into the sector view.
    if (data?.metrics_scope === 'authorized_cells_recorded_volume_v1') return rpcSummary;
  } catch (error) {
    if (error?.code === '42501') throw error;
    rpcError = error;
  }

  try {
    const directSummary = await fetchCollectionContextSummaryDirect(
      lotId || rpcSummary?.lot?.id || null,
      orderId || rpcSummary?.order?.id || getLotOrderId(rpcSummary?.lot) || null,
    );
    return mergeSummaries(rpcSummary, directSummary);
  } catch (error) {
    if (rpcSummary) {
      return {
        ...rpcSummary,
        warnings: [...(rpcSummary.warnings || []), error.message].filter(Boolean),
      };
    }
    throw rpcError || error;
  }
}

// ─── Registro de ocorrência vinculada a leitura ───────────────────────────────

/**
 * Registra ocorrência vinculada a uma leitura específica.
 */
export async function registerReadingOccurrence(payload) {
  const { data, error } = await supabase.rpc('register_reading_occurrence', {
    p_payload: payload,
  });
  if (error) throw new Error(`Falha ao registrar ocorrência: ${error.message}`);
  return data;
}
