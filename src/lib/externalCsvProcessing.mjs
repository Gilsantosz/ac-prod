import { decodeExternalCompletionCsv, EXTERNAL_CSV_FIELDS, mapExternalCompletionRows } from './externalCompletionCsv.mjs';

export const EXTERNAL_PACKAGING_MAPPING_FIELDS = ['identifier', 'lot', 'order', 'quantity', 'machining', 'description', 'customer'];
export const externalPackagingMapping = mapping => Object.fromEntries(Object.keys(EXTERNAL_CSV_FIELDS).map(field => [field,
  EXTERNAL_PACKAGING_MAPPING_FIELDS.includes(field) ? mapping?.[field] ?? -1 : -1]));
export const externalCsvMappingKey = mapping => JSON.stringify(Object.keys(EXTERNAL_CSV_FIELDS).map(field => mapping?.[field] ?? -1));
export function externalCsvValidation(parsed, mapping) {
  const rows = mapExternalCompletionRows(parsed, mapping, 'missing_packaging');
  const invalidRows = [], lots = new Set(); let invalidCount = 0, quantity = 0;
  for (const row of rows) {
    quantity += row.quantity || 0; lots.add(row.lot);
    if (row.errors.length) { invalidCount += 1; if (invalidRows.length < 5) invalidRows.push(row); }
  }
  return { rowCount: rows.length, invalidCount, invalidRows, quantity, lots: [...lots] };
}

export function externalCsvBase64(buffer) {
  const bytes = new Uint8Array(buffer), parts = [];
  for (let i = 0; i < bytes.length; i += 0x4000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x4000)));
  return btoa(parts.join(''));
}
export function prepareExternalCsv(buffer) {
  const parsed = decodeExternalCompletionCsv(buffer, { allowEmpty: true });
  const mapping = externalPackagingMapping(parsed.mapping);
  return { buffer, parsed, mapping, validation: externalCsvValidation(parsed, mapping), base64: externalCsvBase64(buffer) };
}
