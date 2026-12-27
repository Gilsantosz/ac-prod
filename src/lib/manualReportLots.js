import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

/** Lotes abertos na data ou com leitura nela (lote geral, andamento atual e, quando há, as
 * células e os turnos com leitura), lidos do
 * banco para o setor selecionado. Nunca derruba o relatório manual: sem a função no banco,
 * sem permissão ou sem rede, devolve a lista vazia com `unavailable` para a tela avisar. */
export async function fetchManualReportLots({ date, signal, client } = {}) {
  const captured = getWorkspaceContext();
  if (!captured?.id) throw workspaceError();
  try {
    // O cliente só é carregado na consulta: a tela não passa a depender dele para abrir.
    const api = client || (await import('@/lib/supabaseClient')).supabase;
    let query = api.rpc('get_manual_report_lots_v1', { p_date: date });
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) return { lots: [], unavailable: true };
    const current = getWorkspaceContext();
    if (captured.id !== current?.id || captured.generation !== current?.generation || data?.sector_id !== captured.id || data?.date !== date) return { lots: [], unavailable: true };
    return { lots: Array.isArray(data.lots) ? data.lots : [], unavailable: false };
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    return { lots: [], unavailable: true };
  }
}

export const LOT_STATUS_LABELS = { scheduled: 'Programado', in_progress: 'Em produção', completed: 'Concluído', closed: 'Encerrado' };
