// Server-side scope for admin-users reset_password. Every input comes from the
// database (caller and target profiles, sector memberships); nothing the browser
// sends widens it.

export const ROLE_RANK = Object.freeze({
  viewer: 10,
  operator: 10,
  supervisor: 20,
  quality: 25,
  quality_manager: 25,
  manager: 30,
  admin: 40,
});

export function normalizeRole(value) {
  const role = String(value || 'operator').trim().toLowerCase();
  if (role === 'quality') return 'quality_manager';
  if (role === 'leader') return 'supervisor';
  if (role === 'user') return 'operator';
  return role;
}

/** Role rank raised by delegated management flags, for caller and target alike. */
export function authorityRank(profile) {
  const roleRank = ROLE_RANK[normalizeRole(profile?.role)] || 0;
  if (profile?.permissions?.manage_users === true) return Math.max(roleRank, 20);
  if (profile?.permissions?.manage_operators === true) return Math.max(roleRank, 15);
  return roleRank;
}

const normalizeCell = (value) => String(value || '').toLowerCase().trim().replace(/\s+/g, ' ');

export function profileCells(profile) {
  const source = Array.isArray(profile?.managed_cells) && profile.managed_cells.length > 0
    ? profile.managed_cells
    : profile?.cell ? [profile.cell] : [];
  return Array.from(new Set(source.map(normalizeCell).filter(Boolean)));
}

/**
 * Decides whether `caller` may reset the password of `target`.
 * callerSectors / targetSectors: sector ids from sector_profiles.
 * requestedSector: the validated sector of the request, when present.
 * Returns { allowed: true } or { allowed: false, reason }.
 */
export function canResetPassword({ caller, target, callerSectors, targetSectors, requestedSector = null }) {
  if (!caller || caller.active === false) return { allowed: false, reason: 'CALLER_INACTIVE' };
  if (normalizeRole(caller.role) === 'admin') return { allowed: true };
  if (!target) return { allowed: false, reason: 'TARGET_WITHOUT_PROFILE' };
  if (target.id === caller.id) return { allowed: false, reason: 'SELF_RESET' };

  if (authorityRank(target) >= authorityRank(caller)) return { allowed: false, reason: 'TARGET_AUTHORITY' };

  const mine = new Set((callerSectors || []).map(String));
  const theirs = new Set((targetSectors || []).map(String));
  if (requestedSector) {
    if (!mine.has(requestedSector) || !theirs.has(requestedSector)) return { allowed: false, reason: 'OUTSIDE_SECTOR' };
  } else if (![...theirs].some((sector) => mine.has(sector))) {
    return { allowed: false, reason: 'OUTSIDE_SECTOR' };
  }

  const callerCells = profileCells(caller);
  if (callerCells.length > 0) {
    const targetCells = profileCells(target);
    if (targetCells.length === 0 || targetCells.some((cell) => !callerCells.includes(cell))) {
      return { allowed: false, reason: 'OUTSIDE_CELL_SCOPE' };
    }
  }
  return { allowed: true };
}
