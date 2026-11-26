import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

export async function getPcpOrderLoadCode(batchId, orderNumber, sectorId, signal) {
  const scope = getWorkspaceContext();
  if (!sectorId || scope?.id !== sectorId) throw workspaceError();
  const { data, error } = await supabase.from('pcp_order_load_assignments')
    .select('load_code').eq('batch_id', batchId).eq('order_number', orderNumber).maybeSingle().abortSignal(signal);
  const current = getWorkspaceContext();
  if (signal?.aborted || current?.id !== sectorId || current?.generation !== scope.generation || current?.accountId !== scope.accountId) throw workspaceError();
  if (error) throw error;
  return data?.load_code ?? null;
}

export async function getPcpLoadOrderNumbers(batchId) {
  const orders = [];
  for (let start = 0; ; start += 500) {
    const { data, error } = await supabase.rpc('get_pcp_load_order_numbers_v1', { p_batch_id: batchId })
      .order('order_number').range(start, start + 499);
    if (error) throw error;
    orders.push(...(data || []).map(row => row.order_number));
    if (!data || data.length < 500) return orders;
  }
}

export async function applyPcpLoadWorkbook(batchId, lot, matched) {
  const { data, error } = await supabase.rpc('apply_pcp_load_workbook_v1', {
    p_batch_id: batchId, p_lot: lot, p_rows: matched.map(({ order, load }) => ({ order, load })),
  });
  if (error) throw error;
  if (!Number.isInteger(data)) throw new Error('O servidor não confirmou o vínculo das cargas.');
  return data;
}

export async function attachPcpOrderLoadCodes(pieces, signal) {
  const batchIds = [...new Set(pieces.map(piece => piece.pcp_import_batch_id).filter(Boolean))];
  if (!batchIds.length) return pieces;
  const codes = new Map();
  for (let batchOffset = 0; batchOffset < batchIds.length; batchOffset += 50) {
    const ids = batchIds.slice(batchOffset, batchOffset + 50);
    for (let start = 0; ; start += 500) {
      const query = supabase.from('pcp_order_load_assignments')
        .select('batch_id,order_number,load_code').in('batch_id', ids)
        .order('batch_id').order('order_number').range(start, start + 499);
      const { data, error } = await (signal ? query.abortSignal(signal) : query);
      if (error) throw new Error('Não foi possível conferir a carga dos pedidos. Tente gerar o documento novamente.');
      for (const row of data || []) codes.set(JSON.stringify([row.batch_id, row.order_number]), row.load_code);
      if (!data || data.length < 500) break;
    }
  }
  return pieces.map(piece => {
    const load = codes.get(JSON.stringify([piece.pcp_import_batch_id, piece.order_number]));
    return load ? { ...piece, pcp_order_load_code: load } : piece;
  });
}

/** Quantos pedidos de cada importação já têm carga vinculada (só as importações pedidas). */
export async function getPcpLoadSummary(batchIds, signal) {
  const ids = [...new Set((batchIds || []).filter(Boolean))];
  const counts = new Map(ids.map(id => [id, 0]));
  for (let offset = 0; offset < ids.length; offset += 50) {
    const slice = ids.slice(offset, offset + 50);
    for (let start = 0; ; start += 1000) {
      const query = supabase.from('pcp_order_load_assignments').select('batch_id').in('batch_id', slice)
        .order('batch_id').order('order_number').range(start, start + 999);
      const { data, error } = await (signal ? query.abortSignal(signal) : query);
      if (error) throw error;
      for (const row of data || []) counts.set(row.batch_id, (counts.get(row.batch_id) || 0) + 1);
      if (!data || data.length < 1000) break;
    }
  }
  return counts;
}

/** Situação de produção do lote no histórico, para destacar a coluna Lote. */
export function pcpLotProductionState(batch) {
  if (!batch?.general_lot_code) return null;
  if (batch.production_closed_at) return { key: 'closed', label: 'Encerrado' };
  if (batch.production_archived === true) return { key: 'done', label: 'Finalizado' };
  if (['error', 'failed_validation', 'duplicated', 'cancelled', 'canceled', 'pending'].includes(batch.status)) return null;
  const progress = Number(batch.progress_percent);
  const completed = Number(batch.completed_parts);
  if ((Number.isFinite(progress) && progress > 0) || (Number.isFinite(completed) && completed > 0))
    return { key: 'running', label: 'Em andamento', progress: Number.isFinite(progress) ? Math.min(100, Math.max(0, Math.round(progress))) : null };
  return { key: 'waiting', label: 'Aguardando produção' };
}
