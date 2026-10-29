import { analyzeDiagram, decodeDiagram, traceDiagram } from './pcpDiagram.mjs';
import { inspectImageBuffer, MAX_IMAGE_BYTES } from './pcpImageInspection.mjs';

// Only this worker owns raw bytes/pixels. Exact File ids come from a WeakMap in
// its client; filenames, sizes and timestamps never stand in for identity.
export function createPcpDiagramProcessor({ decode = decodeDiagram, analyze = analyzeDiagram, trace = traceDiagram,
  inspect = inspectImageBuffer, maxBytes = 12 * 1024 * 1024, maxEntries = 4 } = {}) {
  const entries = new Map();
  const trim = () => {
    const bytes = () => [...entries.values()].reduce((n, value) => n + (value.buffer?.byteLength || 0) + (value.image?.mask?.byteLength || 0), 0);
    while (entries.size > maxEntries || bytes() > maxBytes) entries.delete(entries.keys().next().value);
  };
  return {
    async process({ fileId, file, rows, includeVector, operation }) {
      let entry = entries.get(fileId);
      if (!entry) entry = { analyses: new Map() };
      entries.delete(fileId); entries.set(fileId, entry);
      try {
        if (operation === 'file') {
          if (!file.size || file.size > MAX_IMAGE_BYTES) throw new Error('Imagem vazia ou maior que 10 MB.');
          if (!entry.inspection) {
            entry.buffer ||= await file.arrayBuffer();
            entry.inspection = await inspect(file, entry.buffer);
          }
          return entry.inspection;
        }
        if (!entry.image) {
          entry.image = await decode(file, entry.buffer);
          entry.buffer = null;
        }
        const key = JSON.stringify(rows || []);
        let analysis = entry.analyses.get(key);
        if (!analysis) {
          analysis = analyze(entry.image, rows);
          entry.analyses.set(key, analysis);
          while (entry.analyses.size > 4) entry.analyses.delete(entry.analyses.keys().next().value);
        }
        // Traces are returned, not retained: the client already holds at most
        // four small analysis/vector variants under each weak File identity.
        return includeVector ? { ...analysis, vector: trace(entry.image) } : analysis;
      } catch (error) { entries.delete(fileId); throw error; }
      finally { trim(); }
    },
  };
}
