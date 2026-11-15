import { clearDrawingVectors, readDrawingVector, saveDrawingVector } from './drawingVectorStore';
import { supabase } from '@/lib/supabaseClient';
import { PCP_IMAGE_BUCKET } from './pcpImageService';
import { imageFileKey } from './pcpImageMatching.mjs';
import { inspectPcpDrawing } from './pcpDiagramClient';

// Vectorizing the BMP in the worker is the slow step of opening a piece detail.
// A stored image is immutable per storage path, so a finished analysis is reused for
// the same path and CSV row. Hits are only used after the RLS-scoped pcp_piece_images
// query returned that path in the current workspace; failures are never cached.
const VECTOR_CACHE_LIMIT = 300;
const vectorCache = new Map();
const vectorKey = (asset, rawCells) => `drawing-v2|${asset.sha256 || asset.storage_path}|${JSON.stringify(rawCells || [])}`;
function rememberVector(key, value) {
  vectorCache.delete(key); vectorCache.set(key, value);
  while (vectorCache.size > VECTOR_CACHE_LIMIT) vectorCache.delete(vectorCache.keys().next().value);
}
export function clearPieceDrawingCache() { vectorCache.clear(); clearDrawingVectors(); }
try { supabase?.auth?.onAuthStateChange?.(event => { if (event === 'SIGNED_OUT') clearPieceDrawingCache(); }); } catch { /* Sem auth em testes. */ }

// Private Storage download, scoped by the same batch/sector policies as the PCP.
// A missing or unreadable drawing never prevents the dimensional fallback label.
export async function loadPieceLabelDrawings(labels, assertWorkspace = () => {}, signal) {
  const groups = new Map(), assets = new Map(), warnings = [];
  for (const label of labels) {
    const source = label.ORIGEM_DESENHO;
    if (!source?.batch_id || !imageFileKey(source.file_key)) continue;
    const group = groups.get(source.batch_id) || new Set(); group.add(source.file_key); groups.set(source.batch_id, group);
  }
  for (const [batch, keys] of groups) {
    let query = supabase.from('pcp_piece_images').select('id,batch_id,file_key,storage_path,sha256,created_at,diagram_analysis').eq('batch_id', batch).in('file_key', [...keys]);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    assertWorkspace();
    if (error) { warnings.push('Não foi possível consultar os desenhos. Usado esquema dimensional.'); continue; }
    data.forEach(asset => assets.set(`${asset.batch_id}:${asset.file_key}`, asset));
  }
  const jobs = [...assets.entries()]; let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const [key, asset] = jobs[next++];
      try {
        const label = labels.find(d => `${d.ORIGEM_DESENHO?.batch_id}:${d.ORIGEM_DESENHO?.file_key}` === key);
        const cacheKey = vectorKey(asset, label.ORIGEM_DESENHO.raw_cells);
        let detected = vectorCache.get(cacheKey);
        if (!detected) {
          // A drawing vectorized in an earlier session on this device skips the download.
          detected = await readDrawingVector(cacheKey);
          assertWorkspace();
        }
        if (detected?.vector) rememberVector(cacheKey, detected);
        else {
          const { data, error } = await supabase.storage.from(PCP_IMAGE_BUCKET).download(asset.storage_path);
          assertWorkspace(); if (error) throw error;
          detected = await inspectPcpDrawing(data, [{ raw_cells: label.ORIGEM_DESENHO.raw_cells }], { signal });
          assertWorkspace();
          if (detected?.vector) {
            const value = { vector: detected.vector, horizontal_axis: detected.horizontal_axis };
            rememberVector(cacheKey, value);
            saveDrawingVector(cacheKey, value);
          }
        }
        asset.vector = detected.vector;
        asset.orientation = asset.diagram_analysis?.horizontal_axis ?? detected.horizontal_axis;
      } catch (error) { assertWorkspace(); warnings.push(`${asset.file_key}: desenho indisponível; usado esquema dimensional.`); }
    }
  }
  await Promise.all(Array.from({ length: Math.min(2, jobs.length) }, worker));
  assertWorkspace();
  for (const label of labels) {
    const asset = assets.get(`${label.ORIGEM_DESENHO?.batch_id}:${label.ORIGEM_DESENHO?.file_key}`);
    if (asset?.vector) {
      label.DESENHO_VETOR = asset.vector;
      label.DESENHO_REVISAO = { image_id: asset.id, hash: asset.sha256, storage_path: asset.storage_path,
        name: asset.file_key, revision: asset.created_at, batch_id: asset.batch_id };
      label.BORDO_DESENHO = asset.diagram_analysis;
      label.ORIENTACAO_DESENHO = asset.orientation;
      label.DESENHO = 'Desenho da peça';
    }
  }
  return { warnings };
}

