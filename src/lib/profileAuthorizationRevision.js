// Derived only from the profile validated on the server. No database counter is required.
export function profileAuthorizationRevision(profile, permissions) {
  return JSON.stringify([
    profile.role, profile.active !== false, profile.cell || '',
    [...(profile.managed_cells || [])].sort(),
    Object.entries(permissions || {}).sort(([a], [b]) => a.localeCompare(b)),
    profile.permission_version ?? null,
    profile.access_scope?.people_teams || null,
  ]);
}
