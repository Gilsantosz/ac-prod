// The client-lot UUID is the identity; numbers below are display/context only.
export function buildLotFlowAlertUrl({ generalLot, batchId, clientLot, order }) {
  const params = new URLSearchParams({ generalLot, clientLot, order });
  if (batchId) params.set('batchId', batchId);
  return `/alertas-mes?${params}`;
}

export function parseLotFlowAlertContext(search) {
  const params = new URLSearchParams(search);
  const clientLot = params.get('clientLot');
  if (!['clientLot', 'generalLot', 'batchId', 'order'].some(key => params.has(key))) return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientLot)) {
    return { invalid: true };
  }
  const generalLot = params.get('generalLot') || '';
  const order = params.get('order') || '';
  const back = new URLSearchParams({ clientLot });
  if (generalLot) back.set('generalLot', generalLot);
  if (params.get('batchId')) back.set('batchId', params.get('batchId'));
  return { clientLot, generalLot, order, backUrl: `/integridade-lote?${back}` };
}
