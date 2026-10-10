/**
 * AC.Prod MES — Service de Alertas Operacionais Industriais
 * 
 * Gerencia o monitoramento e a resolução de alertas industriais na fábrica (peça parada, sumida, retrabalho atrasado, etc.).
 * Grava na tabela public.alert_logs com chaves únicas ('signature') para evitar duplicação.
 */

import { supabase } from '@/lib/supabaseClient';
import { fetchLatestMesReadings } from '@/lib/mesLatestReadings';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { canonicalProductionStage, normalizeProductionName } from '@/lib/productionStagePolicyService';
import { fetchCompleteAlertInput } from '@/lib/alertDiagnosticInput';

export const ACTIVE_ALERTS_QUERY_KEY = ['unresolved-alerts-list'];

const STAGE_CODE_TO_NAME = {
  cut: 'Corte',
  edge: 'Borda',
  drill: 'Furação',
  cnc: 'Usinagem',
  joinery: 'Marcenaria',
  separation: 'Separação',
  packaging: 'Embalagem',
  shipping: 'Expedição'
};

const STAGE_LIMITS_HOURS = {
  cut: 4,
  edge: 8,
  drill: 8,
  cnc: 8,
  joinery: 12,
  separation: 12,
  packaging: 8,
  shipping: 24,
  // Suporte a nomes em português caso estejam salvos diretamente na peça
  'Corte': 4,
  'Borda': 8,
  'Bordo': 8,
  'Furação': 8,
  'Usinagem': 8,
  'Marcenaria': 12,
  'Separação': 12,
  'Embalagem': 8,
  'Expedição': 24
};

function getStageDisplayName(stage) {
  if (!stage) return 'Geral';
  const clean = stage.trim().toLowerCase();
  if (STAGE_CODE_TO_NAME[clean]) return STAGE_CODE_TO_NAME[clean];
  const matched = Object.entries(STAGE_CODE_TO_NAME).find(([k, v]) => v.toLowerCase() === clean);
  if (matched) return matched[1];
  return stage;
}

function getStageCode(stage) {
  if (!stage) return 'general';
  const clean = stage.trim().toLowerCase();
  if (STAGE_CODE_TO_NAME[clean]) return clean;
  const matched = Object.entries(STAGE_CODE_TO_NAME).find(([k, v]) => v.toLowerCase() === clean);
  if (matched) return matched[0];
  return clean;
}

export function canonicalAlertStage(stage) {
  return ['maranello', 'sorrento', 'gallardos', 'puxadorescavagallardos', 'puxadorcavagallardos'].includes(normalizeProductionName(stage))
    ? 'joinery' : canonicalProductionStage(stage);
}

// Display names must come from the selected sector's actual cell catalog.
export function resolveAlertCell(stage, cells = []) {
  const exact = cells.find(cell => cell.name.trim().toLowerCase() === String(stage || '').trim().toLowerCase());
  if (exact) return exact.name;
  const canonical = canonicalAlertStage(stage);
  const matches = cells.filter(cell => canonicalProductionStage(cell.name) === canonical);
  if (matches.length > 1) throw new Error('Há mais de uma célula para a etapa do alerta. Confira o cadastro antes de diagnosticar.');
  return matches[0]?.name || getStageDisplayName(stage);
}

// Concurrent mounts share a diagnostic only within the same validated workspace.
const diagnostics = new Map();
export function runOperationalAlertDiagnostics() {
  const captured = getWorkspaceContext();
  const key = JSON.stringify([captured?.accountId, captured?.id, captured?.generation]);
  if (diagnostics.has(key)) return diagnostics.get(key);
  const pending = diagnose(captured).finally(() => diagnostics.delete(key));
  diagnostics.set(key, pending);
  return pending;
}

async function diagnose(captured) {
  const alertsTriggered = [];
  const activeSignatures = new Set();
  const nowDate = new Date();

  try {
    // ─────────────────────────────────────────────────────────────
    // 1. CARREGAR DADOS DE AUXÍLIO (LOTES E BATCHES)
    // ─────────────────────────────────────────────────────────────
    const [lotsResult, batchesResult] = await Promise.all([
      fetchCompleteAlertInput(() => supabase.from('production_lots')
        .select('id, lot_code, status, customer_name, progress_percent, pcp_import_batch_id, production_orders:production_orders!production_order_id ( delivery_date, customer_name )', { count: 'exact' })),
      fetchCompleteAlertInput(() => supabase.from('promob_import_batches')
        .select('id, general_lot_code, progress_percent', { count: 'exact' }))
    ]);


    const lotMap = {};
    if (lotsResult) {
      lotsResult.forEach(l => {
        lotMap[l.id] = l;
      });
    }

    const batchMap = {};
    if (batchesResult) {
      batchesResult.forEach(b => {
        batchMap[b.id] = b;
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 2. DIAGNÓSTICO: Peças Retidas / Paradas & Peças Especiais
    // ─────────────────────────────────────────────────────────────
    const pieces = await fetchCompleteAlertInput(() => supabase.from('production_pieces')
      .select('id, piece_uid, piece_name, current_stage, status, is_active, updated_at, lot_id, production_order_id, pcp_import_batch_id, manual_joinery, manual_joinery_reason', { count: 'exact' })
      .not('status', 'in', '(completed,cancelled,shipped)'));

    const groupedStuckPieces = {};
    const stuckPieceIds = [];

    if (pieces) {
      pieces.forEach(p => {
        if (p.is_active === false || p.status === 'replaced') return;
        const lot = lotMap[p.lot_id] || {};
        const batch = batchMap[p.pcp_import_batch_id || lot.pcp_import_batch_id] || {};
        const customerName = lot.customer_name || lot.production_orders?.customer_name || 'Desconhecido';

        // 2a. Peças especiais aguardando baixa manual na Marcenaria
        if (p.manual_joinery && p.status !== 'completed' && p.status !== 'shipped' && p.status !== 'cancelled') {
          const signature = `pending_special_piece:${p.id}`;
          activeSignatures.add(signature);
          alertsTriggered.push({
            signature,
            cell: resolveAlertCell('joinery', captured?.cells),
            message: `Peça especial "${p.piece_name}" (${p.piece_uid}) do cliente ${customerName} aguardando baixa manual na Marcenaria.`,
            severity: 'warning',
            metadata: {
              type: 'special_piece',
              piece_id: p.id,
              piece_uid: p.piece_uid,
              piece_name: p.piece_name,
              lot_id: p.lot_id,
              lot_code: lot.lot_code || 'Avulso',
              customer_name: customerName,
              general_lot_code: batch.general_lot_code || 'N/A',
              general_lot_progress: batch.progress_percent ? Number(batch.progress_percent) : 0,
              client_lot_progress: lot.progress_percent ? Number(lot.progress_percent) : 0,
              reason: p.manual_joinery_reason || 'Pendente de acabamento'
            }
          });
        }

        // 2b. Peças retidas na etapa (atrasadas)
        const stage = p.current_stage;
        if (stage && !['packaging', 'shipping', 'embalagem', 'expedição'].includes(stage.toLowerCase()) && stage !== 'created' && stage !== 'completed' && stage !== 'shipped' && stage !== 'cancelled') {
          const limitHours = STAGE_LIMITS_HOURS[canonicalAlertStage(stage)] || 12;
          const timeSpentMs = nowDate - new Date(p.updated_at);
          const timeSpentHours = timeSpentMs / (1000 * 60 * 60);

          if (timeSpentHours > limitHours) {
            const lotId = p.lot_id || 'no-lot';
            const batchId = p.pcp_import_batch_id || lot.pcp_import_batch_id || 'no-batch';
            const groupKey = `${batchId}:${lotId}:${stage}`;

            if (!groupedStuckPieces[groupKey]) {
              groupedStuckPieces[groupKey] = {
                batchId,
                lotId,
                stage,
                pieces: [],
                minUpdatedAt: p.updated_at,
                maxTimeSpentHours: timeSpentHours,
                lastMovement: p.updated_at
              };
            }

            groupedStuckPieces[groupKey].pieces.push(p);
            stuckPieceIds.push(p.id);
            if (new Date(p.updated_at) < new Date(groupedStuckPieces[groupKey].minUpdatedAt)) {
              groupedStuckPieces[groupKey].minUpdatedAt = p.updated_at;
            }
            if (timeSpentHours > groupedStuckPieces[groupKey].maxTimeSpentHours) {
              groupedStuckPieces[groupKey].maxTimeSpentHours = timeSpentHours;
            }
            if (new Date(p.updated_at) > new Date(groupedStuckPieces[groupKey].lastMovement)) {
              groupedStuckPieces[groupKey].lastMovement = p.updated_at;
            }
          }
        }
      });
    }

    // POSTs limitados consultam apenas a última leitura, sem URLs extensas ou o histórico completo.
    const readingsMap = await fetchLatestMesReadings(supabase, stuckPieceIds);

    // Criar alertas agrupados de peças paradas por lote geral + pedido + etapa
    Object.values(groupedStuckPieces).forEach(group => {
      const lot = lotMap[group.lotId] || {};
      const batch = batchMap[group.batchId] || {};
      const lotCode = lot.lot_code || 'Avulso';
      const batchCode = batch.general_lot_code || 'Avulso';
      const customerName = lot.customer_name || 'Desconhecido';
      const stageName = resolveAlertCell(group.stage, captured?.cells);
      const count = group.pieces.length;
      const oldestDate = new Date(group.minUpdatedAt).toLocaleString('pt-BR');

      // Obter o último operador e máquina do grupo
      let lastOperator = null;
      let lastMachine = null;
      let latestMovementObj = null;

      group.pieces.forEach(p => {
        const r = readingsMap[p.id];
        if (r) {
          if (!latestMovementObj || new Date(r.created_at) > new Date(latestMovementObj.created_at)) {
            latestMovementObj = r;
          }
        }
      });

      if (latestMovementObj) {
        lastOperator = latestMovementObj.operator;
        lastMachine = latestMovementObj.machine_name;
      }

      const generalProgress = batch.progress_percent ? Number(batch.progress_percent) : 0;
      const clientProgress = lot.progress_percent ? Number(lot.progress_percent) : 0;

      const signature = `stuck_pieces_group:${group.batchId}:${group.lotId}:${group.stage}`;
      activeSignatures.add(signature);

      const msg = `Lote Geral: ${batchCode} | Pedido: ${lotCode} (${customerName}) - ${count} peça(s) retida(s) em ${stageName} há mais de ${Math.round(group.maxTimeSpentHours)}h. A mais antiga desde: ${oldestDate}.`;

      alertsTriggered.push({
        signature,
        cell: stageName,
        message: msg,
        severity: 'warning',
        metadata: {
          type: 'stuck_pieces_group',
          piece_ids: group.pieces.map(p => p.id),
          piece_count: count,
          general_lot_id: group.batchId,
          general_lot_code: batchCode,
          client_lot_id: group.lotId,
          client_lot_code: lotCode,
          customer_name: customerName,
          stage: group.stage,
          stage_name: stageName,
          max_hours: group.maxTimeSpentHours,
          oldest_piece_updated_at: group.minUpdatedAt,
          last_operator: lastOperator,
          last_machine: lastMachine,
          last_movement_at: group.lastMovement,
          general_lot_progress: generalProgress,
          client_lot_progress: clientProgress
        }
      });
    });

    // ─────────────────────────────────────────────────────────────
    // 3. DIAGNÓSTICO: Lotes Bloqueados ou Atrasados
    // ─────────────────────────────────────────────────────────────
    if (lotsResult) {
      lotsResult.forEach(l => {
        const batch = batchMap[l.pcp_import_batch_id] || {};
        const customerName = l.customer_name || l.production_orders?.customer_name || 'Desconhecido';
        const deliveryDateStr = l.delivery_date || l.production_orders?.delivery_date;

        // 3a. Lote atrasado
        if (deliveryDateStr) {
          const delivery = new Date(deliveryDateStr);
          const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(nowDate);
          if (deliveryDateStr.slice(0, 10) < today && !['completed', 'shipped', 'cancelled'].includes(l.status)) {
            const signature = `late_lot:${l.id}:${deliveryDateStr}`;
            activeSignatures.add(signature);
            alertsTriggered.push({
              signature,
              cell: 'PCP',
              message: `Lote ${l.lot_code} está em atraso. Prazo acordado de entrega vencido em: ${delivery.toLocaleDateString('pt-BR')}.`,
              severity: 'critical',
              metadata: {
                type: 'late_lot',
                lot_id: l.id,
                lot_code: l.lot_code,
                delivery_date: deliveryDateStr,
                customer_name: customerName,
                general_lot_code: batch.general_lot_code || 'N/A',
                general_lot_progress: batch.progress_percent ? Number(batch.progress_percent) : 0,
                client_lot_progress: l.progress_percent ? Number(l.progress_percent) : 0
              }
            });
          }
        }

        // 3b. Lote bloqueado
        if (l.status === 'blocked') {
          const signature = `blocked_lot:${l.id}`;
          activeSignatures.add(signature);
          alertsTriggered.push({
            signature,
            cell: 'Fábrica',
            message: `O Lote ${l.lot_code} encontra-se BLOQUEADO para produção. Libere as pendências.`,
            severity: 'critical',
            metadata: {
              type: 'blocked_lot',
              lot_id: l.id,
              lot_code: l.lot_code,
              customer_name: customerName,
              general_lot_code: batch.general_lot_code || 'N/A',
              general_lot_progress: batch.progress_percent ? Number(batch.progress_percent) : 0,
              client_lot_progress: l.progress_percent ? Number(l.progress_percent) : 0
            }
          });
        }
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 4. DIAGNÓSTICO: Retrabalho Pendente
    // ─────────────────────────────────────────────────────────────
    const reworkOrders = await fetchCompleteAlertInput(() => supabase.from('rework_orders')
      .select('id, original_piece_id, replacement_piece_id, stage_at_damage, rework_reasons ( description )', { count: 'exact' })
      .eq('status', 'pending'));

    if (reworkOrders) {
      reworkOrders.forEach(rw => {
        const signature = `pending_rework:${rw.id}`;
        activeSignatures.add(signature);
        alertsTriggered.push({
          signature,
          cell: resolveAlertCell(rw.stage_at_damage || 'Qualidade', captured?.cells),
          message: `Ordem de retrabalho #${rw.id.substring(0, 8)} pendente. Motivo: ${rw.rework_reasons?.description || 'não informado'}.`,
          severity: 'warning',
          metadata: {
            type: 'pending_rework',
            rework_order_id: rw.id,
            piece_id: rw.original_piece_id
          }
        });
      });
    }

    // ─────────────────────────────────────────────────────────────
    // Embalagem e expedição são acompanhadas no Promob. Seu histórico não
    // é reconciliado por este diagnóstico do chão de fábrica.
    // ─────────────────────────────────────────────────────────────
    // 6. DIAGNÓSTICO: Coletas com status error & pending/processing travadas (>15 min)
    // ─────────────────────────────────────────────────────────────
    const collectionFailures = ['error', 'not_found', 'invalid', 'rejected', 'blocked', 'out_of_sequence', 'invalid_context', 'wrong_step', 'wrong_cell'];
    const collectionEvents = await fetchCompleteAlertInput(() => supabase.from('production_collection_events')
      .select('id, cell_name, operator_name, status, result_status, error_message, created_at, lot_code, customer_name', { count: 'exact' })
      .or(`status.in.(${[...collectionFailures, 'pending', 'processing'].join(',')}),result_status.in.(${collectionFailures.join(',')})`));

    if (collectionEvents) {
      collectionEvents.forEach(evt => {
        // 6a. Erro de Coleta
        if (collectionFailures.includes(evt.status) || collectionFailures.includes(evt.result_status)) {
          const signature = `collection_error:${evt.id}`;
          activeSignatures.add(signature);
          alertsTriggered.push({
            signature,
            cell: evt.cell_name || 'Coleta',
            message: `Falha na coleta: Célula ${evt.cell_name || 'N/A'} - Operador ${evt.operator_name || 'N/A'} - Detalhe: ${evt.error_message || 'Erro de sincronização'}`,
            severity: 'warning',
            metadata: {
              type: 'collection_error',
              event_id: evt.id,
              cell_name: evt.cell_name,
              operator_name: evt.operator_name,
              error_message: evt.error_message,
              lot_code: evt.lot_code,
              customer_name: evt.customer_name,
              created_at: evt.created_at
            }
          });
        }

        // 6b. Coleta travada (>15 minutos)
        const timeSpentMs = nowDate - new Date(evt.created_at);
        if ((evt.status === 'pending' || evt.status === 'processing') && timeSpentMs > 15 * 60 * 1000) {
          const signature = `stuck_collection:${evt.id}`;
          activeSignatures.add(signature);
          alertsTriggered.push({
            signature,
            cell: evt.cell_name || 'Coleta',
            message: `Coleta travada em status "${evt.status}" na célula ${evt.cell_name || 'N/A'} desde ${new Date(evt.created_at).toLocaleString('pt-BR')}.`,
            severity: 'warning',
            metadata: {
              type: 'stuck_collection',
              event_id: evt.id,
              cell_name: evt.cell_name,
              operator_name: evt.operator_name,
              status: evt.status,
              lot_code: evt.lot_code,
              customer_name: evt.customer_name,
              created_at: evt.created_at
            }
          });
        }
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 7. DIAGNÓSTICO: Aumento anormal de rejeições ou leituras duplicadas
    // ─────────────────────────────────────────────────────────────
    const oneHourAgo = new Date(nowDate - 60 * 60 * 1000).toISOString();
    const recentReadings = await fetchCompleteAlertInput(() => supabase.from('production_stage_readings')
      .select('id, cell_name, status, created_at', { count: 'exact' })
      .gte('created_at', oneHourAgo).in('status', ['rejected', 'error', 'duplicate', 'duplicated']));

    if (recentReadings) {
      const rejectionsByCell = {};
      const duplicatesByCell = {};

      recentReadings.forEach(r => {
        const cell = r.cell_name || 'Fábrica';
        if (r.status === 'rejected' || r.status === 'error') {
          rejectionsByCell[cell] = (rejectionsByCell[cell] || 0) + 1;
        } else if (r.status === 'duplicate' || r.status === 'duplicated') {
          duplicatesByCell[cell] = (duplicatesByCell[cell] || 0) + 1;
        }
      });

      // Volume anormal de rejeições (limite: 5 na última hora)
      Object.entries(rejectionsByCell).forEach(([cell, count]) => {
        if (count >= 5) {
          const dateHourStr = nowDate.toISOString().substring(0, 13); // Agrupa por hora
          const signature = `high_rejections:${cell}:${dateHourStr}`;
          activeSignatures.add(signature);
          alertsTriggered.push({
            signature,
            cell,
            message: `Aumento anormal de rejeições na célula ${cell}: ${count} ocorrências na última hora.`,
            severity: 'warning',
            metadata: { type: 'high_rejections', cell, count }
          });
        }
      });

      // Volume anormal de duplicados (limite: 10 na última hora)
      Object.entries(duplicatesByCell).forEach(([cell, count]) => {
        if (count >= 10) {
          const dateHourStr = nowDate.toISOString().substring(0, 13);
          const signature = `high_duplicates:${cell}:${dateHourStr}`;
          activeSignatures.add(signature);
          alertsTriggered.push({
            signature,
            cell,
            message: `Volume anormal de leituras duplicadas na célula ${cell}: ${count} bipagens repetidas na última hora.`,
            severity: 'warning',
            metadata: { type: 'high_duplicates', cell, count }
          });
        }
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 8. DIAGNÓSTICO: Ordens de Reposição Pendentes
    // ─────────────────────────────────────────────────────────────
    const replacementOrders = await fetchCompleteAlertInput(() => supabase
      .from('replacement_orders')
      .select(`
        id,
        replacement_code,
        reason,
        priority,
        created_at,
        original_piece_id,
        production_pieces!replacement_orders_original_piece_id_fkey (
          piece_uid,
          piece_name,
          current_stage,
          lot_id,
          production_lots ( lot_code, customer_name )
        )
      `, { count: 'exact' })
      .eq('status', 'requested'));

    if (replacementOrders && replacementOrders.length > 0) {
      replacementOrders.forEach(ro => {
        const piece = ro.production_pieces;
        const lot = piece?.production_lots;
        const pieceName = piece?.piece_name || ro.original_piece_id?.substring(0, 8) || '—';
        const pieceUid = piece?.piece_uid || '—';
        const stage = piece?.current_stage ? getStageDisplayName(piece.current_stage) : 'Qualidade';
        const lotCode = lot?.lot_code || 'Avulso';
        const customerName = lot?.customer_name || 'Desconhecido';
        const createdAt = new Date(ro.created_at).toLocaleString('pt-BR');
        const priority = ro.priority || 'high';
        const signature = `pending_replacement:${ro.id}`;
        activeSignatures.add(signature);

        alertsTriggered.push({
          signature,
          cell: resolveAlertCell(piece?.current_stage || 'Reposição', captured?.cells),
          message: `🔴 Reposição Pendente [${ro.replacement_code}]: Peça "${pieceName}" (${pieceUid}) do lote ${lotCode} (${customerName}) aguarda reposição. Motivo: ${ro.reason || 'não informado'}. Criado em: ${createdAt}.`,
          severity: priority === 'critical' ? 'critical' : 'high',
          metadata: {
            type: 'pending_replacement',
            replacement_order_id: ro.id,
            replacement_code: ro.replacement_code,
            original_piece_id: ro.original_piece_id,
            piece_uid: pieceUid,
            piece_name: pieceName,
            stage,
            lot_code: lotCode,
            customer_name: customerName,
            reason: ro.reason,
            priority,
            created_at: ro.created_at
          }
        });
      });
    }

    // ─────────────────────────────────────────────────────────────
    // 9. SALVAR E RECONCILIAR NO BANCO DE DADOS VIA RPC
    // ─────────────────────────────────────────────────────────────
    if (getWorkspaceContext() !== captured) throw workspaceError();
    const { data: reconcileResult, error: reconcileError } = await supabase
      .rpc('reconcile_mes_alerts', {
        p_alerts: alertsTriggered.map((alert) => ({
          signature: alert.signature,
          cell: alert.cell,
          message: alert.message,
          severity: alert.severity,
          metadata: alert.metadata
        })),
        p_active_signatures: Array.from(activeSignatures)
      });

    if (reconcileError) throw reconcileError;

    if (reconcileResult?.success !== true) throw new Error('O servidor não confirmou a reconciliação dos alertas.');

    return {
      success: true,
      alertsTriggeredCount: alertsTriggered.length,
      reconcileResult
    };

  } catch (error) {
    console.error('Falha ao diagnosticar e disparar alertas operacionais:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Retorna todos os alertas operacionais não resolvidos ativos.
 */
export async function getActiveAlerts() {
  return fetchCompleteAlertInput(() => supabase.from('alert_logs').select('*', { count: 'exact' })
    .or('resolved.eq.false,resolved.is.null'));
}

/**
 * Força a resolução manual de um alerta de forma transacional usando a RPC.
 * 
 * @param {string} alertId - UUID do alerta
 * @param {string} note - Observação ou justificativa
 */
export async function resolveAlertManually(alertId, note = 'Resolvido manualmente.') {
  if (!alertId) throw new Error('Alerta ID é obrigatório.');

  const { data, error } = await supabase
    .rpc('resolve_mes_alert', {
      p_alert_id: alertId,
      p_resolution_note: note
    });

  if (error) throw error;
  return data;
}

/**
 * Força a resolução em lote de múltiplos alertas industriais via RPC.
 * 
 * @param {string[]} alertIds - Array de UUIDs dos alertas
 * @param {string} note - Observação ou justificativa em lote
 */
export async function resolveAlertsInBulk(alertIds = [], note = 'Baixa em lote realizada.') {
  if (!alertIds || alertIds.length === 0) return { success: true, resolvedCount: 0 };

  const results = await Promise.allSettled(
    alertIds.map((id) =>
      supabase.rpc('resolve_mes_alert', {
        p_alert_id: id,
        p_resolution_note: note
      })
    )
  );

  const successful = results.filter(r => r.status === 'fulfilled' && !r.value?.error);
  const failed = results.filter(r => r.status === 'rejected' || r.value?.error);

  if (failed.length > 0 && successful.length === 0) {
    throw new Error('Falha ao resolver alertas em lote.');
  }

  return {
    success: true,
    resolvedCount: successful.length,
    failedCount: failed.length
  };
}
