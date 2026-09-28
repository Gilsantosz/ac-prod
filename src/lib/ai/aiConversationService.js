import { supabase } from '@/lib/supabaseClient';
import { runtimeEnvironment } from '@/lib/runtimeEnvironment';
import { recordAiRequest } from './aiAuditService';

const CLOUD_ORIGIN = 'https://ac-prod2.gilsantos-pereira.workers.dev';
function endpoint(path) {
  // Never forward a session token to a URL supplied by the question or local storage.
  const ownCloud = typeof window !== 'undefined' && window.location.origin === CLOUD_ORIGIN;
  return `${ownCloud ? '' : CLOUD_ORIGIN}/api/copilot/${path}`;
}
async function request(path, { payload, signal } = {}) {
  if (runtimeEnvironment.isTest) throw new Error('A IA de produção não recebe sessões nem dados do ambiente de teste isolado.');
  const { data, error } = await supabase.auth.getSession();
  if (error || !data?.session?.access_token) throw new Error('Entre novamente para usar a IA.');
  const timeout = new AbortController();
  const abort = () => timeout.abort();
  if (signal?.aborted) timeout.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, 60000);
  try {
    const response = await fetch(endpoint(path), {
      method: payload ? 'POST' : 'GET', signal: timeout.signal, credentials: 'omit', cache: 'no-store',
      headers: { Authorization: `Bearer ${data.session.access_token}`, apikey: runtimeEnvironment.supabaseAnonKey, 'Content-Type': 'application/json' },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('O motor conversacional ainda não está disponível nesta publicação. Use Comandos e relatórios.');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'A IA não respondeu. Tente novamente.');
    return result;
  } catch (error) {
    if (error.name === 'AbortError' && !signal?.aborted) throw new Error('A consulta excedeu o tempo de resposta. Tente uma pergunta mais específica.');
    throw error;
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', abort);
  }
}
export const getConversationStatus = (signal) => request('status', { signal });
export async function askConversation(question, { user, history = [], includeData = false, sectorId = '', cell = '', days = 7, webSearch = false, signal } = {}) {
  const started = performance.now();
  const answer = await request('chat', { payload: { question, history: history.slice(-10).map(({ role, content }) => ({ role, content: content.slice(0, 1200) })), includeData, sectorId, cell, days, webSearch }, signal });
  if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
  try {
    const audit = await recordAiRequest({ user, requestType: 'question', prompt: question, intent: webSearch ? 'conversation_web' : 'conversation_advisory',
      filters: { sectorId, cell, days, includeData }, responseSummary: answer.content.slice(0, 1600),
      sourceTables: Object.keys(answer.snapshot?.coverage || {}), durationMs: Math.round(performance.now() - started) });
    if (!audit?.persisted) answer.auditWarning = 'A resposta foi gerada, mas a auditoria não confirmou o salvamento.';
  } catch { answer.auditWarning = 'A resposta foi gerada, mas o registro de auditoria não foi confirmado.'; }
  return answer;
}
