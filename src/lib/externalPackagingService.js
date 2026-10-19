import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { decodeExternalCompletionCsv, EXTERNAL_CSV_FIELDS, mapExternalCompletionRows } from './externalCompletionCsv.mjs';

export const EXTERNAL_PACKAGING_MAX_BYTES = 2 * 1024 * 1024;
export const EXTERNAL_PACKAGING_MAPPING_FIELDS = ['identifier', 'lot', 'order', 'quantity', 'machining', 'description', 'customer'];
const requiredFields = ['lot', 'order', 'quantity'];

function assertScope(sectorId, generation, signal) {
  if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
  const current = getWorkspaceContext();
  if (!sectorId || current?.id !== sectorId || current?.generation !== generation) {
    throw new Error('O setor mudou. Faça uma nova consulta antes de continuar.');
  }
}

async function request(name, payload, sectorId, signal) {
  const generation = getWorkspaceContext()?.generation;
  assertScope(sectorId, generation, signal);
  let call = supabase.rpc(name, payload);
  if (signal) call = call.abortSignal(signal);
  const { data, error } = await call;
  assertScope(sectorId, generation, signal);
  if (error) throw Object.assign(new Error(error.message || 'Não foi possível concluir a conciliação. Tente novamente.'), { code: error.code });
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('O servidor não confirmou o resultado. Atualize antes de continuar.');
  return data;
}

export function externalPackagingMapping(mapping) {
  return Object.fromEntries(Object.keys(EXTERNAL_CSV_FIELDS).map(field => [field,
    EXTERNAL_PACKAGING_MAPPING_FIELDS.includes(field) ? mapping?.[field] ?? -1 : -1]));
}

export async function readExternalPackagingFile(file) {
  if (!file || !file.size || file.size > EXTERNAL_PACKAGING_MAX_BYTES) throw new Error('Selecione um CSV não vazio de até 2 MB.');
  const buffer = await file.arrayBuffer();
  if (!buffer.byteLength || buffer.byteLength > EXTERNAL_PACKAGING_MAX_BYTES) throw new Error('Selecione um CSV não vazio de até 2 MB.');
  const parsed = decodeExternalCompletionCsv(buffer, { allowEmpty: true });
  return { buffer, parsed, mapping: externalPackagingMapping(parsed.mapping) };
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const parts = [];
  for (let i = 0; i < bytes.length; i += 0x4000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x4000)));
  return btoa(parts.join(''));
}

export async function loadExternalPackaging(batchId, sectorId, signal, offset = 0) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Página da conciliação inválida.');
  const result = await request('get_external_packaging_v1', { p_batch_id: batchId, p_offset: offset }, sectorId, signal);
  return { ...result, sector_id: sectorId, offset };
}

export async function previewExternalPackaging({ batchId, file, mapping }, sectorId, signal) {
  const generation = getWorkspaceContext()?.generation;
  assertScope(sectorId, generation, signal);
  const { buffer, parsed } = await readExternalPackagingFile(file);
  assertScope(sectorId, generation, signal);
  const selected = externalPackagingMapping(mapping);
  if (requiredFields.some(field => !Number.isInteger(selected[field]) || selected[field] < 0)) {
    throw new Error('Selecione as colunas de lote, pedido e quantidade.');
  }
  if (selected.identifier < 0 && selected.machining < 0 && (selected.description < 0 || selected.customer < 0)) {
    throw new Error('Selecione código de barras, Item / código de usinagem ou as duas colunas de descrição e cliente.');
  }
  const rows = mapExternalCompletionRows(parsed, selected, 'missing_packaging');
  const invalid = rows.filter(row => row.errors.length);
  if (invalid.length) throw new Error(`Corrija ${invalid.length} linha(s) antes da prévia. Linha ${invalid[0].row_number}: ${invalid[0].errors.join(' ')}`);
  const serverMapping = Object.fromEntries(EXTERNAL_PACKAGING_MAPPING_FIELDS.map(field => [field, selected[field]]));
  return request('preview_external_packaging_v1', {
    p_batch_id: batchId, p_file_name: file.name, p_file_base64: toBase64(buffer), p_mapping: serverMapping,
  }, sectorId, signal);
}

export function confirmExternalPackaging(importId, confirmation, sectorId) {
  return request('confirm_external_packaging_v1', { p_import_id: importId, p_confirmation: confirmation }, sectorId);
}

export function applyExternalPackagingChunk(importId, sectorId) {
  return request('apply_external_packaging_chunk_v1', { p_import_id: importId }, sectorId);
}

export function stopExternalPackaging(importId, sectorId) {
  return request('stop_external_packaging_v1', { p_import_id: importId }, sectorId);
}

export function loadExternalPackagingResolution(importId, sourceRow, sectorId, signal) {
  return request('get_external_packaging_resolution_v1', { p_import_id: importId, p_source_row: sourceRow }, sectorId, signal);
}

export function refreshExternalPackagingPreview(importId, sectorId) {
  return request('refresh_external_packaging_preview_v1', { p_import_id: importId }, sectorId);
}

export function resolveExternalPackagingMany({ importId, sourceRows, reason }, sectorId) {
  return request('resolve_external_packaging_many_v1', {
    p_import_id: importId, p_source_rows: sourceRows, p_reason: reason.trim(),
  }, sectorId);
}

export function resolveExternalPackaging({ importId, sourceRow, mode, rootPieceIds, reason }, sectorId) {
  return request('resolve_external_packaging_v1', {
    p_import_id: importId, p_source_row: sourceRow, p_mode: mode,
    p_root_piece_ids: rootPieceIds || [], p_reason: reason.trim(),
  }, sectorId);
}

export async function downloadExternalPackagingFile(importId, sectorId) {
  const result = await request('get_external_packaging_file_v1', { p_import_id: importId }, sectorId);
  if (typeof result.file_name !== 'string' || typeof result.file_base64 !== 'string' || !result.file_base64) {
    throw new Error('O arquivo original não está disponível.');
  }
  const raw = atob(result.file_base64);
  if (raw.length > EXTERNAL_PACKAGING_MAX_BYTES) throw new Error('Arquivo original excede o limite permitido.');
  const blob = new Blob([Uint8Array.from(raw, char => char.charCodeAt(0))], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = result.file_name;
  document.body.appendChild(anchor);
  try { anchor.click(); }
  finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 0); }
}
