import { isConsultationTarget } from '@/lib/orderConsultationModel.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Botões do agente que o app executa. Só formatos conhecidos; as permissões são revalidadas ao executar. */
export const isPieceAction = (action) => action?.action === 'open_piece_detail' && UUID.test(action.pieceId || '');
export const isLabelsAction = (action) => action?.action === 'open_labels' && ['general_lot', 'lot', 'load', 'piece'].includes(action.kind) && isConsultationTarget(action.kind, action.id);
