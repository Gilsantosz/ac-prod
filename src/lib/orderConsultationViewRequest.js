// Canonical client identity for a page delivered together with its summary.
export function consultationViewRequestKey({ filters = {}, missingOnly = false, after = null, pageSize = 50 }) {
  return JSON.stringify([Boolean(missingOnly), after, pageSize,
    filters.category || 'all', filters.status || 'all', filters.population || 'original',
    String(filters.measureSearch || ''), String(filters.descriptionSearch || ''),
    String(filters.search || ''), filters.routeMode || null]);
}
