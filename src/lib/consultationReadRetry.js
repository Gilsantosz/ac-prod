// Read-only queries may recover from a confirmed transient database overload.
// Authorization, changed workspace, cancellation and validation errors remain
// fail-closed. Two delayed retries cannot turn realtime events into a GET loop.
export function retryConsultationRead(failureCount, error) {
  return failureCount < 2 && ['57014', '55P03', 'PGRST003'].includes(error?.code);
}
export const consultationReadRetryDelay = attempt => Math.min(500 * 2 ** attempt, 1500);
