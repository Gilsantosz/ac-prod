import { supabase } from '@/lib/supabaseClient';

export async function listLotFlowModes({ search = '', filter = 'all', limit = 60 } = {}, signal) {
  let request = supabase.rpc('get_lot_flow_modes_v1', { p_search: search || null, p_filter: filter, p_limit: limit });
  if (signal && request.abortSignal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  return data;
}
export async function setLotFlowMode(batchId, mode, reason) {
  const { data, error } = await supabase.rpc('set_lot_flow_mode_v1', { p_batch_id: batchId, p_mode: mode, p_reason: reason || null });
  if (error) throw error;
  return data;
}
