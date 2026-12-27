import { getWorkspaceContext } from './sectorWorkspaceRuntime.mjs';

export const PEOPLE_REFRESH_STORAGE_KEY = 'leoflow:people-registry-refresh:v1';
export const PEOPLE_QUERY_ROOTS = [
  'people-workspace', 'people-resources', 'people-dashboard-sources', 'people-goal-context', 'people-lsm-source',
  'people-team-directory', 'operator-employee-candidates', 'operators-admin-detail-list',
  'operators-admin-list', 'operators', 'manual-daily-report', 'users', 'me',
  'sector-options', 'gamification-production-teams',
];
const roots = new Set(PEOPLE_QUERY_ROOTS);

// Inactive pages become stale too: returning to a cached page must re-read the
// authorized roster. Existing form state and offline production queues are kept.
export async function invalidatePeopleQueries(client, { cancel = false, recoveryOnly = false } = {}) {
  if (cancel) await client.cancelQueries({ predicate: query => roots.has(query.queryKey[0]) });
  const families = recoveryOnly ? ['people-workspace', 'people-resources', 'people-lsm-source'] : PEOPLE_QUERY_ROOTS;
  await Promise.all(families.map(key => client.invalidateQueries(
    { queryKey: [key] }, { cancelRefetch: false },
  )));
}

export function requestProfileRefresh() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('profile-permissions-changed'));
}

/** Publish only an invalidation hint after the server confirmed the write. No
 * employee records, permissions or production quantities travel between tabs. */
export async function refreshPeopleAfterSave(client, { profileId = null } = {}) {
  const scope = getWorkspaceContext();
  const signal = { sectorId: scope?.id || null, profileId, nonce: crypto.randomUUID() };
  if (profileId && profileId === scope?.accountId) requestProfileRefresh();
  if (typeof window !== 'undefined') {
    try { window.localStorage.setItem(PEOPLE_REFRESH_STORAGE_KEY, JSON.stringify(signal)); } catch { /* Same-tab refresh still works without storage. */ }
  }
  await invalidatePeopleQueries(client, { cancel: true });
}
