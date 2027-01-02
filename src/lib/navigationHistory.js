import { projectScopedStorageKey } from '@/lib/runtimeEnvironment';
import { canNavigateBack } from '@/lib/swipeBackGesture';

const LATEST_KEY = projectScopedStorageKey('leoflow:history-latest');
let memoryLatest = null;
let freshDocumentChecked = false;

function readLatest() {
  try {
    const stored = Number(sessionStorage.getItem(LATEST_KEY));
    return Number.isInteger(stored) && stored >= 0 ? stored : 0;
  } catch { return memoryLatest ?? 0; }
}

function writeLatest(value) {
  memoryLatest = value;
  try { sessionStorage.setItem(LATEST_KEY, String(value)); } catch { /* vale a memória */ }
}

// Endereço digitado ou link aberto na mesma aba: o que havia "à frente" não existe mais.
function openedByAddress() {
  if (freshDocumentChecked) return false;
  freshDocumentChecked = true;
  return window.performance?.getEntriesByType?.('navigation')?.[0]?.type === 'navigate';
}

/**
 * O React Router guarda a posição da tela em `history.state.idx`, mas o navegador não
 * diz se há tela à frente: abrir uma tela nova (PUSH) define a última conhecida, e
 * voltar (POP) a mantém.
 */
export function historyAvailability(navigationType, historyState = window.history.state) {
  const index = Number(historyState?.idx) || 0;
  const latest = navigationType === 'PUSH' || openedByAddress() ? index : Math.max(index, readLatest());
  writeLatest(latest);
  return {
    back: canNavigateBack(historyState),
    forward: index < latest && window.navigation?.canGoForward !== false,
  };
}
