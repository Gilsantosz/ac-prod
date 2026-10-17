import { supabase } from '@/lib/supabaseClient';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { matchPcpImages, inspectImage } from './pcpImageMatching.mjs';
import { inspectDiagram } from './pcpDiagram.mjs';

export const PCP_IMAGE_BUCKET = 'pcp-piece-images';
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
export async function savePcpImages(batchId, rows, files, onProgress = () => {}) {
  const guard = sectorRuntime.beginLocalWrite();
  try {
    const matching = matchPcpImages(rows, files);
    const result = { saved: 0, unchanged: 0, failures: [], conflicts: matching.conflicts.length,
      unmatched: matching.unmatched.length, rejected: matching.rejected.length };
    let next = 0, completed = 0;
    const report = (phase, currentFile = '') => {
      // Progress observes the upload; a stale or broken UI listener cannot fail it.
      try { onProgress({ phase, currentFile, completed, total: matching.matched.length,
        selected: files.length, saved: result.saved, unchanged: result.unchanged,
        failed: result.failures.length, conflicts: result.conflicts,
        unmatched: result.unmatched, rejected: result.rejected }); }
      catch (error) { console.warn('Não foi possível atualizar o progresso das imagens:', error?.message || String(error)); }
    };
    report('preparing');
    const saved = await loadPcpImages(batchId);
    const byKey = new Map(saved.map(item => [item.file_key, item]));
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError || !auth.user) throw new Error('Entre novamente para salvar as imagens.');
    async function worker() {
      while (next < matching.matched.length) {
        const item = matching.matched[next++]; let uploadedPath = null;
        try {
          let asset;
          report('checking', item.file.name);
          const { contentType, sha256 } = await inspectImage(item.file);
          const existing = byKey.get(item.key);
          if (existing) {
            if (existing.sha256 !== sha256) throw new Error('Já existe uma imagem diferente com este nome nesta importação.');
            result.unchanged++; asset = existing;
          } else {
            const path = `${batchId}/${crypto.randomUUID()}/${sha256}.${item.key.split('.').pop().toLowerCase()}`;
            report('uploading', item.file.name);
            const { error: uploadError } = await supabase.storage.from(PCP_IMAGE_BUCKET).upload(path, item.file, { contentType, upsert: false });
            if (uploadError) throw uploadError;
            uploadedPath = path;
            report('linking', item.file.name);
            const { data: inserted, error } = await supabase.from('pcp_piece_images').insert({ batch_id: batchId, file_key: item.key, original_name: item.file.name, storage_path: path, content_type: contentType, byte_size: item.file.size, sha256, uploaded_by: auth.user.id }).select().single();
            if (error) throw error;
            uploadedPath = null; result.saved++; asset = inserted;
          }
          if (!['detected', 'reviewed'].includes(asset?.diagram_analysis?.status)) {
            try {
              report('analyzing', item.file.name);
              const analysis = await inspectDiagram(item.file, item.rows);
              if (analysis.status === 'detected') await setPcpImageEdges(asset.id, analysis);
            } catch (error) { (result.warnings ||= []).push({ name: item.file.name, message: `Imagem salva; bordo pendente: ${error.message}` }); }
          }
        } catch (error) {
          if (uploadedPath) {
            try {
              const { error: cleanupError } = await supabase.storage.from(PCP_IMAGE_BUCKET).remove([uploadedPath]);
              if (cleanupError) console.warn('Falha ao limpar upload não associado', cleanupError.message);
            } catch (cleanupError) { console.warn('Falha ao limpar upload não associado', cleanupError.message); }
          }
          result.failures.push({ name: item.file.name, message: error.message });
        } finally { completed++; report('processing', item.file.name); }
      }
    }
    // Keep the sector write lease until every in-flight upload has settled.
    const workers = await Promise.allSettled(Array.from({ length: Math.min(3, matching.matched.length) }, worker));
    const rejected = workers.find(item => item.status === 'rejected');
    if (rejected) throw rejected.reason;
    report(result.failures.length || result.conflicts || result.rejected ? 'partial' : matching.matched.length ? 'completed' : 'no_matches');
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
