import { createIsolatedAuthClient, supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { readExternalCsv, validateExternalCsvMapping } from './externalCsvClient';
import { externalPackagingMapping, EXTERNAL_PACKAGING_MAPPING_FIELDS } from './externalCsvProcessing.mjs';
import { getFileProcessingCapabilities, queueExternalPackaging, queueExternalPackagingPreview } from './fileProcessingService';

export const EXTERNAL_PACKAGING_MAX_BYTES = 2 * 1024 * 1024;
export { externalPackagingMapping, EXTERNAL_PACKAGING_MAPPING_FIELDS };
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
  const { data, error, status } = await call;
  assertScope(sectorId, generation, signal);
  if (error) throw Object.assign(new Error(error.message || 'Não foi possível concluir a conciliação. Tente novamente.'), {
    code: error.code, status: error.status || status, retryAfter: error.retryAfter || error.context?.headers?.get?.('retry-after'),
  });
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('O servidor não confirmou o resultado. Atualize antes de continuar.');
  return data;
}

export async function readExternalPackagingFile(file) {
  if (!file || !file.size || file.size > EXTERNAL_PACKAGING_MAX_BYTES) throw new Error('Selecione um CSV não vazio de até 2 MB.');
  const result = await readExternalCsv(file);
  const { buffer } = result;
  if (!buffer.byteLength || buffer.byteLength > EXTERNAL_PACKAGING_MAX_BYTES) throw new Error('Selecione um CSV não vazio de até 2 MB.');
  return result;
}

export async function loadExternalPackaging(batchId, sectorId, signal, offset = 0, lightweight = false) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Página da conciliação inválida.');
  const result = await request(lightweight ? 'get_external_packaging_status_v2' : 'get_external_packaging_v1', { p_batch_id: batchId, p_offset: offset }, sectorId, signal);
  return { ...result, sector_id: sectorId, offset };
}

export async function previewExternalPackaging({ batchId, file, mapping }, sectorId, signal) {
  const generation = getWorkspaceContext()?.generation;
  assertScope(sectorId, generation, signal);
  const { base64, parsed } = await readExternalPackagingFile(file);
  assertScope(sectorId, generation, signal);
  const selected = externalPackagingMapping(mapping);
  if (requiredFields.some(field => !Number.isInteger(selected[field]) || selected[field] < 0)) {
    throw new Error('Selecione as colunas de lote, pedido e quantidade.');
  }
  if (selected.identifier < 0 && selected.machining < 0 && (selected.description < 0 || selected.customer < 0)) {
    throw new Error('Selecione código de barras, Item / código da peça ou as duas colunas de descrição e cliente.');
  }
  const validation = await validateExternalCsvMapping(parsed, selected);
  assertScope(sectorId, generation, signal);
  if (validation.invalidCount) throw new Error(`Corrija ${validation.invalidCount} linha(s) antes da prévia. Linha ${validation.invalidRows[0].row_number}: ${validation.invalidRows[0].errors.join(' ')}`);
  const serverMapping = Object.fromEntries(EXTERNAL_PACKAGING_MAPPING_FIELDS.map(field => [field, selected[field]]));
  const capabilities = await getFileProcessingCapabilities(sectorId);
  if (capabilities.external === true) return queueExternalPackagingPreview({
    p_batch_id: batchId, p_file_name: file.name, p_file_base64: base64, p_mapping: serverMapping,
  }, sectorId);
  return request('preview_external_packaging_v1', {
    p_batch_id: batchId, p_file_name: file.name, p_file_base64: base64, p_mapping: serverMapping,
  }, sectorId, signal);
}

export async function confirmExternalPackaging(importId, confirmation, sectorId) {
  const capabilities = await getFileProcessingCapabilities(sectorId);
  if (capabilities.external === true) return queueExternalPackaging(importId, confirmation, sectorId);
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

export function loadExternalPackagingCustomerDivergences(importId, sectorId, signal) {
  return request('get_external_packaging_customer_divergences_v1', { p_import_id: importId }, sectorId, signal);
}

// A supervisor or administrator types their own password on this screen. The
// password goes only to Auth, in an isolated sign-in that never replaces the
// operator's session; the database accepts the authorization only from that
// fresh supervisor/administrator token. The isolated session is revoked at once.
export async function authorizeExternalPackagingCustomerDivergence({ importId, sourceRows, reason, email, password }, sectorId) {
  const generation = getWorkspaceContext()?.generation;
  assertScope(sectorId, generation);
  const login = String(email || '').trim();
  if (!login || !password) throw new Error('Informe o e-mail e a senha do supervisor ou administrador.');
  if (!Array.isArray(sourceRows) || !sourceRows.length) throw new Error('Selecione as linhas com divergência de cliente.');
  if (String(reason || '').trim().length < 10) throw new Error('Justifique a autorização com pelo menos 10 caracteres.');
  const client = createIsolatedAuthClient();
  const { data: signedIn, error: signInError } = await client.auth.signInWithPassword({ email: login, password });
  if (signInError || !signedIn?.session) {
    throw Object.assign(new Error('E-mail ou senha do supervisor/administrador incorretos.'), { code: 'SUPERVISOR_AUTH_FAILED' });
  }
  try {
    assertScope(sectorId, generation);
    const { data, error, status } = await client.rpc('authorize_external_packaging_customer_divergence_v1', {
      p_import_id: importId, p_source_rows: sourceRows, p_reason: String(reason).trim(),
    });
    assertScope(sectorId, generation);
    if (error) throw Object.assign(new Error(error.message || 'Não foi possível registrar a autorização.'), { code: error.code, status: error.status || status });
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('O servidor não confirmou a autorização. Atualize antes de continuar.');
    return data;
  } finally {
    try { await client.auth.signOut({ scope: 'local' }); } catch { /* A sessão isolada expira sozinha. */ }
  }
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

