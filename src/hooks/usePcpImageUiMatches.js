import { useEffect, useState } from 'react';
import { matchPcpImagesCooperatively } from '@/lib/pcpImageUiPreparation.mjs';

const EMPTY = Object.freeze({ accepted: [], conflicts: [], rejected: [], matched: [], unmatched: [], missing: [], noReference: 0, linkedPieces: 0, references: new Map() });

/** A projection belongs to these exact immutable draft arrays and workspace. */
export function usePcpImageUiMatches(rows, images, saved, { enabled = true, scopeKey = '' } = {}) {
  const [snapshot, setSnapshot] = useState(null);
  const current = snapshot?.rows === rows && snapshot?.images === images && snapshot?.saved === saved && snapshot?.scopeKey === scopeKey;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const inputs = { rows, images, saved, scopeKey };
    const start = performance.now();
    setSnapshot({ ...inputs, settled: false, value: null, error: '', progress: { phase: 'matching', completed: 0, total: rows.length + images.length } });
    matchPcpImagesCooperatively(rows, images, saved, {
      signal: controller.signal,
      onProgress: progress => {
        if (controller.signal.aborted) return;
        setSnapshot(previous => previous?.rows === rows && previous?.images === images && previous?.saved === saved && previous?.scopeKey === scopeKey
          ? { ...previous, progress } : previous);
      },
    }).then(value => {
      if (!controller.signal.aborted) setSnapshot({ ...inputs, settled: true, value, error: '', durationMs: performance.now() - start });
    }, error => {
      if (!controller.signal.aborted) setSnapshot({ ...inputs, settled: true, value: null, error: error.message || 'Não foi possível conferir os nomes das imagens.' });
    });
    return () => controller.abort();
  }, [rows, images, saved, enabled, scopeKey]);
  return {
    rows, images, saved, scopeKey,
    matches: enabled && current && snapshot.value || EMPTY,
    ready: Boolean(enabled && current && snapshot.settled && !snapshot.error),
    matching: Boolean(enabled && (!current || !snapshot.settled)),
    progress: enabled && current ? snapshot.progress : null,
    error: enabled && current ? snapshot.error : '',
    durationMs: enabled && current ? snapshot.durationMs : null,
  };
}
