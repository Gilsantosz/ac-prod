export const CONSULTATION_REVISION_QUERY_ROOT = 'order-consultation-revision';
export const CONSULTATION_RESOURCE_TABLES = new Set([
  'production_pieces', 'production_lots', 'production_orders', 'production_lot_items',
  'promob_import_batches', 'replacement_orders', 'lot_step_events', 'quality_nonconformities',
]);

// Fields are evidence for excluding an unrelated resource, never authority to
// read it. Broadcasts and replica identities can omit references, so they keep
// a conservative refresh of the active, authorized resource's small revision.
const referenceFields = {
  general_lot: {
    promob_import_batches: ['id'], production_pieces: ['pcp_import_batch_id'],
    production_lots: ['pcp_import_batch_id'], production_lot_items: ['pcp_import_batch_id'],
    replacement_orders: ['pcp_import_batch_id'], lot_step_events: ['pcp_import_batch_id'],
  },
  lot: {
    production_lots: ['id'], production_pieces: ['lot_id'], production_lot_items: ['lot_id'],
    replacement_orders: ['lot_id'], lot_step_events: ['lot_id'],
  },
  order: {
    production_orders: ['id'], production_pieces: ['production_order_id', 'order_id'],
    production_lots: ['production_order_id', 'order_id'], production_lot_items: ['production_order_id', 'order_id'],
    replacement_orders: ['production_order_id', 'order_id'], lot_step_events: ['production_order_id', 'order_id'],
  },
};

export function shouldInvalidateConsultationRevision(query, payload, scope) {
  const resource = query?.meta?.consultationRevision;
  if (query?.queryKey?.[0] !== CONSULTATION_REVISION_QUERY_ROOT || query.isActive?.() === false
    || !resource || !referenceFields[resource.kind] || !resource.id || !scope?.id
    || resource.sectorId !== scope.id || (resource.accountId && scope.accountId && resource.accountId !== scope.accountId)) return false;
  if (!payload) return true;
  if (!CONSULTATION_RESOURCE_TABLES.has(payload.table)) return false;
  const rows = [payload.new, payload.old].filter(row => row && typeof row === 'object' && Object.keys(row).length > 0);
  if (!rows.length) return true;
  if (rows.every(row => row.sector_id && row.sector_id !== resource.sectorId)) return false;
  const fields = referenceFields[resource.kind][payload.table];
  if (!fields) return true;
  const references = rows.map(row => fields.map(field => row[field]).filter(value => value !== undefined && value !== null && value !== ''));
  if (references.some(values => values.includes(resource.id))) return true;
  // An UPDATE with only the old primary key can have moved out of the current
  // lot. Without that old relationship it is unsafe to exclude the resource.
  return references.some(values => values.length === 0);
}

export function createConsultationRevisionInvalidator({ queryClient, getScope, enqueue }) {
  return (payload = null, options = {}) => {
    const scope = getScope();
    if (!scope?.id) return;
    const identity = JSON.stringify([scope.id, scope.accountId, scope.generation]);
    for (const query of queryClient.getQueryCache?.().getAll?.() || []) {
      if (!shouldInvalidateConsultationRevision(query, payload, scope)) continue;
      enqueue(queryClient, {
        ...options,
        queryKey: query.queryKey,
        predicate: candidate => JSON.stringify([getScope()?.id, getScope()?.accountId, getScope()?.generation]) === identity
          && shouldInvalidateConsultationRevision(candidate, payload, getScope()),
      }, JSON.stringify(['consultation-resource-revision', scope.id, query.queryKey]));
    }
  };
}
