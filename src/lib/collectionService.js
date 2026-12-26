import { supabase } from '@/lib/supabaseClient';
import { enrichCollectionTeamHistory } from '@/lib/collectionTeamHistory';
import { auditLog, AUDIT_ACTIONS } from '@/lib/auditLog';
import { rejectionErrorMessage } from '@/lib/qualityRejectionAccess';


function normalizeCurrentPieceStatus(piece) {
  if (!piece) return null;
  const status = String(piece.status || '').trim().toLowerCase();
  const replacementStatus = String(piece.replacement_status || '').trim().toLowerCase();

  if (status === 'blocked') return 'blocked';
  // 'replaced' = peça original reprovada resolvida via reposição: tag distinto para o histórico
  if (status === 'replaced' || replacementStatus === 'replaced') return 'approved_via_replacement';
  if (['completed', 'approved', 'active', 'in_progress'].includes(status) || ['in_production', 'completed'].includes(replacementStatus)) {
    return 'approved';
  }
  if (['rejected', 'replacement_requested'].includes(status) || replacementStatus === 'requested') return 'rejected';
  if (['rework', 'rework_pending', 'rework_in_progress'].includes(status)) return 'rework';
  return status || null;
}

function assertCollectionReadActive(signal) {
  if (signal?.aborted) throw new DOMException('Consulta de coleta cancelada.', 'AbortError');
}

/** Preserve the exact current-piece DTO; the RPC handles at most 50 UUIDs per call. */
export async function getCollectionPieceStatuses(pieceIds = [], { signal } = {}) {
  const ids = [...new Set(pieceIds.filter(Boolean))];
  const pieces = [];
  for (let start = 0; start < ids.length; start += 50) {
    assertCollectionReadActive(signal);
    let query = supabase.rpc('get_collection_piece_statuses_v1', { p_piece_ids: ids.slice(start, start + 50) });
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    assertCollectionReadActive(signal);
    if (error) throw error;
    pieces.push(...(data || []));
  }
  assertCollectionReadActive(signal);
  return pieces;
}

async function enrichCollectionRowsWithCurrentPieceStatus(rows, requestedStatus = null, signal) {
  // A decisão e a etapa pertencem à leitura. A peça pode ter avançado ou ter
  // sido substituída depois; esse estado atual fica em campos independentes.
  const readings = (rows || []).map((row) => {
    const payload = row.result_payload || {};
    const decision = row.result_status || payload.status || payload.result?.status
      || row.reading_status || row.event_status;
    const entryType = row.entry_type || payload.entry_type || payload.source || payload.result?.entry_type;
    const replacementApproval = decision === 'approved'
      && ['baixa_reposicao', 'replacement_approval'].includes(entryType);
    const eventStatus = replacementApproval ? 'approved_via_replacement'
      : ['wrong_step', 'wrong_cell', 'warning'].includes(decision) ? 'blocked' : decision;
    const readingStage = row.operation_name || payload.step_code || payload.route?.step_name
      || payload.result?.step_code || payload.result?.route?.step_name || row.current_stage_name;
    return {
      ...row,
      event_status: eventStatus,
      reading_status: eventStatus,
      reading_stage_name: readingStage,
      current_stage_name: readingStage,
    };
  });
  const filterReadings = (items) => requestedStatus ? items.filter((row) => (
    requestedStatus === 'approved'
      ? ['approved', 'approved_via_replacement'].includes(row.event_status)
      : row.event_status === requestedStatus
  )) : items;
  const pieceIds = [...new Set(readings.map((row) => row.piece_id).filter(Boolean))];
  if (!pieceIds.length) return filterReadings(readings);

  let pieces;
  try {
    pieces = await getCollectionPieceStatuses(pieceIds, { signal });
  } catch (error) {
    assertCollectionReadActive(signal);
    console.warn('Não foi possível sincronizar o estado atual das peças no histórico:', error);
    return filterReadings(readings);
  }

  const pieceMap = new Map((pieces || []).map((piece) => [piece.id, piece]));
  const enriched = readings.map((row) => {
    const piece = pieceMap.get(row.piece_id);
    if (!piece) return row;
    return {
      ...row,
      piece_status: piece.status,
      piece_current_stage: piece.current_stage || null,
      replacement_status: piece.replacement_status,
      traceability_code: row.traceability_code || piece.traceability_code || piece.piece_uid,
      piece_name: row.piece_name || piece.piece_name,
      route_steps: piece.route_steps || row.route_steps || [],
      completed_steps: piece.completed_steps || row.completed_steps || [],
      lot_id: row.lot_id || piece.lot_id,
      lot_code: row.lot_code || piece.lot_code,
      order_number: row.order_number || piece.order_number,
      client_name: row.client_name || piece.customer_name,
    };
  });

  return filterReadings(enriched);
}

/**
 * Busca o histórico de coletas usando a RPC otimizada do Supabase.
 */
export async function getCollectionHistory({
  cellId = null,
  cellName = null,
  workstationId = null,
  operatorId = null,
  shift = null,
  status = null,
  lotId = null,
  limit = 50,
  offset = 0,
  dateFrom = null,
  dateTo = null,
  signal
}) {
  const trimmedName = cellName?.trim();
  const resolvedCellId = cellId || null;

  assertCollectionReadActive(signal);
  let query = supabase.rpc('get_collection_history', {
    p_cell_id: resolvedCellId,
    p_workstation_id: workstationId,
    p_operator_id: operatorId,
    p_shift: shift,
    p_status: status,
    p_lot_id: lotId,
    p_limit: limit,
    p_offset: offset,
    p_date_from: dateFrom,
    p_date_to: dateTo,
    p_cell_name: trimmedName
  });
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  assertCollectionReadActive(signal);

  if (error) {
    console.error('rpc get_collection_history error:', error);
    throw error;
  }
  const rows = await enrichCollectionRowsWithCurrentPieceStatus(data || [], status, signal);
  assertCollectionReadActive(signal);
  const enriched = await enrichCollectionTeamHistory(rows, { signal });
  assertCollectionReadActive(signal);
  return enriched;
}

/**
 * Retorna a contagem total de coletas filtradas.
 */
export async function getCollectionHistoryCount({
  cellId = null,
  cellName = null,
  workstationId = null,
  operatorId = null,
  shift = null,
  status = null,
  lotId = null,
  dateFrom = null,
  dateTo = null,
  signal
}) {
  const trimmedName = cellName?.trim();
  const resolvedCellId = cellId || null;

  assertCollectionReadActive(signal);
  let query = supabase.rpc('get_collection_history_count', {
    p_cell_id: resolvedCellId,
    p_workstation_id: workstationId,
    p_operator_id: operatorId,
    p_shift: shift,
    p_status: status,
    p_lot_id: lotId,
    p_date_from: dateFrom,
    p_date_to: dateTo,
    p_cell_name: trimmedName
  });
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  assertCollectionReadActive(signal);

  if (error) throw error;
  return Number(data || 0);
}

/**
 * Inscreve no Supabase Realtime para escutar alterações de coletas na célula/posto
 */
export function subscribeToCollectionHistory({
  cellName,
  cellId,
  callback,
  onStatus,
  channelSuffix = '',
}) {
  const trimmedName = cellName?.trim();
  const uniqueId = Math.random().toString(36).substring(2, 7);
  const suffix = channelSuffix ? `-${channelSuffix}-${uniqueId}` : `-${uniqueId}`;
  const channelName = `collection-history-${trimmedName || cellId || 'all'}${suffix}`;

  const finalEventConfig = {
    // A fila assíncrona insere o evento como recebido/processando e só depois
    // o atualiza para synced/approved. Escutar apenas INSERT deixa a aba
    // "Aprovadas" congelada no estado anterior.
    event: '*',
    schema: 'public',
    table: 'production_collection_events',
  };
  // O ID evita perder notificações quando o nome cadastrado possui espaços
  // legados (ex.: "Furação "). O nome permanece como fallback compatível.
  if (cellId) finalEventConfig.filter = `cell_id=eq.${cellId}`;
  else if (trimmedName) finalEventConfig.filter = `cell_name=eq.${trimmedName}`;

  try {
    return supabase
      .channel(channelName)
      .on('postgres_changes', finalEventConfig, callback)
      .subscribe((status) => onStatus?.(status));
  } catch (err) {
    console.error('Erro ao subscrever ao canal realtime:', err);
    onStatus?.('CHANNEL_ERROR');
    return null;
  }
}

export function unsubscribeFromCollectionHistory(channel) {
  if (!channel) return Promise.resolve();
  try {
    return supabase.removeChannel(channel);
  } catch (err) {
    console.warn('Erro ao remover canal de realtime:', err);
    return Promise.resolve();
  }
}

/**
 * Escuta somente a troca do lote ativo da célula. A página de coleta usa este
 * canal estreito no lugar do canal global de todas as tabelas produtivas.
 */
export function subscribeToCollectionActiveContext({
  cellId,
  cellName,
  callback,
  onReady,
  onStatus,
  channelSuffix = '',
}) {
  const trimmedName = cellName?.trim();
  const uniqueId = Math.random().toString(36).substring(2, 7);
  const suffix = channelSuffix ? `-${channelSuffix}-${uniqueId}` : `-${uniqueId}`;
  const channelName = `collection-active-context-${trimmedName || cellId || 'all'}${suffix}`;
  const contextEventConfig = {
    schema: 'public',
    table: 'production_cell_active_contexts',
  };

  if (cellId) contextEventConfig.filter = `cell_id=eq.${cellId}`;
  else if (trimmedName) contextEventConfig.filter = `cell_name=eq.${trimmedName}`;

  try {
    return supabase
      .channel(channelName)
      // O contrato desta projeção é append/upsert: as rotinas produtivas fazem
      // apenas INSERT/UPDATE. DELETE não aceita filtro no Postgres Changes e,
      // por isso, não deve abrir uma assinatura global em todas as estações.
      .on('postgres_changes', { ...contextEventConfig, event: 'INSERT' }, callback)
      .on('postgres_changes', { ...contextEventConfig, event: 'UPDATE' }, callback)
      // O evento system confirma que o listener de CDC do servidor está
      // pronto. Uma nova fotografia após essa confirmação fecha a janela entre
      // o primeiro GET e a assinatura efetiva do websocket.
      .on('system', {}, (payload = {}) => {
        if (payload.extension === 'postgres_changes' && payload.status === 'ok') {
          onReady?.(payload);
        }
      })
      .subscribe((status) => onStatus?.(status));
  } catch (error) {
    console.error('Erro ao subscrever ao contexto ativo da coleta:', error);
    onStatus?.('CHANNEL_ERROR');
    return null;
  }
}

export function unsubscribeFromCollectionActiveContext(channel) {
  return unsubscribeFromCollectionHistory(channel);
}

/**
 * Retorna os KPIs calculados de acordo com os filtros aplicados
 */
const SNAPSHOT_SCHEMA_BACKOFF_MS = 60_000;
let snapshotUnavailableUntil = 0;

function missingCollectionRpc(error) {
  return error?.code === 'PGRST202' || error?.code === '42883';
}

function unavailableCollectionMetrics() {
  return Object.assign(new Error('Indicadores indisponíveis. Aguardando sincronização com o servidor.'), {
    code: 'COLLECTION_METRICS_UNAVAILABLE',
  });
}

export async function getCollectionKpis({
  cellId = null,
  cellName = null,
  workstationId = null,
  operatorId = null,
  shift = null,
  dateFrom = null,
  dateTo = null,
  pcpImportBatchId = null,
  lotId = null,
}) {
  let resolvedCellName = cellName?.trim();
  if (cellId && !resolvedCellName) {
    const { data: cell, error } = await supabase.from('cells').select('name').eq('id', cellId).maybeSingle();
    if (error) throw error;
    resolvedCellName = cell?.name;
  }
  if (!resolvedCellName) throw unavailableCollectionMetrics();

  // A missing deployed RPC is a capability issue, not a reason to download the
  // entire production database in every browser. Retry discovery after one minute.
  if (Date.now() >= snapshotUnavailableUntil) {
    const { data: snapshotV2, error } = await supabase.rpc('get_collection_dashboard_snapshot_v2', {
      p_cell_name: resolvedCellName,
      p_workstation_id: workstationId,
      p_operator_id: operatorId,
      p_pcp_import_batch_id: pcpImportBatchId,
      p_lot_id: lotId,
    });
    if (error) {
      if (!missingCollectionRpc(error)) throw error;
      snapshotUnavailableUntil = Date.now() + SNAPSHOT_SCHEMA_BACKOFF_MS;
    } else {
      snapshotUnavailableUntil = 0;
      if (!snapshotV2?.lot_kpis) throw unavailableCollectionMetrics();
      const kpis = snapshotV2.lot_kpis;
      const knownMetric = (value) => value == null || !Number.isFinite(Number(value)) ? null : Number(value);
      return {
        expected: knownMetric(kpis.expected),
        approved: knownMetric(kpis.approved),
        rejected: knownMetric(kpis.rejected),
        pending: knownMetric(kpis.pending),
        rework: knownMetric(kpis.rework),
        replacement: knownMetric(kpis.replacement),
        metrics_scope: snapshotV2.metrics_scope,
        planning_status: snapshotV2.planning_status,
        state_version: snapshotV2.state_version,
        active_context: snapshotV2.active_context,
        active_general_lots: Array.isArray(snapshotV2.active_general_lots)
          ? snapshotV2.active_general_lots
          : [],
      };
    }
  }

  // Compatibility uses a scoped server aggregate only. Network/permission failures
  // propagate to React Query, preserving the last successful snapshot (never zero).
  const { data: snapshot, error } = await supabase.rpc('get_collection_cell_snapshot', {
    p_cell_name: resolvedCellName,
    p_workstation_id: workstationId,
    p_shift: shift,
    p_date_from: dateFrom,
    p_date_to: dateTo,
    p_pcp_import_batch_id: pcpImportBatchId,
    p_lot_id: lotId,
  });
  if (error) throw error;
  if (snapshot && typeof snapshot === 'object' && ('expected' in snapshot || 'approved' in snapshot)) {
    return snapshot;
  }
  throw unavailableCollectionMetrics();
}

/**
 * Busca as últimas leituras de uma célula/posto (Retrocompatibilidade).
 */
export async function getRecentReadsByCell({ cellName, workstationId, limit = 10 }) {
  if (!cellName) return [];
  return getCollectionHistory({ cellName, workstationId, limit });
}

/**
 * Busca a rastreabilidade completa de uma peça a partir do seu ID ou código.
 */
export async function getPieceTraceability(pieceIdOrCode, { signal, automaticReadingsOnly = false } = {}) {
  const assertActive = () => {
    if (signal?.aborted) throw new DOMException('Consulta da peça cancelada.', 'AbortError');
  };
  const runRead = async (query) => {
    assertActive();
    const response = await (signal ? query.abortSignal(signal) : query);
    assertActive();
    return response;
  };
  assertActive();
  if (!pieceIdOrCode) throw new Error('Código ou ID da peça inválido.');

  const target = typeof pieceIdOrCode === 'object'
    ? (pieceIdOrCode.piece_uid || pieceIdOrCode.traceability_code || pieceIdOrCode.piece_code || pieceIdOrCode.tag_value || pieceIdOrCode.raw_value || pieceIdOrCode.id || pieceIdOrCode.piece_id)
    : String(pieceIdOrCode);

  if (!target) throw new Error('Código ou ID da peça é obrigatório.');

  const literalTarget = JSON.stringify(String(target));
  const literalLikeTarget = JSON.stringify('%' + String(target) + '%');
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(target);
  let piece = null;
  let pcpRowData = null;
  let pointPieceFound = false;
  const pieceProjection = automaticReadingsOnly ? '*' : `
    *, production_lots(id,lot_code,customer_name,
      production_orders:production_orders!production_order_id(id,order_code,order_number,customer_name))`;

  try {
    // 1. Busca canônica em production_pieces por ID, piece_uid ou traceability_code
    if (isUuid) {
      if (typeof supabase.rpc === 'function') {
        const { data, error } = await runRead(supabase.rpc('get_collection_piece_details_v1', { p_piece_id: target }));
        if (!error && data && data.id === target) { piece = data; pointPieceFound = true; }
        else if (error) console.warn('Erro ao consultar identidade canônica da peça:', error);
      }
      if (!piece) {
        const { data, error } = await runRead(supabase.from('production_pieces')
          .select(pieceProjection).eq('id', target).maybeSingle());
        if (!error && data) piece = data;
      }
    }

    if (!piece) {
      const { data, error } = await runRead(supabase
        .from('production_pieces')
        .select(pieceProjection)
        .or([
          `piece_uid.eq.${literalTarget}`,
          `traceability_code.eq.${literalTarget}`,
          `piece_code.eq.${literalTarget}`,
          ...(isUuid ? [`id.eq.${literalTarget}`] : []),
        ].join(','))
        .maybeSingle());
      if (!error && data) piece = data;
    }

    if (!piece && !isUuid) {
      const { data, error } = await runRead(supabase
        .from('production_pieces')
        .select(pieceProjection)
        .or(`piece_uid.ilike.${literalLikeTarget},traceability_code.ilike.${literalLikeTarget},piece_code.ilike.${literalLikeTarget}`)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle());
      if (!error && data) piece = data;
    }

    // Dados comerciais são usados no detalhe explícito. A atualização automática
    // da página consome somente readings e mantém todas as aliases da linha inteira.
    if (pointPieceFound && !automaticReadingsOnly && piece.lot_id) {
      const { data, error } = await runRead(supabase.from('production_lots')
        .select('id,lot_code,customer_name,production_orders:production_orders!production_order_id(id,order_code,order_number,customer_name)')
        .eq('id', piece.lot_id).maybeSingle());
      if (!error) piece = { ...piece, production_lots: data };
      else console.warn('Erro ao consultar lote/pedido da peça:', error);
    }

    const pcpBarcode = piece?.traceability_code || piece?.piece_code || piece?.piece_uid || target;
    const literalPcpBarcode = JSON.stringify(String(pcpBarcode));
    // 2. Busca fallback em pcp_import_rows (ledger do PCP retaguarda)
    if (!automaticReadingsOnly) try {
      const { data: pcpRow } = await runRead(supabase
        .from('pcp_import_rows')
        .select('normalized_payload, barcode_raw')
        .or(`barcode_raw.eq.${literalPcpBarcode},barcode_normalized.eq.${literalPcpBarcode}`)
        .limit(1)
        .maybeSingle());

      if (pcpRow?.normalized_payload) {
        pcpRowData = pcpRow.normalized_payload;
      }
    } catch (pcpErr) {
      assertActive();
      console.warn('Erro ao consultar retaguarda pcp_import_rows:', pcpErr);
    }
  } catch (err) {
    assertActive();
    console.warn('Erro ao buscar peça em production_pieces:', err);
  }

  const uidToSearch = piece?.piece_uid || target;
  const tcodeToSearch = piece?.traceability_code || piece?.piece_code || target;
  const pcodeToSearch = piece?.piece_code || target;
  const idToSearch = piece?.id || (isUuid ? target : null);

  let filterConditions = [
    `tag_value.eq.${JSON.stringify(String(uidToSearch))}`,
    `tag_value.eq.${JSON.stringify(String(tcodeToSearch))}`,
    `tag_value.eq.${JSON.stringify(String(pcodeToSearch))}`,
    `tag_value.ilike.${literalLikeTarget}`,
    `piece_code.eq.${JSON.stringify(String(uidToSearch))}`,
    `piece_code.eq.${JSON.stringify(String(tcodeToSearch))}`,
    `piece_code.eq.${JSON.stringify(String(pcodeToSearch))}`,
    `piece_code.ilike.${literalLikeTarget}`,
    `raw_value.eq.${JSON.stringify(String(uidToSearch))}`,
    `raw_value.eq.${JSON.stringify(String(tcodeToSearch))}`,
    `raw_value.eq.${JSON.stringify(String(pcodeToSearch))}`,
    `raw_value.ilike.${literalLikeTarget}`,
    `traceability_code.eq.${JSON.stringify(String(tcodeToSearch))}`,
    `traceability_code.ilike.${literalLikeTarget}`
  ];
  if (idToSearch) {
    filterConditions.push(`piece_id.eq.${JSON.stringify(String(idToSearch))}`);
  }

  let readings = [];
  try {
    const { data: readingsData, error: readingsError } = await runRead(supabase
      .from('production_stage_readings')
      .select('*')
      .or(filterConditions.join(','))
      .order('created_at', { ascending: true }));

    if (!readingsError && readingsData) {
      readings = readingsData;
    }
  } catch (e) {
      assertActive();
    console.warn('Erro ao buscar leituras de rastreabilidade:', e);
  }

  // O status da peça é canônico. A leitura anterior pode continuar aprovada
  // no histórico, mas não pode sobrescrever uma reprovação já confirmada.
  let computedStatus = normalizeCurrentPieceStatus(piece);
  if (!computedStatus) {
    if (readings.some((reading) => reading.status === 'rejected')) computedStatus = 'rejected';
    else if (readings.some((reading) => reading.status === 'blocked')) computedStatus = 'blocked';
    else if (readings.some((reading) => reading.status === 'approved')) computedStatus = 'approved';
    else computedStatus = 'pending';
  }

  // 3. Montar objeto consolidado da peça garantindo que nenhum campo físico fique vazio
  const resolvedPiece = {
    id: piece?.id || (isUuid ? target : null),
    piece_uid: piece?.piece_uid || target,
    traceability_code: piece?.traceability_code || piece?.piece_code || target,
    piece_code: piece?.piece_code || target,
    piece_name: piece?.piece_name || pcpRowData?.pieceName || 'Peça de Produção MES',
    material: piece?.material || pcpRowData?.material || 'MDF',
    color: piece?.color || pcpRowData?.color || 'Padrão',
    thickness: Number(piece?.thickness || pcpRowData?.thickness || 15),
    width: Number(piece?.width || pcpRowData?.width || 0),
    height: Number(piece?.height || pcpRowData?.height || 0),
    length: Number(piece?.length || piece?.height || pcpRowData?.height || 0),
    environment: piece?.environment || pcpRowData?.environmentName || 'Geral',
    module_name: piece?.module_name || pcpRowData?.moduleName || 'Móvel',
    status: computedStatus,
    current_stage: piece?.current_stage || 'Corte',
    lot_id: piece?.lot_id || null,
    lot_code: piece?.lot_code || piece?.production_lots?.lot_code || pcpRowData?.lotCode || null,
    order_number: piece?.order_number || piece?.production_lots?.production_orders?.order_number || piece?.production_lots?.production_orders?.order_code || pcpRowData?.orderCode || null,
    customer_name: piece?.customer_name || piece?.production_lots?.production_orders?.customer_name || piece?.production_lots?.customer_name || pcpRowData?.customer || null,
    replacement_status: piece?.replacement_status || 'none',
    production_lots: piece?.production_lots || {
      id: null,
      lot_code: pcpRowData?.lotCode || 'LOTE-PCP',
      production_orders: {
        id: null,
        order_code: pcpRowData?.orderCode || 'PED-PCP',
        customer_name: pcpRowData?.customer || 'Cliente Retaguarda'
      }
    }
  };

  // 4. Resolução de Rota Produtiva com fallback automático do PCP
  let route = [];
  if (!automaticReadingsOnly && resolvedPiece.lot_id) {
    try {
      const { data: routeData } = await runRead(supabase
        .from('production_routes')
        .select('*')
        .eq('lot_id', resolvedPiece.lot_id)
        .order('step_order', { ascending: true }));
      route = routeData || [];
    } catch (e) {
      assertActive();
      console.warn('Erro ao buscar rota produtiva do lote:', e);
    }
  }

  // Se a tabela de rotas do lote estiver vazia, montar a rota a partir do roteiro PCP da peça
  if (!automaticReadingsOnly && (!route || route.length === 0)) {
    const STEP_NAMES = {
      cut: 'Corte',
      edge: 'Borda',
      drill: 'Furação',
      cnc: 'Usinagem CNC',
      canal: 'Canal',
      maranello: 'Maranello',
      portajoias: 'Porta Joias',
      sorrento: 'Sorrento',
      usi_especial: 'Usi Especial',
      rasgo_freggio: 'Rasgo Freggio',
      joinery: 'Marcenaria',
      separation: 'Separação',
      packaging: 'Embalagem'
    };

    let rawSteps = piece?.route_steps;
    if (!rawSteps && pcpRowData?.route) {
      const text = String(pcpRowData.route).toUpperCase();
      rawSteps = [];
      if (text.includes('CORT')) rawSteps.push('cut');
      if (text.includes('BORD')) rawSteps.push('edge');
      if (text.includes('FUR')) rawSteps.push('drill');
      if (text.includes('CNC') || text.includes('USIN')) rawSteps.push('cnc');
      if (text.includes('MARC')) rawSteps.push('joinery');
      rawSteps.push('separation', 'packaging');
    }

    if (!rawSteps || rawSteps.length === 0) {
      rawSteps = ['cut', 'edge', 'cnc', 'separation', 'packaging'];
    }

    route = rawSteps.map((stepCode, idx) => ({
      id: `step-${idx}`,
      step_order: idx + 1,
      step_name: STEP_NAMES[stepCode] || stepCode,
      code: stepCode
    }));
  }

  return {
    piece: resolvedPiece,
    readings,
    route
  };
}

/**
 * Reprova uma peça de produção e registra a ação de auditoria.
 */
export async function rejectPieceFromCollection({
  pieceId,
  traceabilityCode,
  reason,
  notes,
  action,
  defectId = null,
  defectCode = null,
  defectName = null,
  sixMCategory = 'Método',
  severity = 'medium',
  disposition = 'scrap',
  requiresReplacement = true,
  operatorId,
  operatorName,
  cellName,
  workstationId,
  clientEventId = null,
  client_event_id = null
}) {
  if (!pieceId && !traceabilityCode) throw new Error('ID ou código da peça é obrigatório.');

  let targetPieceId = pieceId || null;

  // Se pieceId não for informado e tivermos um código de rastreamento, busca o ID da peça no banco
  if (!targetPieceId && traceabilityCode) {
    try {
      const { data } = await supabase
        .from('production_pieces')
        .select('id')
        .or(`piece_uid.eq.${traceabilityCode},traceability_code.eq.${traceabilityCode},piece_code.eq.${traceabilityCode}`)
        .limit(1)
        .maybeSingle();

      if (data?.id) {
        targetPieceId = data.id;
      }
    } catch (err) {
      console.warn('Pré-resolução do código da peça para reprovação:', err);
    }
  }

  const rpcPayload = {
    piece_id: targetPieceId,
    traceability_code: traceabilityCode,
    reason,
    notes,
    disposition: disposition || (action === 'block' ? 'hold' : (action === 'rework' ? 'rework' : (action === 'replacement' ? 'replacement' : 'scrap'))),
    requires_replacement: requiresReplacement,
    defect_id: defectId || null,
    defect_code: defectCode || null,
    defect_name: defectName || reason,
    six_m_category: sixMCategory || 'Método',
    severity: severity || 'medium',
    operator_name: operatorName,
    operator_id: operatorId || null,
    cell_name: cellName,
    machine_id: workstationId || null,
    client_event_id: clientEventId || client_event_id || crypto.randomUUID()
  };

  const { data: rpcResult, error: rpcError } = await supabase.rpc('register_quality_rejection', {
    p_payload: rpcPayload
  });

  if (rpcError) {
    console.error('Erro na RPC register_quality_rejection:', rpcError);
    throw new Error(rejectionErrorMessage(rpcError));
  }

  if (!rpcResult?.success) {
    throw new Error(rpcResult?.message || 'A reprovação não foi confirmada pelo banco de dados.');
  }

  await auditLog(
    AUDIT_ACTIONS.STEP_SCRAP,
    'production_piece',
    pieceId || rpcResult?.nonconformity_id,
    { reason, notes, action, disposition, rpcResult }
  );

  return { success: true, ...rpcResult };
}

/**
 * Retorna o fluxo produtivo da peça
 */
export async function getPieceFlow(pieceId) {
  const { data: piece, error: pieceError } = await supabase
    .from('production_pieces')
    .select('id, piece_name, piece_uid, current_stage, status, lot_id')
    .eq('id', pieceId)
    .single();

  if (pieceError) throw pieceError;

  const { data: route, error: routeError } = await supabase
    .from('production_routes')
    .select('*')
    .eq('lot_id', piece.lot_id)
    .order('step_order', { ascending: true });

  if (routeError) throw routeError;

  const { data: readings } = await supabase
    .from('production_stage_readings')
    .select('step_name, status')
    .eq('tag_value', piece.piece_uid);

  const completedSteps = (readings || [])
    .filter(r => r.status === 'approved')
    .map(r => r.step_name);

  return {
    piece,
    route: route || [],
    completedSteps: completedSteps || [],
    currentStage: piece.current_stage,
    status: piece.status
  };
}

/**
 * Solicita reposição de peça de produção via RPC transacional.
 * Cria entrada em replacement_orders com status 'requested' e retorna o código da ordem.
 */
export async function requestPieceReplacement({ pieceId, reason, notes, priority = 'high' }) {
  if (!pieceId) throw new Error('ID da peça original é obrigatório.');

  const { data, error } = await supabase.rpc('request_piece_replacement', {
    p_payload: {
      original_piece_id: pieceId,
      reason: reason || 'Solicitação de reposição via coleta',
      priority,
      notes: notes || ''
    }
  });

  if (error) throw error;

  await auditLog(
    'piece_replacement_requested',
    'production_piece',
    pieceId,
    { action: 'replacement_requested', reason, notes }
  );

  return data;
}

export async function getOperatorShiftKpisV2(operatorId, referenceTime = new Date()) {
  if (!operatorId) return { approved: 0, rejected: 0, blocked: 0 };
  const { data, error } = await supabase.rpc('get_operator_shift_kpis_v2', {
      p_operator_id: operatorId,
      p_reference_time: referenceTime instanceof Date ? referenceTime.toISOString() : referenceTime,
    });
    if (error) throw error;
    if (data) {
      const quantity = data.approved_quantity == null ? null : Number(data.approved_quantity);
      const goal = data.shift_goal == null ? null : Number(data.shift_goal);
      return {
        approved: Number(data.approved) || 0,
        rejected: Number(data.rejected) || 0,
        blocked: Number(data.blocked) || 0,
        shift_started_at: data.shift_started_at,
        shift_ends_at: data.shift_ends_at,
        shift_work_date: data.shift_work_date,
        shift_name: data.shift_name || null,
        off_shift: data.off_shift === true,
        // Approved production in the station's own unit (meters, sheets, pieces).
        metric_unit: data.metric_unit || null,
        metric_unit_label: data.metric_unit_label || null,
        approved_quantity: Number.isFinite(quantity) ? quantity : null,
        shift_goal: Number.isFinite(goal) && goal > 0 ? goal : null,
      };
    }
  throw unavailableCollectionMetrics();
}

export const rejectPiece = rejectPieceFromCollection;
