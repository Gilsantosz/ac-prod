import { useCallback, useSyncExternalStore } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { createPcpImportSession } from '@/lib/pcpImportSession.mjs';

const sessions = new Map();
let authUserId = null, unloadListening = false;
const beforeUnload = event => {
  if (![...sessions.values()].some(session => session.isRunning())) return;
  event.preventDefault(); event.returnValue = '';
};
function updateUnloadProtection() {
  if (typeof window === 'undefined') return;
  const running = [...sessions.values()].some(session => session.isRunning());
  if (running && !unloadListening) { window.addEventListener('beforeunload', beforeUnload); unloadListening = true; }
  if (!running && unloadListening) { window.removeEventListener('beforeunload', beforeUnload); unloadListening = false; }
}
export function resetPcpImportSessions() {
  for (const session of sessions.values()) session.dispose();
  sessions.clear(); updateUnloadProtection();
}
// Auth is an explicit security boundary, not a route-unmount cancellation.
// This subscription lives with the module, so signing out outside PCP clears Files too.
supabase.auth.onAuthStateChange?.((event, authSession) => {
  const nextUserId = authSession?.user?.id || null;
  if (event === 'SIGNED_OUT' || (authUserId && nextUserId && authUserId !== nextUserId)) resetPcpImportSessions();
  authUserId = nextUserId;
});
export function getPcpImportSession() {
  const context = sectorRuntime.snapshot?.().context;
  const key = JSON.stringify([context?.accountId || authUserId || 'legacy-session', context?.id || 'legacy-workspace']);
  if (!sessions.has(key)) {
    const session = createPcpImportSession();
    sessions.set(key, session);
    session.subscribe(updateUnloadProtection);
  }
  return sessions.get(key);
}
export function usePcpImportSession() {
  const session = getPcpImportSession();
  useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  return session;
}
export function usePcpImportField(key, initialValue) {
  const session = getPcpImportSession();
  session.ensure(key, initialValue);
  const getValue = useCallback(() => session.getSnapshot()[key], [session, key]);
  const value = useSyncExternalStore(session.subscribe, getValue, getValue);
  const setValue = useCallback(next => session.set(key, next), [session, key]);
  return [value, setValue];
}
export function beginPcpTask(session, kind) {
  const captured = sectorRuntime.snapshot?.();
  const guard = sectorRuntime.beginLocalWrite();
  try {
    return session.begin(kind, () => {
      const current = sectorRuntime.snapshot?.();
      if (captured && (current?.generation !== captured.generation || current?.context?.id !== captured.context?.id || current?.context?.accountId !== captured.context?.accountId || current?.frozen)) {
        throw Object.assign(new Error('O setor ou a sessão mudou. As etapas já gravadas foram preservadas.'), { code: 'PCP_IMPORT_CONTEXT_CHANGED' });
      }
    }, () => guard.finish());
  } catch (error) { guard.finish(); throw error; }
}
