import { loadOrderConsultationSelection } from '@/lib/orderConsultationService';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

export const MAX_SAVED_LABEL_SELECTION = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cancelled = () => new DOMException('Operação cancelada.', 'AbortError');

/** A deadline also settles callers when an underlying transport ignores abort. Never retries. */
export async function withLabelDeadline(operation, { signal, timeoutMs, timeoutMessage }) {
  if (signal?.aborted) throw cancelled();
  const controller = new AbortController();
  let timer, onAbort;
  const stopped = new Promise((_, reject) => {
    onAbort = () => { controller.abort(); reject(cancelled()); };
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      controller.abort();
      reject(Object.assign(new Error(timeoutMessage), { code: 'LABEL_OPERATION_TIMEOUT' }));
    }, timeoutMs);
  });
  try {
    if (signal?.aborted) throw cancelled();
    return await Promise.race([Promise.resolve().then(() => operation(controller.signal)), stopped]);
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', onAbort);
  }
}

/** Assemble only fresh authoritative originals from one scoped bulk read, preserving selection order. */
export async function loadSavedPieceLabelSelection(pieceIds, sector, signal) {
  const initial = getWorkspaceContext();
  const guard = () => {
    if (signal?.aborted) throw cancelled();
    const current = getWorkspaceContext();
    if (!initial?.accountId || initial.id !== sector?.id || initial.generation !== sector.generation
      || current?.id !== initial.id || current?.accountId !== initial.accountId || current?.generation !== initial.generation) throw workspaceError();
  };
  guard();
  if (!Array.isArray(pieceIds) || !pieceIds.length || pieceIds.length > MAX_SAVED_LABEL_SELECTION
    || pieceIds.some(id => !UUID.test(id)) || new Set(pieceIds).size !== pieceIds.length) throw new Error('Selecione de 1 a 200 peças diferentes para gerar as etiquetas.');
  const snapshot = await loadOrderConsultationSelection(pieceIds, sector.id, signal);
  guard();
  const requested = new Set(pieceIds), byId = new Map();
  if (!snapshot?.found || snapshot.sector_id !== sector.id || snapshot.rows?.length !== pieceIds.length) throw new Error('Uma peça selecionada não está mais disponível como original neste setor. Atualize a lista e confira a seleção.');
  for (const piece of snapshot.rows) {
    if (!requested.has(piece.id) || byId.has(piece.id) || piece.is_replacement !== false || !piece.classification || !piece.progress) throw new Error('Uma peça selecionada não está mais disponível como original neste setor. Atualize a lista e confira a seleção.');
    byId.set(piece.id, piece);
  }
  guard();
  // This is a PDF selection of independently authorized piece snapshots, not a new business lot/order.
  return { found: true, sector_id: sector.id, as_of: new Date().toISOString(),
    target: { kind: 'piece', id: pieceIds[0], code: `selecao-${pieceIds.length}`, description: 'Seleção de etiquetas salvas da minha conta' },
    rows: pieceIds.map(id => byId.get(id)) };
}
