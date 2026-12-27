import { canUserViewRoute, getRouteAccess } from '@/config/appRoutes';
import { projectScopedStorageKey } from '@/lib/runtimeEnvironment';

export const SESSION_NAVIGATION_KEY = projectScopedStorageKey('leoflow:session-navigation:v1');
const INTERNAL_ORIGIN = 'https://navigation.invalid';

// Store only an internal URL, never authentication/recovery credentials.
export function resumablePath(path, user) {
  if (!user?.id || typeof path !== 'string' || !/^\/(?!\/)/.test(path)
      || /[\\\u0000-\u001f\u007f]/.test(path)) return null;
  try {
    const url = new URL(path, INTERNAL_ORIGIN);
    // The internal drawing viewer belongs to mobile consultation and has no
    // separate menu entry. Its saved destination needs the parent's permission.
    const permissionPath = url.pathname.replace(/\/+$/, '') === '/consulta-mobile/guia'
      ? '/consulta-mobile' : url.pathname;
    if (url.origin !== INTERNAL_ORIGIN || !getRouteAccess(permissionPath).viewPermission
        || !canUserViewRoute(user, permissionPath)) return null;
    const sensitive = /^(access_token|refresh_token|token|token_hash|code|acesso)$/i;
    if ([...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()]
      .some(key => sensitive.test(key))) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return null; }
}

function readSnapshot() {
  // A successful empty local read is authoritative (including another tab's
  // logout). Fall back to tab storage only when persistent storage is blocked.
  try { return localStorage.getItem(SESSION_NAVIGATION_KEY); }
  catch {
    try { return sessionStorage.getItem(SESSION_NAVIGATION_KEY); } catch { return null; }
  }
}

export function readSessionNavigation(user) {
  try {
    const saved = JSON.parse(readSnapshot());
    return saved?.userId === user?.id ? resumablePath(saved.path, user) : null;
  } catch { return null; }
}

export function saveSessionNavigation(user, path) {
  const safePath = resumablePath(path, user);
  if (!safePath) return;
  const snapshot = JSON.stringify({ userId: user.id, path: safePath });
  try { localStorage.setItem(SESSION_NAVIGATION_KEY, snapshot); } catch { /* Optional browser storage. */ }
  try { sessionStorage.setItem(SESSION_NAVIGATION_KEY, snapshot); } catch { /* Optional browser storage. */ }
}

export function clearSessionNavigation() {
  try { localStorage.removeItem(SESSION_NAVIGATION_KEY); } catch { /* Optional browser storage. */ }
  try { sessionStorage.removeItem(SESSION_NAVIGATION_KEY); } catch { /* Optional browser storage. */ }
}
