import { useCallback, useEffect, useRef, useState } from 'react';
import { getPieceTraceability } from '@/lib/collectionService';
import { createCollectionTraceabilityCoalescer } from '@/lib/collectionTraceabilityCoalescer';

export function useCollectionPieceTraceability({ piece, selectionIntent, refreshSignal, scope }) {
  const target = piece?.id || piece?.piece_uid || null;
  const key = target ? JSON.stringify([scope, target]) : null;
  const currentRef = useRef(null); currentRef.current = target ? { target, key } : null;
  const schedulerRef = useRef(null), previousRefreshRef = useRef(refreshSignal);
  const skipNextRefreshRef = useRef(false);
  // `piece` é o cadastro da peça que veio junto com as leituras (medidas, material).
  const [snapshot, setSnapshot] = useState({ key: null, readings: [], piece: null });
  const [loadingKey, setLoadingKey] = useState(null);
  const scheduler = useCallback(() => {
    if (!schedulerRef.current) schedulerRef.current = createCollectionTraceabilityCoalescer({
      load: (request, options) => getPieceTraceability(request.target, {
        ...options, automaticReadingsOnly: request.automaticReadingsOnly === true,
      }),
      onSelection: request => setLoadingKey(request.key),
      onResult: (result, request) => { setSnapshot({ key: request.key, readings: result.readings || [], piece: result.piece || null }); setLoadingKey(null); },
      onError: (error) => { setLoadingKey(null); console.error(error); },
    });
    return schedulerRef.current;
  }, []);
  useEffect(() => {
    return () => { schedulerRef.current?.stop(); schedulerRef.current = null; };
  }, [scope]);
  useEffect(() => {
    const request = currentRef.current;
    if (!request) { scheduler().clear(); setSnapshot({ key: null, readings: [], piece: null }); setLoadingKey(null); return; }
    if (selectionIntent?.kind === 'manual') scheduler().requestImmediate({ ...request, automaticReadingsOnly: false });
    else scheduler().requestAutomatic({ ...request, automaticReadingsOnly: true });
  }, [key, selectionIntent, scheduler]);
  useEffect(() => {
    if (previousRefreshRef.current === refreshSignal) return;
    previousRefreshRef.current = refreshSignal;
    if (skipNextRefreshRef.current) { skipNextRefreshRef.current = false; return; }
    if (currentRef.current) scheduler().requestAutomatic({ ...currentRef.current, automaticReadingsOnly: true });
  }, [refreshSignal, scheduler]);
  const refresh = useCallback(({ refreshSignalWillChange = false } = {}) => {
    skipNextRefreshRef.current = refreshSignalWillChange;
    if (currentRef.current) scheduler().requestImmediate({ ...currentRef.current, automaticReadingsOnly: false });
  }, [scheduler]);
  const installReadings = useCallback((canonicalPiece, readings) => {
    scheduler().clear(); setLoadingKey(null);
    const canonicalTarget = canonicalPiece?.id || canonicalPiece?.piece_uid;
    if (canonicalTarget) setSnapshot({ key: JSON.stringify([scope, canonicalTarget]), readings, piece: canonicalPiece });
  }, [scope, scheduler]);
  const clear = useCallback(() => { scheduler().clear(); setSnapshot({ key: null, readings: [], piece: null }); setLoadingKey(null); }, [scheduler]);
  return { events: snapshot.key === key ? snapshot.readings : [], canonicalPiece: snapshot.key === key ? snapshot.piece : null, loading: Boolean(key && loadingKey === key), refresh, installReadings, clear };
}
