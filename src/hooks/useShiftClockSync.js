import { useEffect, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { setShiftTemplates, shiftWindows, subscribeShiftWindows } from '@/lib/shiftClock';

export const SHIFT_CLOCK_QUERY_KEY = 'shift-clock';

/** Turnos cadastrados em Capacidade > Configurar. Banco sem a função ou setor sem cadastro: jornada oficial. */
export async function fetchShiftClock({ signal, client = supabase } = {}) {
  const query = client.rpc('get_capacity_shift_clock_v1');
  const { data, error } = await (signal && query.abortSignal ? query.abortSignal(signal) : query);
  if (error) {
    if (['PGRST202', '42883'].includes(error.code)) return [];
    throw error;
  }
  return Array.isArray(data) ? data : [];
}

/** Liga o relógio de turnos do sistema ao horário do setor aberto. Uma vez por área de trabalho. */
export function useShiftClockSync() {
  const scope = getWorkspaceContext();
  const { data } = useQuery({
    queryKey: [SHIFT_CLOCK_QUERY_KEY, scope?.id ?? null, scope?.generation ?? 0],
    queryFn: ({ signal }) => fetchShiftClock({ signal }),
    enabled: Boolean(scope?.id),
    staleTime: 5 * 60_000,
    refetchInterval: 15 * 60_000,
    retry: 1,
  });
  useEffect(() => { setShiftTemplates(data); }, [data]);
  // Trocar de setor ou sair devolve o padrão até o horário do próximo chegar.
  useEffect(() => () => setShiftTemplates(null), []);
}

/** Janelas atuais dos turnos; a tela se atualiza quando a Capacidade muda. */
export const useShiftWindows = () => useSyncExternalStore(subscribeShiftWindows, shiftWindows, shiftWindows);
