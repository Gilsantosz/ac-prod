export const SETTINGS_TABS = ['session', 'stage-lock', 'alerts', 'people', 'system-logs', 'backups', 'integrity-logs'];
const BACKUP_TABS = ['files', 'policies', 'drive'];

export function settingsPageLocation(tab, search = '') {
  const params = new URLSearchParams(search);
  if (tab === 'backups' && BACKUP_TABS.includes(params.get('tab'))) params.set('backupTab', params.get('tab'));
  params.set('tab', tab);
  return `/configuracoes?${params}`;
}

// A workspace switch retains navigation, never record IDs or old sector filters.
export function settingsWorkspaceSearch(search) {
  const current = new URLSearchParams(search), next = new URLSearchParams();
  if (SETTINGS_TABS.includes(current.get('tab'))) next.set('tab', current.get('tab'));
  if (next.get('tab') === 'backups' && BACKUP_TABS.includes(current.get('backupTab'))) next.set('backupTab', current.get('backupTab'));
  return next.size ? `?${next}` : '';
}
