import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { pieceBoxDimensions } from './pieceAssemblyModel.mjs';
import { loadPieceLabelSources } from './orderConsultationService';
import { PCP_IMAGE_BUCKET } from './pcpImageService';
import { REFERENCE_PARSER_VERSION } from './pieceReferenceFormats.mjs';
import { physicalTraceabilityCode } from './pieceTraceability.mjs';

const cleanDocument = value => JSON.parse(JSON.stringify(value, (key, item) => key === 'texture_url' || key === 'references' ? undefined : item));
function guard(sector) {
  const now = getWorkspaceContext();
  if (!sector?.id || now?.id !== sector.id || now?.accountId !== sector.accountId || now?.generation !== sector.generation) throw workspaceError();
}
export async function technicalWorkspace(action, payload, sector, signal) {
  guard(sector);
  const body = action === 'save' ? { ...payload, document: cleanDocument(payload.document) } : payload;
  let request = supabase.rpc('piece_technical_workspace_v1', { p_action: action, p_payload: body });
  if (signal) request = request.abortSignal(signal);
  const { data, error } = await request;
  guard(sector); if (signal?.aborted) throw Object.assign(new Error('Consulta encerrada.'), { name: 'AbortError' });
  if (error) throw new Error(error.message || 'Referência técnica indisponível.');
  return data;
}

let worker, sequence = 0, chain = Promise.resolve();
function analyze(file, context) {
  const task = chain.catch(() => {}).then(async () => {
    if (typeof Worker === 'undefined') {
      const { analyzeReference } = await import('./pieceReferenceFormats.mjs');
      return analyzeReference(await file.arrayBuffer(), { ...context, name: file.name });
    }
    if (!worker) worker = new Worker(new URL('./pieceReferenceWorker.js', import.meta.url), { type: 'module' });
    const current = worker, id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { current.terminate(); if (worker === current) worker = null; reject(new Error('Preparação excedeu o limite. O original pode ser enviado novamente.')); }, 45000);
      current.onmessage = ({ data }) => { if (data.id !== id) return; clearTimeout(timer); data.error ? reject(new Error(data.error)) : resolve(data.analysis); };
      current.onerror = () => { clearTimeout(timer); current.terminate(); if (worker === current) worker = null; reject(new Error('Falha na preparação da referência.')); };
      current.postMessage({ id, file, context });
    });
  });
  chain = task; return task;
}
const hashBytes = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
function relativePath(file) {
  const path = String(file.webkitRelativePath || file.relativePath || file.name).replace(/\\/g, '/');
  if (!path || path.length > 600 || path.startsWith('/') || path.split('/').includes('..') || /[\u0000-\u001f]/.test(path)) throw new Error('Caminho relativo inválido.');
  return path;
}
function kindOf(path) {
  if (/materiais[_ -]?texturas|textures|amostras/i.test(path)) return 'texture';
  if (/\.(bmp|png|jpe?g|webp|pdf|svg)$/i.test(path)) return 'drawing';
  if (/montage|montage|montagens/i.test(path)) return 'assembly';
  if (/regras|ferragens|gabaritos/i.test(path)) return 'rule';
  return 'machining';
}
const mimeOf = file => file.type || (/\.json$/i.test(file.name) ? 'application/json' : /\.(xml|scx)$/i.test(file.name) ? 'application/xml' : /\.(cix|mpr|fdt|bpp)$/i.test(file.name) ? 'text/plain' : 'application/octet-stream');

export async function uploadTechnicalReferences({ files, piece, sector, onProgress = () => {} }) {
  guard(sector);
  const { expandReferenceSelection } = await import('./pieceReferenceArchive.mjs');
  const selection = await expandReferenceSelection(Array.from(files));
  const result = { accepted: 0, unchanged: 0, failures: [...selection.rejected], total: selection.accepted.length, completed: 0 };
  let next = 0;
  async function run() {
    while (next < selection.accepted.length) {
      const file = selection.accepted[next++];
      try {
        guard(sector); const path = relativePath(file), kind = kindOf(path), bytes = await file.arrayBuffer();
        const sha256 = await hashBytes(bytes);
        const reserved = await technicalWorkspace('reserve', { batch_id: piece.pcp_import_batch_id || piece.batch_id, relative_path: path, original_name: file.name, kind, mime: mimeOf(file), byte_size: file.size, sha256 }, sector);
        if (reserved.unchanged) result.unchanged++;
        else {
          onProgress({ completed: result.completed, total: result.total, phase: 'Preparando fonte antes da aceitação' });
          const analysis = await analyze(file, { kind, relativePath: path, dimensions_mm: reserved.dimensions_mm || undefined });
          guard(sector);
          const { error } = await supabase.storage.from(reserved.bucket_id).upload(reserved.storage_path, file, { contentType: mimeOf(file), upsert: false });
          // A prior confirmed upload may be reused when the page is resumed.
          if (error && !/already exists|Duplicate/i.test(error.message)) throw error;
          await technicalWorkspace('finish', { file_id: reserved.id, analysis }, sector);
          result.accepted++;
        }
      } catch (error) { result.failures.push({ name: file.name, reason: error.message }); }
      result.completed++; onProgress({ ...result, phase: 'Arquivos aceitos continuam no servidor' });
    }
  }
  await Promise.all([run(), run()]); return result;
}

export async function downloadTechnicalReference(file, sector) {
  const data = await technicalWorkspace('download', { file_id: file.id }, sector);
  const { data: blob, error } = await supabase.storage.from(data.bucket_id).download(data.storage_path);
  guard(sector); if (error) throw error;
  if (await hashBytes(await blob.arrayBuffer()) !== data.sha256) throw new Error('O conteúdo diverge da revisão indexada.');
  const url = URL.createObjectURL(blob), anchor = document.createElement('a');
  anchor.href = url; anchor.download = data.original_name; anchor.rel = 'noopener'; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export async function indexExistingTechnicalDrawings(batchId, sector, onProgress = () => {}) {
  const { files } = await technicalWorkspace('index_existing', { batch_id: batchId }, sector);
  const result = { accepted: 0, failures: [], completed: 0, total: files.length }; let next = 0;
  async function run() {
    while (next < files.length) {
      const file = files[next++];
      try {
        guard(sector); const { data, error } = await supabase.storage.from(file.bucket_id).download(file.storage_path); if (error) throw error;
        if (await hashBytes(await data.arrayBuffer()) !== file.sha256) throw new Error('Desenho diverge do hash cadastrado.');
        const analysis = await analyze(new File([data], file.original_name, { type: file.mime }), { dimensions_mm: file.dimensions_mm });
        await technicalWorkspace('finish', { file_id: file.id, analysis }, sector); result.accepted++;
      } catch (error) { result.failures.push({ name: file.original_name, reason: error.message }); }
      result.completed++; onProgress({ ...result, phase: 'Preparação e aceitação dos desenhos originais' });
    }
  }
  await Promise.all([run(), run()]); return result;
}

const drawings = new Map();
export async function loadTechnicalOriginal(piece, sector, signal) {
  guard(sector); if (!piece.pcp_import_batch_id || !physicalTraceabilityCode(piece)) return null;
  const sources = await loadPieceLabelSources([piece], sector.id, signal); guard(sector);
  const exact = sources.filter(x => x.batch_id === piece.pcp_import_batch_id && x.barcode_normalized === physicalTraceabilityCode(piece));
  if (exact.length !== 1) return null;
  const key = String(exact[0].raw_cells?.[23] || '').replace(/\\/g, '/').split('/').pop().toUpperCase();
  if (!key) return null;
  const { data, error } = await supabase.from('pcp_piece_images').select('id,file_key,storage_path,sha256,content_type,original_name').eq('batch_id', piece.pcp_import_batch_id).eq('file_key', key).abortSignal(signal);
  guard(sector); if (error) throw error; if (data?.length !== 1) return null;
  const asset = data[0], cacheKey = JSON.stringify([sector.accountId, sector.id, sector.generation, piece.id, asset.sha256, pieceBoxDimensions(piece), REFERENCE_PARSER_VERSION]);
  if (drawings.has(cacheKey)) return drawings.get(cacheKey);
  const { data: blob, error: readError } = await supabase.storage.from(PCP_IMAGE_BUCKET).download(asset.storage_path);
  guard(sector); if (readError) throw readError;
  if (await hashBytes(await blob.arrayBuffer()) !== asset.sha256) throw new Error('Desenho original diverge da revisão cadastrada.');
  const file = new File([blob], asset.original_name || asset.file_key, { type: asset.content_type });
  const analysis = await analyze(file, { dimensions_mm: pieceBoxDimensions(piece) });
  guard(sector); if (signal?.aborted) return null;
  const result = { asset: { name: asset.original_name, sha256: asset.sha256 }, blob, analysis };
  drawings.set(cacheKey, result); while (drawings.size > 8) drawings.delete(drawings.keys().next().value);
  return result;
}

/** Linked reference parameters for the opened occurrence only, under existing sector access. */
export async function loadPieceDrawingReferences(piece, sector, signal) {
  guard(sector);
  let query = supabase.rpc('piece_drawing_sources_v1', { p_piece_id: piece.id });
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  guard(sector);
  if (signal?.aborted) throw Object.assign(new Error('Consulta encerrada.'), { name: 'AbortError' });
  if (error) throw new Error(error.code === 'PGRST202' ? 'Leitura automática das referências aguarda atualização do serviço. A conferência técnica continua disponível.' : error.message);
  return data;
}
