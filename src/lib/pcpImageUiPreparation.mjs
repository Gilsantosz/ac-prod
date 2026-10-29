import { imageFileKey, imageReference, MAX_IMAGE_BYTES, MAX_SELECTION_BYTES } from './pcpImageMatching.mjs';

// Draft arrays are immutable snapshots. Weak keys let old drafts and File
// objects disappear together; never key a cache by an unscoped filename.
const rowIndexes = new WeakMap();
const fileSelections = new WeakMap();
const abortError = () => new DOMException('Preparação de arquivos cancelada.', 'AbortError');
const assertActive = signal => { if (signal?.aborted) throw abortError(); };
// Native yielding keeps continuations responsive without accumulating nested
// timer delays. Other browsers retain the cooperative timer fallback.
const defaultYield = () => typeof globalThis.scheduler?.yield === 'function'
  ? globalThis.scheduler.yield()
  : new Promise(resolve => setTimeout(resolve, 0));

function scheduler({ signal, onProgress, yieldTask = defaultYield, batchSize = 250, budgetMs = 8,
  now = () => performance.now() } = {}) {
  const batch = Number.isFinite(batchSize) && batchSize > 0 ? Math.floor(batchSize) : 250;
  const budget = Number.isFinite(budgetMs) && budgetMs > 0 ? budgetMs : 8;
  let sinceYield = 0, lastYield = now(), lastReport = -Infinity, lastPhase, lastCompleted = -1, lastTotal = -1;
  const progress = (phase, completed, total) => {
    assertActive(signal);
    if (!onProgress) return;
    const time = now();
    const changedPhase = phase !== lastPhase;
    const final = completed >= total;
    if ((changedPhase || final || time - lastReport >= 100)
      && (changedPhase || completed !== lastCompleted || total !== lastTotal)) {
      onProgress({ phase, completed, total });
      lastReport = time; lastPhase = phase; lastCompleted = completed; lastTotal = total;
    }
  };
  return {
    progress,
    check: () => assertActive(signal),
    shouldYield() {
      assertActive(signal);
      sinceYield++;
      return sinceYield >= batch || now() - lastYield >= budget;
    },
    async pause() {
      assertActive(signal);
      await yieldTask();
      assertActive(signal);
      sinceYield = 0; lastYield = now();
    },
  };
}

/** Copy FileList by index: browsers need not expose an iterator. No file bytes
 * are opened; the first task boundary allows selection feedback to paint. */
export async function copyPcpUiFiles(arrayLike, options = {}) {
  const length = arrayLike == null ? 0 : Number(arrayLike.length);
  if (!Number.isSafeInteger(length) || length < 0) throw new TypeError('Lista de arquivos inválida.');
  const work = scheduler(options), result = [];
  work.progress('indexing', 0, length);
  await work.pause();
  for (let index = 0; index < length; index++) {
    work.check();
    result.push(arrayLike[index] ?? arrayLike.item?.(index));
    if (work.shouldYield()) { work.progress('indexing', index + 1, length); await work.pause(); }
  }
  work.progress('indexing', length, length); work.check();
  return result;
}

/** Preserve insertion order and the existing path/size/mtime dedupe contract. */
export async function mergePcpUiImages(current, incoming, options = {}) {
  const work = scheduler(options), unique = new Map();
  const total = current.length + incoming.length;
  const key = file => JSON.stringify([file.webkitRelativePath || file.name, file.size, file.lastModified]);
  let completed = 0;
  work.progress('indexing', 0, total);
  await work.pause();
  for (const file of current) {
    work.check(); unique.set(key(file), file); completed++;
    if (work.shouldYield()) { work.progress('indexing', completed, total); await work.pause(); }
  }
  for (const file of incoming) {
    work.check(); const identity = key(file);
    if (!unique.has(identity)) unique.set(identity, file);
    completed++;
    if (work.shouldYield()) { work.progress('indexing', completed, total); await work.pause(); }
  }
  // Array.from(Map.values()) would create another unbounded synchronous walk.
  const result = [];
  for (const file of unique.values()) {
    result.push(file);
    if (work.shouldYield()) await work.pause();
  }
  work.progress('indexing', total, total); work.check();
  return result;
}

/** Same read model as matchPcpImages. Filename/reference work is cooperative;
 * this helper never opens a file, inspects pixels or accesses the database. */
export async function matchPcpImagesCooperatively(rows, files, saved = [], options = {}) {
  const work = scheduler(options);
  const total = rows.length + files.length;
  let completed = 0;
  work.progress('indexing', 0, total);
  await work.pause();
  let indexed = rowIndexes.get(rows);
  if (!indexed) {
    const references = new Map(); let noReference = 0;
    for (const row of rows) {
      work.check();
      const key = imageReference(row);
      if (!key) noReference++;
      else { const group = references.get(key) || []; group.push(row); references.set(key, group); }
      completed++;
      if (work.shouldYield()) { work.progress('indexing', completed, total); await work.pause(); }
    }
    work.check(); indexed = { references, noReference }; rowIndexes.set(rows, indexed);
  } else completed += rows.length;

  let selection = fileSelections.get(files);
  if (!selection) {
    const groups = new Map(), identities = new Map(), rejected = [];
    let bytes = 0;
    for (const file of files) {
      work.check();
      const key = imageFileKey(file.name);
      if (!/\.(BMP|PNG|JPE?G|WEBP)$/.test(key)) rejected.push({ file, reason: 'Formato ignorado' });
      else if (!file.size || file.size > MAX_IMAGE_BYTES) rejected.push({ file, reason: 'Limite de 10 MB por imagem' });
      else {
        bytes += file.size;
        if (bytes > MAX_SELECTION_BYTES || groups.size >= 10000) rejected.push({ file, reason: 'Seleção excede 512 MB ou 10.000 imagens' });
        else {
          let group = groups.get(key);
          if (!group) { group = { files: [], seen: new Set() }; groups.set(key, group); }
          if (!group.seen.has(file)) { group.seen.add(file); group.files.push(file); }
          identities.set(file, key);
        }
      }
      completed++;
      if (work.shouldYield()) { work.progress('indexing', completed, total); await work.pause(); }
    }
    const accepted = [], conflicts = [];
    for (const [key, group] of groups) {
      work.check();
      if (group.files.length > 1) conflicts.push({ key, files: group.files });
      else accepted.push(group.files[0]);
      if (work.shouldYield()) await work.pause();
    }
    work.check(); selection = { accepted, conflicts, rejected, identities }; fileSelections.set(files, selection);
  } else completed += files.length;
  work.progress('indexing', total, total);

  const savedKeys = new Set(), matched = [], unmatched = [], missing = [];
  const matchingTotal = saved.length + selection.accepted.length + indexed.references.size;
  completed = 0;
  work.progress('matching', 0, matchingTotal);
  for (const asset of saved) {
    work.check(); savedKeys.add(asset.file_key); completed++;
    if (work.shouldYield()) { work.progress('matching', completed, matchingTotal); await work.pause(); }
  }
  const available = savedKeys;
  for (const file of selection.accepted) {
    work.check(); const key = selection.identities.get(file);
    if (indexed.references.has(key)) { matched.push({ key, file, rows: indexed.references.get(key) }); available.add(key); }
    else unmatched.push(file);
    completed++;
    if (work.shouldYield()) { work.progress('matching', completed, matchingTotal); await work.pause(); }
  }
  let linkedPieces = 0;
  for (const [key, group] of indexed.references) {
    work.check();
    if (available.has(key)) linkedPieces += group.length;
    else missing.push(key);
    completed++;
    if (work.shouldYield()) { work.progress('matching', completed, matchingTotal); await work.pause(); }
  }
  work.progress('matching', matchingTotal, matchingTotal); work.check();
  return { accepted: selection.accepted, conflicts: selection.conflicts, rejected: selection.rejected,
    matched, unmatched, missing, noReference: indexed.noReference, linkedPieces, references: indexed.references };
}
