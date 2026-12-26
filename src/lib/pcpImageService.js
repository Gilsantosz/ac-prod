import { supabase } from '@/lib/supabaseClient';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { matchPcpImages, inspectImage } from './pcpImageMatching.mjs';
import { inspectPcpDiagram } from './pcpDiagramClient';

export const PCP_IMAGE_BUCKET = 'pcp-piece-images';
const IMAGE_UPLOAD_CONCURRENCY = 4;
const IMAGE_PIPELINE_CAPACITY = 8;
// Each PostgREST request pays auth, sector policies and statement triggers.
// Uploaded files are registered together; a short wait collects the rows that
// the pipeline has in flight instead of sending one INSERT per image.
// Each uploader waits for its own row, so a full batch is one row per uploader.
export const IMAGE_INSERT_BATCH_SIZE = IMAGE_UPLOAD_CONCURRENCY;
const IMAGE_INSERT_FLUSH_MS = 200;
// B1 edge writes update production lot items (row triggers); keep them from
// competing with the production collection for database CPU.
const IMAGE_EDGE_RPC_CONCURRENCY = 2;
const stopped = error => ['SECTOR_CONTEXT_CHANGED', 'PCP_IMPORT_PAUSED'].includes(error?.code);
function permits(limit) {
  let available = limit;
  const waiting = [];
  return async () => {
    if (available) available--;
    else await new Promise(resolve => waiting.push(resolve));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (waiting.length) waiting.shift()(); else available++;
    };
  };
}
// Collects rows and inserts them with one request. If a multi-row INSERT fails,
// the rows are retried one by one so each file keeps its own error message.
export function createImageInsertBatcher(insertRows, { size = IMAGE_INSERT_BATCH_SIZE, delay = IMAGE_INSERT_FLUSH_MS } = {}) {
  let queue = [];
  let timer = null;
  const settle = (entry, rows) => {
    const row = rows?.find(item => item.file_key === entry.row.file_key);
    if (row) entry.resolve(row);
    else entry.reject(new Error('A imagem não foi registrada. Tente novamente.'));
  };
  const insertOne = entry => insertRows([entry.row]).then(rows => settle(entry, rows), entry.reject);
  const flush = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    const batch = queue;
    queue = [];
    if (!batch.length) return;
    if (batch.length === 1) { insertOne(batch[0]); return; }
    insertRows(batch.map(entry => entry.row)).then(
      rows => batch.forEach(entry => settle(entry, rows)),
      error => {
        if (['SECTOR_CONTEXT_CHANGED', 'PCP_IMPORT_PAUSED'].includes(error?.code)) batch.forEach(entry => entry.reject(error));
        else batch.forEach(insertOne);
      });
  };
  return {
    add(row) {
      return new Promise((resolve, reject) => {
        if (queue.some(entry => entry.row.file_key === row.file_key)) flush();
        queue.push({ row, resolve, reject });
        if (queue.length >= size) flush();
        else if (!timer) timer = setTimeout(flush, delay);
      });
    },
    flush,
  };
}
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
  let stopError = null;
  const assertCurrent = () => {
    if (stopError) throw stopError;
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
    // Uploads can continue while a previous image is being analyzed. The eight
    // credits include preparation, upload and finalization, so a slow B1/RPC
    // never builds a queue containing the whole selected directory.
    const takeCredit = permits(IMAGE_PIPELINE_CAPACITY), takeFinalizer = permits(IMAGE_UPLOAD_CONCURRENCY), takeNetwork = permits(IMAGE_UPLOAD_CONCURRENCY);
    const takeEdgeWrite = permits(IMAGE_EDGE_RPC_CONCURRENCY);
    const network = async run => {
      const release = await takeNetwork();
      try { assertCurrent(); return await run(); } finally { release(); }
    };
    const inserts = createImageInsertBatcher(async records => {
      const { data, error } = await network(() => supabase.from('pcp_piece_images').insert(records).select());
      if (!error) return data;
      // The batch may have been saved although its response was lost. In the row
      // by row retry the duplicate is then our own upload, not a conflict.
      if (records.length === 1 && error.code === '23505') {
        const { data: own } = await network(() => supabase.from('pcp_piece_images').select('*')
          .eq('batch_id', records[0].batch_id).eq('storage_path', records[0].storage_path).limit(1));
        if (own?.length) return own;
      }
      throw error;
    });
    let next = 0, completed = 0, uploaded = 0, analyzed = 0;
    const finalizations = new Set();
    const progress = phase => {
      try { onProgress({ phase, uploaded, analyzed, completed, total: matching.matched.length }); }
      catch (error) { stopError ||= error; throw error; }
    };
    const complete = (release, analysisFinished = false) => {
      try { completed++; if (analysisFinished) analyzed++; progress(analysisFinished ? 'analysis' : 'upload'); }
      finally { release(); }
    };
    const finalize = async (item, asset) => {
      const release = await takeFinalizer();
      try {
        assertCurrent();
        if (!['detected', 'reviewed'].includes(asset?.diagram_analysis?.status)) {
          try {
            const analysis = await inspectPcpDiagram(item.file, item.rows);
            assertCurrent();
            if (analysis.status === 'detected') {
              const releaseEdge = await takeEdgeWrite();
              try { await network(() => setPcpImageEdges(asset.id, analysis)); } finally { releaseEdge(); }
            }
            assertCurrent();
          } catch (error) {
            if (stopped(error)) throw error;
            (result.warnings ||= []).push({ name: item.file.name, message: `Imagem salva; bordo pendente: ${error.message}` });
          }
        }
      } finally { release(); }
    };
    const scheduleFinalization = (item, asset, release) => {
      let analysisFinished = false;
      const task = finalize(item, asset).then(() => { analysisFinished = true; }).catch(error => { stopError ||= error; }).finally(() => {
        finalizations.delete(task);
        try { complete(release, analysisFinished); } catch (error) { stopError ||= error; }
      });
      finalizations.add(task);
    };
    async function worker() {
      while (next < matching.matched.length) {
        assertCurrent();
        const release = await takeCredit();
        // A different producer may have claimed the last file while this one
        // was waiting for backpressure, or pause/access may have changed.
        try { assertCurrent(); } catch (error) { release(); throw error; }
        if (next >= matching.matched.length) { release(); return; }
        const item = matching.matched[next++]; let uploadedPath = null, transferred = false;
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
            const { error: uploadError } = await network(() => supabase.storage.from(PCP_IMAGE_BUCKET).upload(path, item.file, { contentType, upsert: false }));
            if (uploadError) throw uploadError;
            uploadedPath = path;
            assertCurrent();
            const inserted = await inserts.add({ batch_id: batchId, file_key: item.key, original_name: item.file.name, storage_path: path, content_type: contentType, byte_size: item.file.size, sha256, uploaded_by: auth.user.id });
            uploadedPath = null; result.saved++; asset = inserted;
          }
          assertCurrent(); uploaded++; progress('upload');
          scheduleFinalization(item, asset, release); transferred = true;
        } catch (error) {
          if (stopped(error) || stopError === error) { stopError ||= error; throw error; }
          if (uploadedPath) {
            assertCurrent();
            const { error: cleanupError } = await network(() => supabase.storage.from(PCP_IMAGE_BUCKET).remove([uploadedPath]));
            if (cleanupError) console.warn('Falha ao limpar upload não associado', cleanupError.message);
          }
          result.failures.push({ name: item.file.name, message: error.message });
        } finally { if (!transferred) complete(release); }
      }
    }
    const workers = await Promise.allSettled(Array.from({ length: Math.min(IMAGE_UPLOAD_CONCURRENCY, matching.matched.length) }, worker));
    // Scope changes and pause do not release the write guard while any already
    // issued request is still in flight. Confirmed assets remain resumable.
    await Promise.allSettled([...finalizations]);
    const failed = workers.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
    if (stopError) throw stopError;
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

