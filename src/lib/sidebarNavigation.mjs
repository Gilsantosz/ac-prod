import {
  activeAppRoutes,
  canUserViewRoute,
  getRouteAccess,
  routeGroups,
  SIDEBAR_ROUTE_FALLBACKS,
  SIDEBAR_ROUTE_ORDER,
} from '../config/appRoutes.js';

const visibleRoutes = new Map(activeAppRoutes
  .filter(route => route.showInSidebar)
  .map(route => [route.path, route]));
const fallbackRoutes = new Map(Object.entries(SIDEBAR_ROUTE_FALLBACKS)
  .map(([slot, path]) => [slot, activeAppRoutes.find(route => route.path === path)])
  .filter(([, route]) => route));
const groupKeys = Object.keys(SIDEBAR_ROUTE_ORDER);
const storagePrefix = 'leoflow:sidebar-groups:v1:';

const searchText = value => String(value ?? '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('pt-BR').replace(/[^a-z0-9]+/g, ' ').trim();

/** Filter authorized destinations before exposing labels or search results. */
export function buildSidebarGroups(user, search = '') {
  const terms = searchText(search).split(' ').filter(Boolean);
  return Object.entries(SIDEBAR_ROUTE_ORDER).map(([key, paths]) => {
    const label = routeGroups[key];
    const allowed = paths.map(path => {
      const route = visibleRoutes.get(path);
      if (route && canUserViewRoute(user, route.path)) return route;
      const fallback = fallbackRoutes.get(path);
      return fallback && canUserViewRoute(user, fallback.path) ? { ...fallback, sidebarSlot: path } : null;
    }).filter(Boolean);
    const items = allowed.filter(route => {
      const haystack = searchText([
        route.sidebarLabel || route.label, route.label, route.description,
        label, route.path, ...(route.aliases || []),
      ].join(' '));
      return terms.every(term => haystack.includes(term));
    }).map(route => ({ ...route, sidebarLabel: route.sidebarLabel || route.label }));
    return { key, label, items };
  }).filter(group => group.items.length > 0);
}

/** Resolve aliases first so Marcenaria never highlights its Kanban namespace. */
export function activeSidebarPath(pathname = '/') {
  const path = String(pathname || '/').split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  const access = getRouteAccess(path);
  const canonical = access.path;
  if (visibleRoutes.has(canonical)) return canonical;
  // Follow nested sections (OEE → Controle Estatístico → Qualidade).
  for (let parent = access.sidebarParent, depth = 0; parent && depth < 5; depth += 1) {
    if (visibleRoutes.has(parent)) return parent;
    parent = getRouteAccess(parent).sidebarParent;
  }
  if (access.settingsTab || canonical === '/automacoes') return '/configuracoes';
  if (canonical === '/rotas-produtivas' || canonical.startsWith('/pcp/')) return '/pcp';
  if (canonical.startsWith('/rastreabilidade/')) return '/rastreabilidade';
  if (canonical.startsWith('/reposicao/')) return '/reposicao';
  return null;
}

export function sidebarPreferenceKey(userId) {
  return typeof userId === 'string' && userId.trim()
    ? `${storagePrefix}${userId.trim()}` : null;
}

/** Persist only known group IDs and explicit booleans, never navigation data. */
export function parseSidebarPreferences(value) {
  let preferences = value;
  if (typeof preferences === 'string') {
    try { preferences = JSON.parse(preferences); }
    catch { return {}; }
  }
  if (!preferences || typeof preferences !== 'object' || Array.isArray(preferences)) return {};
  return Object.fromEntries(groupKeys
    .filter(key => Object.hasOwn(preferences, key) && typeof preferences[key] === 'boolean')
    .map(key => [key, preferences[key]]));
}

function browserStorage() {
  try { return typeof window === 'undefined' ? null : window.localStorage; }
  catch { return null; }
}

export function readSidebarPreferences(userId, storage = browserStorage()) {
  const key = sidebarPreferenceKey(userId);
  if (!key || !storage) return {};
  try { return parseSidebarPreferences(storage.getItem(key)); }
  catch { return {}; }
}

export function writeSidebarPreferences(userId, preferences, storage = browserStorage()) {
  const key = sidebarPreferenceKey(userId);
  if (!key || !storage) return false;
  try {
    storage.setItem(key, JSON.stringify(parseSidebarPreferences(preferences)));
    return true;
  } catch { return false; }
}
