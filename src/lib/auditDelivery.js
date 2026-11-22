import { supabase } from './supabaseClient';
import { getWorkspaceContext, WORKSPACE_HEADER_PREFIX } from './sectorWorkspaceRuntime.mjs';
import { runtimeEnvironment } from './runtimeEnvironment';

const PREFIX = `leoflow-audit-v1:${runtimeEnvironment.projectRef}:`;
const memory = new Map();
const listeners = new Set();
let identity = null, freshLogin = false, running = null, sessionId = null;
let state = { pending: 0, error: '', volatile: false };
const tabId = (() => {
  try { const saved = sessionStorage.getItem(`${PREFIX}tab`); if (saved) return saved; } catch { /* isolated tab */ }
  const id = crypto.randomUUID();
  try { sessionStorage.setItem(`${PREFIX}tab`, id); } catch { /* memory tab */ }
  return id;
})();
export const subscribeAuditDelivery = listener => { listeners.add(listener); return () => listeners.delete(listener); };
export const getAuditDeliveryState = () => state;
function notify(patch = {}) { state = { ...state, ...patch }; for (const listener of listeners) listener(); }
export function setAuditIdentity(user, isFresh = false, session = null) {
  identity = user; freshLogin = user ? freshLogin || isFresh : false;
  if (!user) { sessionId = null; notify({ pending: 0, error: '', volatile: false }); return; }
  if (session?.access_token) {
    try { sessionId = JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).session_id || null; } catch { sessionId = null; }
  }
}
export function consumeAuditLogin() { const value = freshLogin; freshLogin = false; return value; }

// Audit must never copy credentials, including nested before/after payloads.
export function sanitizeAuditValue(value) {
  if (Array.isArray(value)) return value.map(sanitizeAuditValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !/password|senha|token|secret|authorization|cookie|api.?key|^key$/i.test(key))
    .map(([key, item]) => [key, sanitizeAuditValue(item)]));
}
function pending(userId, sectorId) {
  const rows = new Map(memory);
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(PREFIX)) continue;
      try { const row = JSON.parse(localStorage.getItem(key)); if (row?.event?.id) rows.set(key, row); } catch { /* unrelated malformed item */ }
    }
  } catch { /* memory fallback is reported */ }
  return [...rows.entries()].filter(([, row]) => row.userId === userId && row.sectorId === sectorId).sort((a,b) => a[1].event.created_at.localeCompare(b[1].event.created_at));
}
function enqueue(event, user, scope) {
  const row = { userId: user.id, sectorId: scope.id, event };
  const key = PREFIX + event.id;
  memory.set(key, row);
  try { localStorage.setItem(key, JSON.stringify(row)); }
  catch { notify({ volatile: true, error: 'O navegador não permitiu guardar a pendência. Mantenha esta página aberta até a confirmação.' }); }
  notify({ pending: pending(user.id, scope.id).length });
  return row;
}
function acknowledge(key) { memory.delete(key); try { localStorage.removeItem(key); } catch { /* retry remains idempotent */ } }
function makeEvent(action, values = {}) {
  return { ...sanitizeAuditValue(values), id: crypto.randomUUID(), tab_id: tabId, session_id: sessionId, action,
    page: values.page || (typeof window === 'undefined' ? null : window.location.pathname),
    user_agent: typeof navigator === 'undefined' ? null : navigator.userAgent, created_at: new Date().toISOString() };
}
async function send(event) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const { data, error, status } = await supabase.rpc('record_client_activity_v1', { p_event: event }).abortSignal(controller.signal);
    if (error) throw Object.assign(error, { responseStatus: status });
    if (data?.id !== event.id || data?.confirmed !== true) throw new Error('O servidor não confirmou a gravação do registro.');
  } finally { clearTimeout(timer); }
}
export async function flushAuditQueue(user = identity) {
  const scope = getWorkspaceContext();
  if (!user?.id || !scope?.id || scope.accountId !== user.id) return false;
  if (running) return running;
  running = (async () => {
    await Promise.resolve(); // assign the in-flight promise even for an empty queue
    try {
      let rejected = '';
      for (const [key, row] of pending(user.id, scope.id)) {
        if (identity?.id !== user.id || getWorkspaceContext() !== scope) return false;
        try { await send(row.event); acknowledge(key); }
        catch (error) {
          // Retain a rejected event without preventing later valid activity from
          // being recorded. Connection/auth failures stop the batch for a retry.
          if (![400, 413, 422].includes(error.responseStatus)) throw error;
          rejected = error.message || 'Um registro ainda não foi confirmado pelo servidor.';
        }
      }
      const remaining = pending(user.id, scope.id).length;
      if (identity?.id === user.id && getWorkspaceContext() === scope) notify({ pending: remaining, error: rejected, ...(remaining ? {} : { volatile: false }) });
      return remaining === 0;
    } catch (error) {
      if (identity?.id === user.id && getWorkspaceContext() === scope) notify({ pending: pending(user.id, scope.id).length, error: error?.message || 'Sem confirmação do servidor.' });
      return false;
    } finally { running = null; }
  })();
  return running;
}
export async function recordAuditEvent(action, values = {}, user = identity) {
  const scope = getWorkspaceContext();
  if (!user?.id || !scope?.id || scope.accountId !== user.id) {
    notify({ error: 'Não foi possível identificar a conta e o setor para registrar esta atividade.' });
    return { confirmed: false };
  }
  const event = makeEvent(action, values);
  enqueue(event, user, scope);
  await flushAuditQueue(user);
  return { id: event.id, confirmed: !pending(user.id, scope.id).some(([, row]) => row.event.id === event.id) };
}
export async function recordPresence(user, page, lastActivity) {
  if (!user?.id || getWorkspaceContext()?.accountId !== user.id) return;
  try { await send(makeEvent('presence', { page, last_activity_at: lastActivity ? new Date(lastActivity).toISOString() : null })); }
  catch (error) { notify({ error: error?.message || 'Não foi possível confirmar a sessão.' }); }
}

// Capture the token only in memory before local logout. Revoke it after this
// bounded request; an offline failure keeps a credential-free queued event.
export async function recordAuditLogout(user, accessToken, reason) {
  const scope = getWorkspaceContext();
  if (!user?.id || !accessToken || !scope?.id || scope.accountId !== user.id) return;
  const event = makeEvent('logout', { entity: 'session', metadata: { reason } });
  enqueue(event, user, scope);
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(`${runtimeEnvironment.supabaseUrl}/rest/v1/rpc/record_client_activity_v1`, {
      method: 'POST', headers: { apikey: runtimeEnvironment.supabaseAnonKey, Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json', 'x-client-info': WORKSPACE_HEADER_PREFIX + scope.id },
      body: JSON.stringify({ p_event: event }), signal: controller.signal, keepalive: true,
    });
    const data = await response.json();
    if (!response.ok || data?.id !== event.id || !data.confirmed) throw new Error('Saída pendente de confirmação.');
    acknowledge(PREFIX + event.id);
  } catch (error) { notify({ error: error.message }); }
  finally { clearTimeout(timer); }
}
