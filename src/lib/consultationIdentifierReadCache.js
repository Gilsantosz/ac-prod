// Only bounded identifier-search metadata is retained, never full compositions,
// credentials or file bytes. Mutation/realtime owners import this light module
// to invalidate reads without pulling consultation UI or drawing dependencies.
export const consultationIdentifierReads = new Map();
export function invalidateConsultationIdentifierReads() {
  consultationIdentifierReads.clear();
}
