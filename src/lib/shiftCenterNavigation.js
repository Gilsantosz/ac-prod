// Atalhos da Central do Turno e a "trilha" que mantém esses atalhos visíveis
// nas páginas abertas a partir da central, para conferir e voltar sem procurar no menu.
export const SHIFT_CENTER_PATH = '/central-turno';
export const SHIFT_CENTER_SHORTCUTS = Object.freeze([
  { path: '/', kind: 'dashboards', label: 'Painéis' },
  { path: '/resumo-diario', kind: 'daily', label: 'Resumo diário' },
  { path: '/oee', kind: 'oee', label: 'OEE' },
  { path: '/acompanhamento-lotes', kind: 'lots', label: 'Lotes' },
  { path: '/integridade-lote', kind: 'integrity', label: 'Integridade do lote' },
  { path: '/reposicao', kind: 'replacements', label: 'Reposições' },
  { path: '/alertas-mes/dashboard', kind: 'alerts', label: 'Alertas' },
  { path: '/qualidade', kind: 'quality', label: 'Qualidade' },
  { path: '/capacidade-pessoas', kind: 'coverage', label: 'Cobertura de pessoas' },
  { path: '/gamificacao', kind: 'ranking', label: 'Ranking' },
]);
const KEY = 'lf-shift-center-trail:v1';
const MAX_AGE_MS = 12 * 60 * 60 * 1000;

const storage = () => { try { return globalThis.sessionStorage || null; } catch { return null; } };

/** Marca que o usuário saiu da central para conferir algo (vale para esta aba). */
export function markShiftCenterTrail(userId, now = Date.now()) {
  try { storage()?.setItem(KEY, JSON.stringify({ userId: String(userId || ''), at: now })); } catch { /* armazenamento bloqueado */ }
}
export function readShiftCenterTrail(userId, now = Date.now()) {
  try {
    const value = JSON.parse(storage()?.getItem(KEY) || 'null');
    if (!value || value.userId !== String(userId || '') || !(now - Number(value.at) < MAX_AGE_MS)) return false;
    return true;
  } catch { return false; }
}
export function clearShiftCenterTrail() {
  try { storage()?.removeItem(KEY); } catch { /* armazenamento bloqueado */ }
}

/** O atalho ativo é o de maior prefixo que corresponde à rota atual. */
export function activeShortcut(pathname, shortcuts = SHIFT_CENTER_SHORTCUTS) {
  const path = String(pathname || '/').replace(/\/+$/, '') || '/';
  return shortcuts.filter(item => item.path === '/' ? path === '/' : path === item.path || path.startsWith(`${item.path}/`))
    .sort((a, b) => b.path.length - a.path.length)[0]?.path || null;
}
