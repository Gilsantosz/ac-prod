import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

/** Uma troca de setor durante a leitura nunca entrega dados do setor anterior. */
async function call(name, params, signal) {
  const scope = getWorkspaceContext();
  let request = supabase.rpc(name, params);
  if (signal && request.abortSignal) request = request.abortSignal(signal);
  const { data, error } = await request;
  const current = getWorkspaceContext();
  if (signal?.aborted || current?.id !== scope?.id || current?.generation !== scope?.generation || current?.accountId !== scope?.accountId) throw workspaceError();
  if (error) throw error;
  return data;
}

export const listLoadLots = (search, signal) => call('get_packaging_load_lots_v1', { p_search: search || null, p_limit: 40 }, signal);
export const getBatchLoads = (batchId, signal) => call('get_packaging_loads_v1', { p_batch_id: batchId }, signal);
export const getLoadReport = ({ batchId, loadCode = null, shipmentId = null }, signal) => call('get_packaging_load_report_v1',
  { p_batch_id: batchId, p_load_code: loadCode, p_shipment_id: shipmentId }, signal);
/** Tudo o que já foi embalado, tenha saído ou não: de uma carga ou, com wholeLot, do lote inteiro. */
export const getPackedReport = ({ batchId, loadCode = null, wholeLot = false }, signal) => call('get_packaging_packed_report_v1',
  { p_batch_id: batchId, p_load_code: loadCode, p_whole_lot: wholeLot }, signal);
export const completeLoad = ({ batchId, loadCode = null, payload }) => call('complete_packaging_load_v1',
  { p_batch_id: batchId, p_load_code: loadCode, p_payload: payload });
export const reopenLoad = (shipmentId, reason) => call('reopen_packaging_load_v1', { p_shipment_id: shipmentId, p_reason: reason });

const LOAD_STATES = {
  done: 'Carregamento concluído', partial: 'Carregada em parte', ready: 'Pronta para carregar', packing: 'Em embalagem', waiting: 'Aguardando embalagem',
};
/** Situação de uma carga pelas peças: carregadas, embaladas aguardando e o que ainda falta. */
export function loadState(load) {
  const key = load.loaded >= load.pieces ? 'done' : load.loaded > 0 ? 'partial'
    : load.packed >= load.pieces ? 'ready' : load.packed > 0 ? 'packing' : 'waiting';
  return { key, label: LOAD_STATES[key], missing: Math.max(0, load.pieces - load.loaded - load.ready) };
}
export const loadTitle = (loadCode, single = false) => loadCode ? `Carga ${loadCode}` : single ? 'Lote inteiro' : 'Pedidos sem carga vinculada';
