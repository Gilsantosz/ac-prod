import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { supabase } from '@/lib/supabaseClient';
import { runtimeEnvironment } from '@/lib/runtimeEnvironment';
import { recordAiRequest } from './aiAuditService';
import { answerConsultationQuestion } from './aiConsultationSearchService';
import { routeToAgent } from '../../../shared/consultationSearchIntent.mjs';
import { sanitizeChatCharts } from './chatCharts';

export const COPILOT_ORIGIN = 'https://ac-prod2.gilsantos-pereira.workers.dev';
function endpoint(path) {
  // Fixed trusted origin, also explicitly allowed in index.html's CSP.
  const ownCloud = typeof window !== 'undefined' && [COPILOT_ORIGIN, 'https://leoflow.net'].includes(window.location.origin);
  return `${ownCloud ? '' : COPILOT_ORIGIN}/api/copilot/${path}`;
}
function abortable(promise, signal) {
  if (signal.aborted) return Promise.reject(new DOMException('Consulta cancelada.', 'AbortError'));
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('Consulta cancelada.', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
async function request(path, { payload, signal } = {}) {
  if (runtimeEnvironment.isTest) throw new Error('A IA de produção não recebe sessões nem dados do ambiente de teste isolado.');
  const timeout = new AbortController();
  const abort = () => timeout.abort();
  if (signal?.aborted) timeout.abort();
  signal?.addEventListener('abort', abort, { once: true });
  // Includes SDK session lookup: a stalled auth lock must not leave the UI
  // permanently displaying "Verificando conexão" before fetch even starts.
  const timer = setTimeout(abort, payload ? 60000 : 12000);
  let cspBlocked = false;
  const policyViolation = (event) => {
    if (event.effectiveDirective !== 'connect-src') return;
    try { if (new URL(event.blockedURI).origin === COPILOT_ORIGIN) cspBlocked = true; } catch { /* unrelated violation */ }
  };
  const documentTarget = typeof document === 'undefined' ? null : document;
  documentTarget?.addEventListener('securitypolicyviolation', policyViolation);
  try {
    const { data, error } = await abortable(supabase.auth.getSession(), timeout.signal);
    if (error || !data?.session?.access_token) throw new Error('Entre novamente para usar a IA.');
    const response = await fetch(endpoint(path), {
      method: payload ? 'POST' : 'GET', signal: timeout.signal, credentials: 'omit', cache: 'no-store',
      headers: { Authorization: `Bearer ${data.session.access_token}`, apikey: runtimeEnvironment.supabaseAnonKey, 'Content-Type': 'application/json' },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('O motor conversacional ainda não está disponível nesta publicação. Atualize a página ou use Comandos e relatórios.');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'A IA não respondeu. Tente novamente.');
    return result;
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
    if (cspBlocked) throw new Error('A política de segurança desta versão bloqueou a conexão com a IA. Atualize a página para carregar a correção; não desative a segurança do navegador.');
    if (timeout.signal.aborted || error.name === 'AbortError') throw new Error(payload
      ? 'A consulta excedeu o tempo de resposta. Tente uma pergunta mais específica.'
      : 'Não foi possível confirmar a conexão em 12 segundos. Verifique sua sessão e use Verificar conexão para tentar novamente.');
    if (error instanceof TypeError) throw new Error('Não foi possível conectar à IA. Verifique a internet, atualize a página e tente novamente.');
    throw error;
  } finally {
    clearTimeout(timer); signal?.removeEventListener('abort', abort);
    documentTarget?.removeEventListener('securitypolicyviolation', policyViolation);
  }
}
export const getConversationStatus = (signal) => request('status', { signal });
export async function askConversation(question, { user, history = [], includeData = false, sectorId = '', cell = '', days = 7, webSearch = false, signal, queryClient } = {}) {
  const workspace = getWorkspaceContext();
  if (workspace) sectorId = workspace.id;
  // Com setor aberto, só códigos, cumprimentos e navegação ficam no atalho local;
  // o resto vai ao agente do Worker, que consulta e cruza os dados do sistema.
  if (!webSearch && (!sectorId || !routeToAgent(question, history))) {
    const consultation = await answerConsultationQuestion(question, { user, history, includeData, signal, queryClient });
    if (consultation) {
      if (workspace && getWorkspaceContext() !== workspace) throw workspaceError();
      if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
      return { ...consultation, generatedAt: new Date().toISOString(), webUsed: false, sources: [] };
    }
  }
  const started = performance.now();
  const answer = await request('chat', { payload: { question,
    history: webSearch ? [] : history.slice(-10).map(({ role, content }) => ({ role, content: content.slice(0, 1200) })),
    includeData, sectorId: webSearch ? '' : sectorId, cell: webSearch ? '' : cell, days, webSearch }, signal });
  if (workspace && getWorkspaceContext() !== workspace) throw workspaceError();
  if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
  // Gráficos do agente: só dados agregados válidos chegam à tela.
  answer.charts = sanitizeChatCharts(answer.charts);
  const auditController = new AbortController();
  const stopAudit = () => auditController.abort();
  signal?.addEventListener('abort', stopAudit, { once: true });
  const auditTimer = setTimeout(stopAudit, 3000);
  try {
    const audit = await abortable(recordAiRequest({ user, requestType: 'question', prompt: question, intent: webSearch ? 'conversation_web' : 'conversation_advisory',
      filters: { sectorId: webSearch ? '' : sectorId, cell: webSearch ? '' : cell, days, includeData }, responseSummary: answer.content.slice(0, 1600),
      sourceTables: Object.keys(answer.snapshot?.coverage || {}), durationMs: Math.round(performance.now() - started) }), auditController.signal);
    if (!audit?.persisted) answer.auditWarning = 'A resposta foi gerada, mas a auditoria não confirmou o salvamento.';
  } catch { answer.auditWarning = 'A resposta foi gerada, mas o registro de auditoria não foi confirmado.'; }
  finally { clearTimeout(auditTimer); signal?.removeEventListener('abort', stopAudit); }
  if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
  return answer;
}

