import { isConsultationTarget } from '@/lib/orderConsultationModel.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Botões do agente que o app executa. Só formatos conhecidos; as permissões são revalidadas ao executar. */
export const isPieceAction = (action) => action?.action === 'open_piece_detail' && UUID.test(action.pieceId || '');
export const isLabelsAction = (action) => action?.action === 'open_labels' && ['general_lot', 'lot', 'load', 'piece'].includes(action.kind) && isConsultationTarget(action.kind, action.id);

/** Link para o gerador de férias montado pelo agente: só a página de férias com filtros conhecidos. */
export function isVacationPlanHref(path) {
  if (typeof path !== 'string' || !path.startsWith('/ferias?')) return false;
  try {
    const url = new URL(path, 'https://leoflow.net');
    if (url.origin !== 'https://leoflow.net' || url.pathname !== '/ferias' || url.hash) return false;
    const allowed = new Set(['tab', 'from', 'to', 'cell', 'shift', 'gerar']);
    return [...url.searchParams.keys()].every((key) => allowed.has(key)) && url.searchParams.get('tab') === 'generator'
      && /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('from') || '') && /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('to') || '');
  } catch { return false; }
}
