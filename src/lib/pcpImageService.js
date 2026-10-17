import { supabase } from '@/lib/supabaseClient';
import { sectorRuntime, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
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
// A cancellation drains in-flight images, then stops dequeuing; navigation never cancels.
export async function savePcpImages(batchId, rows, files, onProgress = () => {}, control = null) {
  const captured = sectorRuntime.snapshot();
  const guard = sectorRuntime.beginLocalWrite();
  const assertScope = () => {
    control?.assertContext?.();
    const current = sectorRuntime.snapshot();
    if (current.generation !== captured.generation || current.context?.id !== captured.context?.id
      || current.context?.accountId !== captured.context?.accountId) throw workspaceError();
  };
  try {
    assertScope();
    const saved = await loadPcpImages(batchId);
    assertScope();
    const byKey = new Map(saved.map(item => [item.file_key, item]));
    const matching = matchPcpImages(rows, files, saved);
    const result = { saved: 0, unchanged: 0, failures: [], conflicts: matching.conflicts.length, unmatched: matching.unmatched.length };
    let next = 0, completed = 0, scopeError = null;
    const report = (phase, currentFile = '') => {
      // Progress is observational: a UI listener must not turn a saved image into a failure.
      try { onProgress({ phase, currentFile, completed, total: matching.matched.length, selected: files.length,
        saved: result.saved, unchanged: result.unchanged, failed: result.failures.length,
        conflicts: result.conflicts, unmatched: result.unmatched }); }
      catch (error) { console.warn('Não foi possível atualizar o progresso das imagens:', error.message); }
    };
    report('preparing');
    const { data: auth, error: authError } = await supabase.auth.getUser();
    assertScope();
    if (authError || !auth.user) throw new Error('Entre novamente para salvar as imagens.');
    if (captured.context?.accountId && auth.user.id !== captured.context.accountId) throw workspaceError();
    async function worker() {
      while (next < matching.matched.length && !scopeError && !control?.isCancelled?.()) {
        const item = matching.matched[next++]; let uploadedPath = null;
        try {
          let asset;
          assertScope(); report('checking', item.file.name);
          const { contentType, sha256 } = await inspectImage(item.file);
          assertScope();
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
            assertScope(); report('linking', item.file.name);
            const { data: inserted, error } = await supabase.from('pcp_piece_images').insert({ batch_id: batchId, file_key: item.key, original_name: item.file.name, storage_path: path, content_type: contentType, byte_size: item.file.size, sha256, uploaded_by: auth.user.id }).select().single();
            if (error) throw error;
            uploadedPath = null; result.saved++; asset = inserted;
          }
          if (!['detected', 'reviewed'].includes(asset?.diagram_analysis?.status)) {
            try {
              assertScope(); report('analyzing', item.file.name);
              const analysis = await inspectDiagram(item.file, item.rows);
              assertScope();
              if (analysis.status === 'detected') await setPcpImageEdges(asset.id, analysis);
            } catch (error) {
              assertScope();
              (result.warnings ||= []).push({ name: item.file.name, message: `Imagem salva; bordo pendente: ${error.message}` });
            }
          }
        } catch (error) {
          try { assertScope(); } catch (changed) { scopeError = changed; }
          if (uploadedPath && !scopeError) {
            const { error: cleanupError } = await supabase.storage.from(PCP_IMAGE_BUCKET).remove([uploadedPath]);
            if (cleanupError) console.warn('Falha ao limpar upload não associado', cleanupError.message);
          }
          result.failures.push({ name: item.file.name, message: error.message });
        } finally { completed++; report('processing', item.file.name); }
      }
    }
    // Wait for every in-flight worker before releasing the sector write guard.
    const workers = await Promise.allSettled(Array.from({ length: Math.min(3, matching.matched.length) }, worker));
    const rejected = workers.find(workerResult => workerResult.status === 'rejected');
    if (scopeError) throw scopeError;
    if (rejected) throw rejected.reason;
    assertScope();
    result.cancelled = Boolean(control?.isCancelled?.());
    result.pending = matching.matched.length - completed;
    report(result.cancelled ? 'cancelled' : result.failures.length || result.conflicts ? 'partial' : 'completed');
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
