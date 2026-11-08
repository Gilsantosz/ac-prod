import { supabaseProjectRef } from '@/lib/supabaseClient';

// Último setor aberto por conta neste aparelho. Fica no localStorage para
// sobreviver ao celular descartar a aba com a tela apagada; o sessionStorage
// antigo ainda é lido para não perder a escolha de quem já estava logado.
// Chaves calculadas na hora: módulos de teste podem simular o cliente sem o projeto.
const projectRef = () => { try { return supabaseProjectRef || 'unconfigured'; } catch { return 'unconfigured'; } };
const key = (userId) => `acprod:active-sector:${projectRef()}:${userId}`;
const freshLoginKey = () => `acprod:sector-fresh-login:${projectRef()}`;

export function readSavedSector(userId) {
  if (!userId) return null;
  try { const stored = localStorage.getItem(key(userId)); if (stored) return stored; } catch { /* noop */ }
  try { return sessionStorage.getItem(key(userId)); } catch { return null; }
}

export function writeSavedSector(userId, sectorId) {
  if (!userId || !sectorId) return;
  try { localStorage.setItem(key(userId), sectorId); } catch { /* noop */ }
  try { sessionStorage.setItem(key(userId), sectorId); } catch { /* memória da aba continua valendo */ }
}

/** Ao sair, o próximo login abre o setor padrão do perfil (se houver). */
export function markSectorFreshLogin() {
  try { localStorage.setItem(freshLoginKey(), '1'); } catch { /* noop */ }
}

export function consumeSectorFreshLogin() {
  try {
    const fresh = localStorage.getItem(freshLoginKey()) === '1';
    localStorage.removeItem(freshLoginKey());
    return fresh;
  } catch { return false; }
}

/**
 * Ordem: setor padrão logo após um novo login; ao voltar ao app (aba
 * recarregada, tela apagada), o último setor aberto; senão o padrão; senão o
 * único setor disponível.
 */
export function pickInitialSector({ available, saved, defaultSectorId, freshLogin }) {
  const allowed = (id) => Boolean(id) && available.some((sector) => sector.id === id);
  const order = freshLogin ? [defaultSectorId, saved] : [saved, defaultSectorId];
  const preferred = order.find(allowed);
  if (preferred) return preferred;
  return available.length === 1 ? available[0].id : null;
}
