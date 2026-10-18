import { projectScopedStorageKey } from './runtimeEnvironment';

/** Browser-owned locks survive route changes and release on tab termination.
 * Fail closed where an atomic cross-tab lock is unavailable. */
export async function withPcpImportLock(key, operation) {
  if (!globalThis.navigator?.locks?.request) throw new Error('Este navegador não confirmou a proteção contra importações em duas abas. Abra o LeoFlow no Chrome ou Edge atualizado para importar com segurança.');
  return navigator.locks.request(projectScopedStorageKey(`leoflow-pcp-import:${key}`), { mode: 'exclusive', ifAvailable: true }, async lock => {
    if (!lock) throw new Error('Esta conta já tem uma importação em outra aba para este setor. Acompanhe a aba em andamento; nenhuma segunda importação foi iniciada.');
    return operation();
  });
}
