/**
 * AC.Prod MES — Serviço de Sessão Operacional V2
 *
 * Gerencia o login operacional com sessão opaca no servidor e token temporário.
 * Respeita a LEI 01 (Isolamento de Segurança Smith) e as diretrizes do prompt.
 */

import { supabase } from '@/lib/supabaseClient';
import { projectScopedStorageKey } from '@/lib/runtimeEnvironment';

const SESSION_KEY = projectScopedStorageKey('acprod_operator_session');
// Operador que saiu da Coleta para ver outra tela: fica guardado à parte, e as
// demais páginas continuam se comportando como se não houvesse operador.
const SUSPENDED_KEY = projectScopedStorageKey('acprod_operator_session_away');
export const OPERATOR_CONTEXT_TIMEOUT_MS = 15_000;

// Fallback em memória quando sessionStorage está bloqueado
let _memorySession = null;
let _memoryDeviceId = null;
let _memorySuspended = null;
let _suspendedTimer = null;
let _sessionGeneration = 0;
let _contextRevision = 0;
// As RPCs alteram a mesma linha no servidor. Ignorar uma resposta antiga no
// navegador não impede que sua gravação chegue por último ao PostgreSQL.
const _contextQueues = new Map();

function persistOperatorSession(session) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    _memorySession = null;
  } catch (_) { _memorySession = session; }
}

function sessionWasCancelled() {
  const error = new Error('A sessão foi encerrada ou alterada. Faça o login novamente.');
  error.code = 'OPERATOR_SESSION_SUPERSEDED';
  return error;
}

export function isOperatorSessionSupersededError(error) {
  return error?.code === 'OPERATOR_SESSION_SUPERSEDED';
}

/** O posto confirmado pertence à sessão que receberá também os reenvios offline. */
export function getConfirmedOperatorContext(session) {
  if (session?.purpose === 'replacement' || !session?.session_id || session.context_session_id !== session.session_id
    || !session.selected_cell_id || !session.selected_machine_id) return null;
  return {
    cellId: session.selected_cell_id,
    machineId: session.selected_machine_id,
    cellName: session.selected_cell_name || session.selected_cell_id,
    machineName: session.selected_machine_name || session.selected_machine_id,
  };
}

function generateDeviceUuid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'));
  return [
    hex.slice(0, 4).join(''),
    hex.slice(4, 6).join(''),
    hex.slice(6, 8).join(''),
    hex.slice(8, 10).join(''),
    hex.slice(10, 16).join(''),
  ].join('-');
}

/**
 * Obtém ou gera um ID de dispositivo persistente para fins de auditoria e rate limit.
 */
export function getDeviceId() {
  try {
    let devId = localStorage.getItem('acprod_device_id');
    if (!devId) {
      devId = generateDeviceUuid();
      localStorage.setItem('acprod_device_id', devId);
    }
    return devId;
  } catch (_) {
    if (!_memoryDeviceId) {
      _memoryDeviceId = generateDeviceUuid();
    }
    return _memoryDeviceId;
  }
}

export function notifySessionChange() {
  try {
    window.dispatchEvent(new CustomEvent('operator-session-changed'));
  } catch (_) { /* ignore */ }
}

/**
 * Autentica o operador via RPC seguro `operator_login_v2` e cria sessão no servidor.
 */
export async function loginOperator(loginName, registration, { purpose = 'production', teammates = [] } = {}) {
  if (!loginName?.trim()) throw new Error('Informe o nome de login do operador.');
  if (!registration?.trim()) throw new Error('Informe a matrícula.');
  if (!Array.isArray(teammates) || teammates.length > 19 || (purpose !== 'production' && teammates.length)) throw new Error('Equipe inválida para esta sessão.');
  if (teammates.some(m => !m?.login_name?.trim() || !m?.registration?.trim())) throw new Error('Informe nome/login e matrícula dos colaboradores adicionais.');

  const deviceId = getDeviceId();
  const generation = ++_sessionGeneration;

  const rpcName = purpose === 'replacement'
    ? 'replacement_operator_login_v2'
    : teammates.length ? 'operator_team_login_v1' : 'operator_login_v2';

  const { data, error } = await supabase.rpc(rpcName, {
    p_login_name: loginName.trim(),
    p_registration: registration.trim(),
    p_device_id: deviceId,
    ...(purpose === 'production' && teammates.length ? { p_members: teammates.map(({ login_name, registration }) => ({ login_name: login_name.trim(), registration: registration.trim() })) } : {}),
  });

  if (error) {
    // P0001 é uma recusa de regra do banco (ex.: operador em equipe em uso em outro posto): a
    // mensagem já explica o que fazer e não é falha de conexão.
    throw new Error(error.code === 'P0001' ? error.message : `Falha ao conectar: ${error.message}`);
  }

  if (!data?.success) {
    throw new Error(data?.error || 'Operador não encontrado ou credenciais inválidas.');
  }

  const { session_id, session_token, expires_at, operator } = data;
  if (generation !== _sessionGeneration) {
    // Uma resposta tardia não pode restaurar um operador após sair da tela.
    void Promise.resolve(supabase.rpc('logout_operator_session', {
      p_session_token: session_token,
    })).catch(() => {});
    throw sessionWasCancelled();
  }

  const session = {
    id: operator.id,
    name: operator.name,
    login_name: operator.login_name,
    registration: operator.registration_masked, // Matrícula já vem mascarada do servidor
    primary_cell: operator.primary_cell_id || null,
    primary_machine: operator.primary_machine_id || null,
    cells: operator.cells || [],
    machines: operator.machines || [],
    shift: operator.shift || null,
    token: session_token,
    session_id: session_id,
    expires_at: new Date(expires_at).getTime(),
    logged_at: new Date().toISOString(),
    purpose: data.scope || purpose,
    device_id: deviceId,
    ...(data.team ? { team: data.team } : {}),
  };

  persistOperatorSession(session);

  notifySessionChange();
  return session;
}

/**
 * Define o contexto operacional de posto (célula e máquina) na sessão atual.
 */
export async function setOperatorSessionContext(cellId, machineId = null, stationName = 'Coletor Chão de Fábrica') {
  const session = getOperatorSession();
  if (!session?.token) throw new Error('Nenhuma sessão ativa encontrada.');
  const confirmedContext = getConfirmedOperatorContext(session);
  if (confirmedContext && (confirmedContext.cellId !== cellId || confirmedContext.machineId !== machineId)) {
    const error = new Error('Posto fixo nesta sessão. Para mudar, use Trocar Operador.');
    error.code = 'OPERATOR_SESSION_CONTEXT_LOCKED';
    throw error;
  }
  const generation = _sessionGeneration;
  const revision = ++_contextRevision;

  persistOperatorSession({ ...session, context_pending: true });
  notifySessionChange();

  const previous = _contextQueues.get(session.token) || Promise.resolve();
  const operation = previous.catch(() => {}).then(async () => {
    const isCurrent = () => generation === _sessionGeneration
      && revision === _contextRevision
      && getOperatorSession()?.token === session.token;
    // Uma seleção substituída antes de iniciar não precisa chegar ao banco.
    if (!isCurrent()) throw sessionWasCancelled();

    const controller = new AbortController();
    let timeout;
    let response;
    try {
      // O prazo inclui a espera interna do cliente por autenticação. Abortar
      // a rede e rejeitar a espera libera a fila mesmo se o transporte parar.
      const deadline = new Promise((_, reject) => {
        timeout = setTimeout(() => {
          const error = new Error('A confirmação do posto demorou demais. Verifique a conexão e tente novamente.');
          error.code = 'OPERATOR_SESSION_CONTEXT_TIMEOUT';
          reject(error);
          controller.abort();
        }, OPERATOR_CONTEXT_TIMEOUT_MS);
      });
      const request = supabase.rpc(session.team?.id ? 'set_collection_team_context_v1' : 'set_operator_session_context', {
        p_session_token: session.token,
        p_cell_id: cellId,
        p_machine_id: machineId,
        p_station_name: stationName,
      }).abortSignal(controller.signal);
      response = await Promise.race([request, deadline]);
    } finally {
      clearTimeout(timeout);
    }

    if (!isCurrent()) throw sessionWasCancelled();
    const { data, error } = response;
    if (error) throw error;
    if (!data?.success) throw new Error(data?.error || 'Falha ao definir posto operacional.');
    if (session.team?.id && (data.team?.id !== session.team.id || !Array.isArray(data.team?.members))) throw new Error('Não foi possível confirmar os participantes da equipe.');

    const current = getOperatorSession();
    const cellObj = (current.cells || []).find(c => c.id === cellId);
    const machObj = (current.machines || []).find(m => m.id === machineId);
    const updatedSession = {
      ...current,
      selected_cell_id: cellId,
      selected_cell_name: data.cell_name || cellObj?.name || 'Célula',
      selected_machine_id: machineId,
      selected_machine_name: data.machine_name || machObj?.name || null,
      selected_station_name: stationName,
      context_session_id: current.session_id,
      context_pending: false,
      ...(data.team ? { team: data.team } : {}),
    };

    persistOperatorSession(updatedSession);
    notifySessionChange();
    return updatedSession;
  });

  _contextQueues.set(session.token, operation);
  try {
    return await operation;
  } finally {
    if (_contextQueues.get(session.token) === operation) _contextQueues.delete(session.token);
  }
}

/**
 * Envia batimento de batida (heartbeat) para estender a validade da sessão no Supabase.
 */
export async function heartbeatOperatorSession() {
  const session = getOperatorSession();
  if (!session?.token) return;
  const generation = _sessionGeneration;

  const { data, error } = await supabase.rpc(session.team?.id ? 'heartbeat_collection_team_v1' : 'heartbeat_operator_session', {
    p_session_token: session.token
  });

  if (error) {
    console.error('[operatorSession] Falha no heartbeat:', error);
    return;
  }

  const current = getOperatorSession();
  if (generation !== _sessionGeneration || current?.token !== session.token) return;

  if (data?.success) {
    const renewed = {
      ...current,
      expires_at: data.expires_at
        ? new Date(data.expires_at).getTime()
        : Date.now() + 8 * 60 * 60 * 1000
    };
    persistOperatorSession(renewed);
  } else {
    // Sessão expirada/revogada no banco
    clearOperatorSession();
  }
}

/**
 * Retorna a sessão operacional ativa se for válida.
 */
export function getOperatorSession() {
  if (_memorySession && _memorySession.expires_at > Date.now()) return _memorySession;
  if (_memorySession) { _sessionGeneration += 1; _memorySession = null; notifySessionChange(); return null; }

  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (!session?.expires_at || session.expires_at < Date.now()) {
      sessionStorage.removeItem(SESSION_KEY);
      _sessionGeneration += 1;
      notifySessionChange();
      return null;
    }
    return session;
  } catch (_) {
    return null;
  }
}

export function isOperatorLoggedIn() {
  return getOperatorSession() !== null;
}

function notifyServerLogout(token) {
  return Promise.resolve(supabase.rpc('logout_operator_session', { p_session_token: token }))
    .catch(error => console.warn('Erro ao notificar logout no servidor:', error));
}

function readSuspended() {
  if (_memorySuspended) return _memorySuspended;
  try {
    const saved = JSON.parse(sessionStorage.getItem(SUSPENDED_KEY));
    return saved?.session?.token && Number.isFinite(saved.resume_until) ? saved : null;
  } catch (_) { return null; }
}

function forgetSuspended() {
  clearTimeout(_suspendedTimer);
  _suspendedTimer = null;
  _memorySuspended = null;
  try { sessionStorage.removeItem(SUSPENDED_KEY); } catch (_) { /* ignore */ }
}

/** Encerra de vez o operador que estava fora da Coleta. */
export async function discardSuspendedOperatorSession({ notifyServer = true, notify = true } = {}) {
  const saved = readSuspended();
  if (!saved) return;
  forgetSuspended();
  if (notify) notifySessionChange();
  if (notifyServer) await notifyServerLogout(saved.session.token);
}

/** Recoloca o relógio do prazo de volta; chamado também depois de recarregar a página. */
export function watchSuspendedOperatorSession() {
  clearTimeout(_suspendedTimer);
  _suspendedTimer = null;
  const saved = readSuspended();
  if (!saved) return;
  const remaining = saved.resume_until - Date.now();
  if (remaining <= 0) { void discardSuspendedOperatorSession(); return; }
  _suspendedTimer = setTimeout(watchSuspendedOperatorSession, Math.min(remaining, 60_000));
}

/** Operador que pode voltar à Coleta sem novo login, ou null. */
export function getSuspendedOperatorSession() {
  const saved = readSuspended();
  return saved && saved.resume_until > Date.now() ? saved : null;
}

/**
 * Saiu da Coleta para outra tela. Com prazo, o operador fica guardado e volta ao
 * mesmo posto; com 0, a sessão termina na hora.
 */
export function suspendOperatorSession(minutes) {
  const session = getOperatorSession();
  if (!session?.token) return Promise.resolve();
  const allowed = Number.isInteger(minutes) && minutes > 0 && session.purpose !== 'replacement';
  if (!allowed) return clearOperatorSession();
  const now = Date.now();
  const saved = { session, left_at: now, resume_until: Math.min(now + minutes * 60_000, session.expires_at) };
  _sessionGeneration += 1;
  try { sessionStorage.removeItem(SESSION_KEY); } catch (_) { /* ignore */ }
  _memorySession = null;
  try {
    sessionStorage.setItem(SUSPENDED_KEY, JSON.stringify(saved));
    _memorySuspended = null;
  } catch (_) { _memorySuspended = saved; }
  watchSuspendedOperatorSession();
  notifySessionChange();
  return Promise.resolve();
}

/**
 * Voltou à Coleta dentro do prazo: retoma o operador e confere a sessão no servidor.
 * `notify: false` serve ao primeiro render, que não pode avisar outros componentes.
 */
export function resumeOperatorSession({ notify = true } = {}) {
  const saved = readSuspended();
  if (!saved) return null;
  // Outro operador entrou enquanto isso: o servidor já encerrou o anterior.
  if (getOperatorSession() || saved.resume_until <= Date.now()) {
    void discardSuspendedOperatorSession({ notify });
    return null;
  }
  forgetSuspended();
  _sessionGeneration += 1; // um login pela metade em outra tela não pode tomar o lugar de quem voltou
  persistOperatorSession(saved.session);
  if (notify) notifySessionChange();
  void heartbeatOperatorSession();
  return saved.session;
}

/**
 * Limpa a sessão localmente e notifica o encerramento ao servidor.
 * `keepSuspended` preserva o operador que saiu da Coleta por alguns minutos.
 */
export async function clearOperatorSession({ notifyServer = true, keepSuspended = false } = {}) {
  const session = getOperatorSession();
  const suspendedLogout = keepSuspended ? null : discardSuspendedOperatorSession({ notifyServer });
  _sessionGeneration += 1;
  try { sessionStorage.removeItem(SESSION_KEY); } catch (_) { /* ignore */ }
  _memorySession = null;
  notifySessionChange();

  if (notifyServer && session?.token) {
    try {
      await supabase.rpc('logout_operator_session', {
        p_session_token: session.token
      });
    } catch (e) {
      console.warn('Erro ao notificar logout no servidor:', e);
    }
  }
  await suspendedLogout;
}

/**
 * Saiu de uma tela que pede identificação a cada entrada: encerra quem se identificou
 * nela e cancela o login pela metade, sem tocar em quem a Coleta guarda ou já retomou
 * (a tela nova retoma o operador antes de a anterior terminar de fechar).
 */
export function endOperatorSessionOf(token) {
  const session = getOperatorSession();
  if (session && session.token !== token) return Promise.resolve();
  return clearOperatorSession({ keepSuspended: !session });
}

/**
 * Remove a credencial local sem encerrar a sessão no servidor.
 * A fila durável conserva a identidade do evento, nunca o token operacional.
 */
export function detachOperatorSession() {
  _sessionGeneration += 1;
  try { sessionStorage.removeItem(SESSION_KEY); } catch (_) { /* ignore */ }
  _memorySession = null;
  notifySessionChange();
}

/**
 * Wrapper de compatibilidade legada.
 */
export function refreshOperatorSessionTTL() {
  heartbeatOperatorSession();
}
