import { supabase } from '@/lib/supabaseClient';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { matchPcpImages, inspectImage } from './pcpImageMatching.mjs';
import { inspectPcpDiagram } from './pcpDiagramClient';

export const PCP_IMAGE_BUCKET = 'pcp-piece-images';
const IMAGE_UPLOAD_CONCURRENCY = 4;
export async function loadPcpImages(batchId) {
  const all = [];
  for (let start = 0; ; start += 500) {
    const { data, error } = await supabase.from('pcp_piece_images').select('*').eq('batch_id', batchId).order('file_key').range(start, start + 499);
    if (error) throw error;
    all.push(...data);
    if (data.length < 500) return all;
  }
}
export async function loadPcpImageRows(batchId) {
  const all = [];
  for (let start = 0; ; start += 500) {
    const { data, error } = await supabase.from('pcp_import_rows').select('row_number,raw_cells,normalized_payload').eq('batch_id', batchId).order('row_number').range(start, start + 499);
    if (error) throw error;
    all.push(...data.map(row => ({ ...row.normalized_payload, raw_cells: row.raw_cells, row_number: row.row_number })));
    if (data.length < 500) return all;
  }
}
// Images are independent of the production commit: retry never creates pieces again.
export async function savePcpImages(batchId, rows, files, onProgress = () => {}, options = {}) {
  const captured = sectorRuntime.snapshot();
  const assertCurrent = () => {
    const current = sectorRuntime.snapshot();
    if (captured.enabled && (!current.enabled || current.context?.id !== captured.context?.id
      || current.context?.generation !== captured.context?.generation || current.context?.accountId !== captured.context?.accountId)) {
      throw Object.assign(new Error('A conta ou o setor mudou. As imagens já confirmadas foram preservadas; retome após validar o acesso.'), { code: 'SECTOR_CONTEXT_CHANGED' });
    }
    options.assertCurrent?.();
  };
  assertCurrent();
  const guard = sectorRuntime.beginLocalWrite();
  try {
    const saved = await loadPcpImages(batchId);
    const byKey = new Map(saved.map(item => [item.file_key, item]));
    const matching = matchPcpImages(rows, files, saved);
    const result = { saved: 0, unchanged: 0, failures: [], conflicts: matching.conflicts.length, unmatched: matching.unmatched.length, rejected: matching.rejected?.length || 0 };
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth.user) throw new Error('Entre novamente para salvar as imagens.');
    if (captured.context?.accountId && captured.context.accountId !== auth.user.id) throw new Error('A conta mudou. Valide o acesso antes de salvar as imagens.');
    assertCurrent();
    let next = 0, completed = 0;
    async function worker() {
      while (next < matching.matched.length) {
        assertCurrent();
        const item = matching.matched[next++]; let uploadedPath = null;
        try {
          let asset;
          const { contentType, sha256 } = await inspectImage(item.file);
          assertCurrent();
          const existing = byKey.get(item.key);
          if (existing) {
            if (existing.sha256 !== sha256) throw new Error('Já existe uma imagem diferente com este nome nesta importação.');
            result.unchanged++; asset = existing;
          } else {
            const path = `${batchId}/${crypto.randomUUID()}/${sha256}.${item.key.split('.').pop().toLowerCase()}`;
            const { error: uploadError } = await supabase.storage.from(PCP_IMAGE_BUCKET).upload(path, item.file, { contentType, upsert: false });
            if (uploadError) throw uploadError;
            uploadedPath = path;
            assertCurrent();
            const { data: inserted, error } = await supabase.from('pcp_piece_images').insert({ batch_id: batchId, file_key: item.key, original_name: item.file.name, storage_path: path, content_type: contentType, byte_size: item.file.size, sha256, uploaded_by: auth.user.id }).select().single();
            if (error) throw error;
            uploadedPath = null; result.saved++; asset = inserted;
          }
          if (!['detected', 'reviewed'].includes(asset?.diagram_analysis?.status)) {
            try {
              const analysis = await inspectPcpDiagram(item.file, item.rows);
              assertCurrent();
              if (analysis.status === 'detected') await setPcpImageEdges(asset.id, analysis);
            } catch (error) {
              if (['SECTOR_CONTEXT_CHANGED', 'PCP_IMPORT_PAUSED'].includes(error.code)) throw error;
              (result.warnings ||= []).push({ name: item.file.name, message: `Imagem salva; bordo pendente: ${error.message}` });
            }
          }
        } catch (error) {
          if (['SECTOR_CONTEXT_CHANGED', 'PCP_IMPORT_PAUSED'].includes(error.code)) throw error;
          if (uploadedPath) {
            assertCurrent();
            const { error: cleanupError } = await supabase.storage.from(PCP_IMAGE_BUCKET).remove([uploadedPath]);
            if (cleanupError) console.warn('Falha ao limpar upload não associado', cleanupError.message);
          }
          result.failures.push({ name: item.file.name, message: error.message });
        } finally { completed++; onProgress({ completed, total: matching.matched.length }); }
      }
    }
    const workers = await Promise.allSettled(Array.from({ length: Math.min(IMAGE_UPLOAD_CONCURRENCY, matching.matched.length) }, worker));
    const failed = workers.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    return result;
  } finally { guard.finish(); }
}


export async function setPcpImageEdges(imageId, analysis) {
  const guard = sectorRuntime.beginLocalWrite();
  try {
    const { data, error } = await supabase.rpc('set_pcp_image_edges', {
      p_image_id: imageId, p_sides: analysis.sides, p_horizontal_axis: analysis.horizontal_axis,
      p_status: analysis.status === 'detected' ? 'detected' : 'reviewed',
    });
    if (error) throw error;
    return data;
  } finally { guard.finish(); }
}
