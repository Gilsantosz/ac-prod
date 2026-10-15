// Preserve existing consultation access when delegating before the new flag is saved.
// An explicit denial always takes precedence over the legacy permission.
export function canDelegatePagePermission(permissions, key) {
  if (key === 'view_order_consultation' && permissions?.[key] === undefined) {
    return permissions?.view_traceability === true;
  }
  return permissions?.[key] === true;
}
