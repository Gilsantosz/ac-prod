import { supabase } from '@/lib/supabaseClient';

export async function loadPcpImageHistory(batchIds, signal) {
  const ids = [...new Set(batchIds)];
  if (!ids.length) return [];
  if (ids.length > 100) throw new Error('Selecione até 100 importações.');
  let request = supabase.rpc('get_pcp_history_image_status', { p_batch_ids: ids });
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error('Não foi possível confirmar as imagens das importações.');
  return data;
}
