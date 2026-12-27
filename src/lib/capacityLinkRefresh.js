import { SHIFT_CLOCK_QUERY_KEY } from '@/hooks/useShiftClockSync';

// Telas que leem o que a Capacidade grava (horas dos turnos, metas por hora das máquinas, etapas) e vice-versa.
const LINKED_QUERY_KEYS = [
  'cells', 'cells-admin-list', 'cells-goals-summary', 'cellKpis',
  'machines-admin-list', 'production-machines', 'production-machines-admin', 'production-machine-goals', 'machine-capacity',
  'dailyGoals', 'daily-summary-history-goals', 'manual-daily-report', 'shift-center', 'oeeStats', 'report', SHIFT_CLOCK_QUERY_KEY,
];

/** Depois de salvar a configuração da Capacidade: as outras telas releem o cadastro. */
export function refreshCapacityConsumers(queryClient) {
  return Promise.all(LINKED_QUERY_KEYS.map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
}
