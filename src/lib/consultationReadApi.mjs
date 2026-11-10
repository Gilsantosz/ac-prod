// Both APIs return the same revision-bound V2 DTOs. Selecting cached-v3 is
// explicit; an unavailable RPC must fail visibly rather than change the load.
const apis = Object.freeze({
  'paged-v2': Object.freeze({
    view: 'get_order_consultation_view_v2',
    initial: 'get_order_consultation_initial_v2',
    summary: 'get_order_consultation_summary_v2',
    pieces: 'list_order_consultation_pieces_v2',
    missing: 'list_order_consultation_missing_v2',
    revision: 'get_order_consultation_revision_v2',
  }),
  'cached-v3': Object.freeze({
    initial: 'get_order_consultation_initial_cached_v3',
    summary: 'get_order_consultation_summary_cached_v3',
    pieces: 'list_order_consultation_pieces_cached_v3',
    missing: 'list_order_consultation_missing_cached_v3',
    revision: 'get_order_consultation_revision_cached_v3',
  }),
});

export function getConsultationReadApi(api = 'paged-v2') {
  if (!Object.hasOwn(apis, api)) throw new Error('Unknown consultation read API.');
  return apis[api];
}

export function consultationReadRequest(path) {
  for (const [api, operations] of Object.entries(apis)) {
    for (const [operation, name] of Object.entries(operations)) {
      if (path === `/rest/v1/rpc/${name}`) return { api, operation };
    }
  }
  return null;
}
