import { pendingBelongsToSector, sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
/**
 * @deprecated FASE 1 — AC.Prod MES (2025-07)
 *
 * Esta fila usa localStorage e serve APENAS para apontamentos manuais da tela
 * de Entrada (/entrada). Ela NÃO tem suporte a idempotência nem a eventos de
 * rastreabilidade por código de barras/RFID.
 *
 * Para coleta rastreável (coleta setor a setor, bipagem, RFID):
 *   → usar: src/lib/collectionEventQueue.js   (IndexedDB + client_event_id idempotente)
 *   → hook: src/hooks/useCollectionQueue.js
 *
 * Esta fila permanece ativa por compatibilidade com Entry.jsx. Não criar novos
 * usos. Remover somente após Entry.jsx migrar para useCollectionQueue.
 */
import { projectScopedStorageKey } from '@/lib/runtimeEnvironment';

// Fila offline de registros de produção (persistida em localStorage).
// A produção conserva a chave histórica; branches usam uma fila exclusiva.
const KEY = projectScopedStorageKey('prodview_offline_queue');

export function getQueue() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || [];
  } catch {
    return [];
  }
}

/** Só os apontamentos do setor aberto: os de outro setor ficam guardados até ele ser reaberto. */
export function getSectorQueue() {
  const { context } = sectorRuntime.snapshot();
  return context ? getQueue().filter((item) => pendingBelongsToSector(item, context)) : getQueue();
}

function saveQueue(q) {
  localStorage.setItem(KEY, JSON.stringify(q));
  window.dispatchEvent(new Event('offline-queue-changed'));
}

export function enqueue(entry) {
  const scope = sectorRuntime.assert();
  if (scope) entry = { ...entry, sector_id: scope.id };
  const q = getQueue();
  q.push({ ...entry, _tempId: `tmp_${Date.now()}_${Math.random().toString(36).slice(2)}` });
  saveQueue(q);
}

export function clearItem(tempId) {
  saveQueue(getQueue().filter((e) => e._tempId !== tempId));
}

// Tenta sincronizar todos os itens pendentes. createFn recebe o registro e persiste.
export async function flushQueue(createFn) {
  const q = getSectorQueue();
  if (!q.length) return { synced: 0, remaining: 0 };
  let synced = 0;
  for (const item of q) {
    const { _tempId, sector_id: _sector, ...data } = item;
    const { context } = sectorRuntime.snapshot();
    if (context && !pendingBelongsToSector(item, context)) break;
    try {
      await createFn(data);
      clearItem(_tempId);
      synced += 1;
    } catch {
      break; // para na primeira falha (provável perda de conexão)
    }
  }
  return { synced, remaining: getSectorQueue().length };
}
