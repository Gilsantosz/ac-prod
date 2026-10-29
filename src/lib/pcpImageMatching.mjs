import { inspectPcpImage } from './pcpDiagramClient.js';
import { MAX_IMAGE_BYTES } from './pcpImageInspection.mjs';
export { MAX_IMAGE_BYTES } from './pcpImageInspection.mjs';
export const IMAGE_ACCEPT = '.bmp,.png,.jpg,.jpeg,.webp';
export const MAX_SELECTION_BYTES = 512 * 1024 * 1024;
export function imageFileKey(value) {
  return String(value || '').trim().replace(/^"|"$/g, '').replace(/\\/g, '/').split('/').pop().trim().toUpperCase();
}
export function imageReference(row) {
  return imageFileKey(row?.imageFileName || row?.raw_cells?.[23] || row?.normalized_payload?.imageFileName || row?.normalized_payload?.raw_cells?.[23]);
}
export function imageSelection(files) {
  const groups = new Map(), rejected = [];
  let bytes = 0;
  for (const file of files) {
    const key = imageFileKey(file.name);
    if (!/\.(BMP|PNG|JPE?G|WEBP)$/.test(key)) { rejected.push({ file, reason: 'Formato ignorado' }); continue; }
    if (!file.size || file.size > MAX_IMAGE_BYTES) { rejected.push({ file, reason: 'Limite de 10 MB por imagem' }); continue; }
    bytes += file.size;
    if (bytes > MAX_SELECTION_BYTES || groups.size >= 10000) { rejected.push({ file, reason: 'Seleção excede 512 MB ou 10.000 imagens' }); continue; }
    const group = groups.get(key) || [];
    if (!group.includes(file)) group.push(file);
    groups.set(key, group);
  }
  const accepted = [], conflicts = [];
  for (const [key, group] of groups) {
    if (group.length > 1) conflicts.push({ key, files: group });
    else accepted.push(group[0]);
  }
  return { accepted, conflicts, rejected };
}
export function matchPcpImages(rows, files, saved = []) {
  const selection = imageSelection(files);
  const refs = new Map(); let noReference = 0;
  for (const row of rows) {
    const key = imageReference(row);
    if (!key) { noReference++; continue; }
    const group = refs.get(key) || []; group.push(row); refs.set(key, group);
  }
  const savedKeys = new Set(saved.map(item => item.file_key));
  const matched = [], unmatched = [];
  for (const file of selection.accepted) {
    const key = imageFileKey(file.name);
    if (refs.has(key)) matched.push({ key, file, rows: refs.get(key) });
    else unmatched.push(file);
  }
  const available = new Set([...savedKeys, ...matched.map(item => item.key)]);
  const missing = [...refs.keys()].filter(key => !available.has(key));
  const linkedPieces = [...refs].reduce((sum, [key, group]) => sum + (available.has(key) ? group.length : 0), 0);
  return { ...selection, matched, unmatched, missing, noReference, linkedPieces, references: refs };
}
export async function inspectImage(file) {
  return inspectPcpImage(file);
}

