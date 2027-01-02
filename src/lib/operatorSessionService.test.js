import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { rpc, abortSignals } = vi.hoisted(() => ({ rpc: vi.fn(), abortSignals: [] }));

vi.mock('@/lib/supabaseClient', () => ({ supabase: {
  rpc: (...args) => {
    const request = Promise.resolve(rpc(...args));
    request.abortSignal = (signal) => { abortSignals.push(signal); return request; };
    return request;
  },
} }));

import {
  clearOperatorSession, getOperatorSession, getSuspendedOperatorSession, heartbeatOperatorSession,
  endOperatorSessionOf, resumeOperatorSession, suspendOperatorSession, watchSuspendedOperatorSession,
  isOperatorSessionSupersededError, loginOperator, setOperatorSessionContext, OPERATOR_CONTEXT_TIMEOUT_MS,
} from '@/lib/operatorSessionService';

function loginResult(id = 'session-1') {
  return { data: { success: true, session_id: id, session_token: `token-${id}`,
    expires_at: new Date(Date.now() + 8 * 60 * 60_000).toISOString(),
    operator: { id: 'op-1', name: 'Operador', login_name: 'operador', cells: [], machines: [] },
  }, error: null };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

describe('operatorSessionService', () => {
  afterEach(() => vi.useRealTimers());
  beforeEach(async () => {
    vi.clearAllMocks();
    abortSignals.length = 0;
    localStorage.clear();
    sessionStorage.clear();
    await clearOperatorSession({ notifyServer: false });
  });

  it('usa o login exclusivo quando o propósito é reposição', async () => {
    rpc.mockResolvedValue({
      data: {
        success: true,
        scope: 'replacement',
        session_id: 'session-1',
        session_token: 'token-1',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        operator: {
          id: 'operator-1', name: 'Operador Teste', login_name: 'operador.teste',
          registration_masked: '***23', cells: [], machines: [], replacement_enabled: true,
        },
      },
      error: null,
    });

    const session = await loginOperator('operador.teste', '00123', { purpose: 'replacement' });

    expect(rpc).toHaveBeenCalledWith('replacement_operator_login_v2', expect.objectContaining({
      p_login_name: 'operador.teste', p_registration: '00123',
    }));
    expect(session).toMatchObject({ id: 'operator-1', purpose: 'replacement', token: 'token-1' });
  });

  it('mantém o login produtivo genérico como padrão', async () => {
    rpc.mockResolvedValue({ data: { success: false, error: 'Credenciais inválidas.' }, error: null });

    await expect(loginOperator('operador.teste', 'errada')).rejects.toThrow('Credenciais inválidas.');
    expect(rpc).toHaveBeenCalledWith('operator_login_v2', expect.any(Object));
  });

  it('recusa de regra do banco (P0001) aparece sem o prefixo de falha de conexão', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'Este operador está numa equipe em uso em outro posto.' } });
    await expect(loginOperator('operador', '123')).rejects.toThrow(/^Este operador está numa equipe em uso em outro posto\.$/);
    rpc.mockResolvedValueOnce({ data: null, error: { code: '08006', message: 'connection refused' } });
    await expect(loginOperator('operador', '123')).rejects.toThrow('Falha ao conectar: connection refused');
  });

  it('remove a credencial imediatamente mesmo quando o logout remoto demora', async () => {
    rpc.mockResolvedValueOnce(loginResult());
    await loginOperator('operador', '123');
    const pending = deferred();
    rpc.mockReturnValueOnce(pending.promise);
    const logout = clearOperatorSession();
    expect(getOperatorSession()).toBeNull();
    pending.resolve({ data: { success: true } });
    await logout;
  });

  it('um heartbeat iniciado antes do logout não restaura o operador', async () => {
    rpc.mockResolvedValueOnce(loginResult());
    await loginOperator('operador', '123');
    const pending = deferred();
    rpc.mockReturnValueOnce(pending.promise);
    const heartbeat = heartbeatOperatorSession();
    await clearOperatorSession({ notifyServer: false });
    pending.resolve({ data: { success: true, expires_at: new Date(Date.now() + 8 * 60 * 60_000).toISOString() } });
    await heartbeat;
    expect(getOperatorSession()).toBeNull();
  });

  it('resposta de login após cancelamento é encerrada no servidor e não restaurada', async () => {
    const pending = deferred();
    rpc.mockReturnValueOnce(pending.promise).mockResolvedValue({ data: { success: true } });
    const login = loginOperator('operador', '123');
    await clearOperatorSession({ notifyServer: false });
    pending.resolve(loginResult('late-session'));
    await expect(login).rejects.toThrow(/encerrada ou alterada/);
    expect(getOperatorSession()).toBeNull();
    expect(rpc).toHaveBeenLastCalledWith('logout_operator_session', { p_session_token: 'token-late-session' });
  });

  it('contexto pendente não ressuscita uma sessão encerrada', async () => {
    rpc.mockResolvedValueOnce(loginResult());
    await loginOperator('operador', '123');
    const pending = deferred();
    rpc.mockReturnValueOnce(pending.promise);
    const context = setOperatorSessionContext('cell-1');
    await clearOperatorSession({ notifyServer: false });
    pending.resolve({ data: { success: true, cell_name: 'Corte' } });
    await expect(context).rejects.toThrow(/encerrada ou alterada/);
    expect(getOperatorSession()).toBeNull();
  });

  it('serializa contextos para a última máquina permanecer também no servidor', async () => {
    rpc.mockResolvedValueOnce(loginResult());
    await loginOperator('operador', '123');
    const firstPending = deferred();
    let serverMachine = 'previous-machine';
    rpc.mockImplementation((name, params) => {
      if (params.p_machine_id === null) return firstPending.promise.then(() => {
        serverMachine = null;
        return { data: { success: true, cell_name: 'Corte' } };
      });
      serverMachine = params.p_machine_id;
      return Promise.resolve({ data: { success: true, cell_name: 'Corte' } });
    });

    const firstContext = setOperatorSessionContext('cell-1');
    const firstResult = firstContext.catch((error) => error);
    await Promise.resolve();
    await Promise.resolve();
    const latestContext = setOperatorSessionContext('cell-1', 'machine-1');
    expect(getOperatorSession().context_pending).toBe(true);
    expect(rpc).not.toHaveBeenCalledWith('set_operator_session_context', expect.objectContaining({ p_machine_id: 'machine-1' }));

    firstPending.resolve();
    await latestContext;
    expect(isOperatorSessionSupersededError(await firstResult)).toBe(true);
    expect(serverMachine).toBe('machine-1');
    expect(getOperatorSession()).toMatchObject({
      selected_cell_id: 'cell-1', selected_machine_id: 'machine-1',
      context_session_id: 'session-1', context_pending: false,
    });
  });

  it('mantém o posto da sessão anterior para reenvios quando o operador entra em outro posto', async () => {
    rpc.mockResolvedValueOnce(loginResult());
    await loginOperator('operador', '123');
    const serverContexts = new Map();
    const setServerContext = (_name, params) => {
      serverContexts.set(params.p_session_token, [params.p_cell_id, params.p_machine_id]);
      return Promise.resolve({ data: { success: true } });
    };
    rpc.mockImplementation(setServerContext);
    await setOperatorSessionContext('cell-1', 'machine-1');
    const callsBeforeSwitch = rpc.mock.calls.length;
    await expect(setOperatorSessionContext('cell-1', 'machine-2')).rejects.toMatchObject({ code: 'OPERATOR_SESSION_CONTEXT_LOCKED' });
    await expect(setOperatorSessionContext('cell-2', 'machine-1')).rejects.toMatchObject({ code: 'OPERATOR_SESSION_CONTEXT_LOCKED' });
    expect(rpc).toHaveBeenCalledTimes(callsBeforeSwitch);
    expect(getOperatorSession()).toMatchObject({
      selected_cell_id: 'cell-1', selected_machine_id: 'machine-1', context_pending: false,
    });
    // Confirmar novamente o mesmo posto é permitido, inclusive após reconectar.
    await setOperatorSessionContext('cell-1', 'machine-1');
    await clearOperatorSession({ notifyServer: false });
    rpc.mockResolvedValueOnce(loginResult('session-2'));
    await loginOperator('operador', '123');
    await setOperatorSessionContext('cell-2', 'machine-2');
    expect(serverContexts.get('token-session-1')).toEqual(['cell-1', 'machine-1']);
    expect(serverContexts.get('token-session-2')).toEqual(['cell-2', 'machine-2']);
  });

  it('preserva a seleção de postos do fluxo separado de reposição', async () => {
    rpc.mockResolvedValueOnce(loginResult());
    await loginOperator('operador', '123', { purpose: 'replacement' });
    rpc.mockResolvedValue({ data: { success: true } });
    await setOperatorSessionContext('cell-1', 'machine-1');
    await setOperatorSessionContext('cell-1', 'machine-2');
    expect(getOperatorSession().selected_machine_id).toBe('machine-2');
  });

  it('uma falha de contexto não prende as confirmações seguintes', async () => {
    rpc.mockResolvedValueOnce(loginResult());
    await loginOperator('operador', '123');
    rpc.mockRejectedValueOnce(new Error('Sem conexão'));
    await expect(setOperatorSessionContext('cell-1', 'machine-1')).rejects.toThrow('Sem conexão');
    expect(getOperatorSession().context_pending).toBe(true);
    rpc.mockResolvedValueOnce({ data: { success: true } });
    await setOperatorSessionContext('cell-1', 'machine-1');
    expect(getOperatorSession()).toMatchObject({ context_pending: false, selected_machine_id: 'machine-1' });
  });

  it('aborta contexto sem resposta e permite tentar novamente sem restaurar uma resposta tardia', async () => {
    rpc.mockResolvedValueOnce(loginResult());
    await loginOperator('operador', '123');
    vi.useFakeTimers();
    const pending = deferred();
    rpc.mockReturnValueOnce(pending.promise);
    const stalledResult = setOperatorSessionContext('cell-1', 'machine-1').catch((error) => error);
    await vi.advanceTimersByTimeAsync(OPERATOR_CONTEXT_TIMEOUT_MS - 1);
    expect(abortSignals[0].aborted).toBe(false);
    expect(getOperatorSession().context_pending).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(abortSignals[0].aborted).toBe(true);
    expect(await stalledResult).toMatchObject({ code: 'OPERATOR_SESSION_CONTEXT_TIMEOUT' });

    rpc.mockResolvedValueOnce({ data: { success: true } });
    await setOperatorSessionContext('cell-1', 'machine-2');
    pending.resolve({ data: { success: true } });
    await Promise.resolve();
    expect(getOperatorSession()).toMatchObject({
      selected_machine_id: 'machine-2', context_pending: false,
    });
    await vi.advanceTimersByTimeAsync(OPERATOR_CONTEXT_TIMEOUT_MS);
    expect(abortSignals[1].aborted).toBe(false);
  });

  it('o contexto lento do operador anterior não bloqueia uma sessão nova', async () => {
    rpc.mockResolvedValueOnce(loginResult());
    await loginOperator('operador', '123');
    const pending = deferred();
    rpc.mockReturnValueOnce(pending.promise);
    const oldContext = setOperatorSessionContext('cell-1', 'machine-1').catch((error) => error);
    await Promise.resolve();
    await Promise.resolve();
    rpc.mockResolvedValueOnce(loginResult('session-2'));
    await loginOperator('outro', '321');
    rpc.mockResolvedValueOnce({ data: { success: true } });
    await setOperatorSessionContext('cell-2', 'machine-2');
    pending.resolve({ data: { success: true } });
    expect(isOperatorSessionSupersededError(await oldContext)).toBe(true);
    expect(getOperatorSession()).toMatchObject({ session_id: 'session-2', selected_machine_id: 'machine-2' });
  });

  it('heartbeat preserva a seleção de célula feita enquanto ele aguardava', async () => {
    rpc.mockResolvedValueOnce(loginResult());
    await loginOperator('operador', '123');
    const pending = deferred();
    rpc.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ data: { success: true, cell_name: 'Usinagem' } });
    const heartbeat = heartbeatOperatorSession();
    await setOperatorSessionContext('cell-2');
    pending.resolve({ data: { success: true } });
    await heartbeat;
    expect(getOperatorSession()).toMatchObject({ selected_cell_id: 'cell-2', selected_cell_name: 'Usinagem' });
  });

  it('logout remoto antigo não apaga um novo operador', async () => {
    rpc.mockResolvedValueOnce(loginResult());
    await loginOperator('operador', '123');
    const pending = deferred();
    rpc.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(loginResult('new-session'));
    const logout = clearOperatorSession();
    await loginOperator('outro', '321');
    pending.resolve({ data: { success: true } });
    await logout;
    expect(getOperatorSession()).toMatchObject({ session_id: 'new-session' });
  });

  describe('saída da Coleta', () => {
    const logouts = () => rpc.mock.calls.filter(([name]) => name === 'logout_operator_session');
    const login = async (options) => {
      rpc.mockResolvedValue({ data: { success: true } });
      rpc.mockResolvedValueOnce(loginResult());
      await loginOperator('operador', '123', options);
    };

    it('guarda o operador fora da Coleta e o devolve dentro do prazo, sem novo login', async () => {
      await login();
      await suspendOperatorSession(30);
      expect(getOperatorSession()).toBeNull();
      expect(getSuspendedOperatorSession()).toMatchObject({ session: { session_id: 'session-1' } });
      expect(logouts()).toHaveLength(0);
      expect(resumeOperatorSession()).toMatchObject({ name: 'Operador', session_id: 'session-1' });
      expect(getOperatorSession()).toMatchObject({ session_id: 'session-1' });
      expect(getSuspendedOperatorSession()).toBeNull();
    });

    it('sair do Apontamento encerra só quem se identificou nele', async () => {
      await login();
      await suspendOperatorSession(30);
      // Só olhou o Apontamento: a Coleta já retomou a operadora quando ele fecha.
      await endOperatorSessionOf(null);
      expect(getSuspendedOperatorSession()).toMatchObject({ session: { session_id: 'session-1' } });
      resumeOperatorSession();
      await endOperatorSessionOf(null);
      expect(getOperatorSession()).toMatchObject({ session_id: 'session-1' });
      expect(logouts()).toHaveLength(0);
      // Identificou-se no Apontamento: sai dele ao trocar de tela.
      await endOperatorSessionOf('token-session-1');
      expect(getOperatorSession()).toBeNull();
      expect(logouts()).toHaveLength(1);
    });

    it('um login pela metade em outra tela não toma o lugar de quem voltou à Coleta', async () => {
      await login();
      await suspendOperatorSession(30);
      let answer;
      rpc.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
      const pending = loginOperator('outro', '456');
      resumeOperatorSession();
      answer(loginResult('session-2'));
      await expect(pending).rejects.toThrow();
      expect(getOperatorSession()).toMatchObject({ session_id: 'session-1' });
    });

    it('encerra no servidor quando o prazo vence, mesmo sem ninguém voltar à Coleta', async () => {
      vi.useFakeTimers();
      await login();
      await suspendOperatorSession(5);
      await vi.advanceTimersByTimeAsync(4 * 60_000);
      expect(logouts()).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(61_000);
      expect(logouts()).toEqual([['logout_operator_session', { p_session_token: 'token-session-1' }]]);
      expect(resumeOperatorSession()).toBeNull();
    });

    it('continua contando o prazo depois de recarregar a página', async () => {
      vi.useFakeTimers();
      await login();
      await suspendOperatorSession(5);
      vi.setSystemTime(Date.now() + 6 * 60_000);
      watchSuspendedOperatorSession();
      await vi.advanceTimersByTimeAsync(0);
      expect(logouts()).toHaveLength(1);
      expect(getSuspendedOperatorSession()).toBeNull();
    });

    it.each([0, null, undefined, 1.5, -1])('com prazo %s encerra na hora', async (minutes) => {
      await login();
      await suspendOperatorSession(minutes);
      expect(getSuspendedOperatorSession()).toBeNull();
      expect(logouts()).toHaveLength(1);
    });

    it('nunca passa da validade da sessão no servidor', async () => {
      await login();
      const { expires_at: expiresAt } = getOperatorSession();
      await suspendOperatorSession(10_000);
      expect(getSuspendedOperatorSession().resume_until).toBe(expiresAt);
    });

    it('sair da conta descarta também o operador guardado', async () => {
      await login();
      await suspendOperatorSession(30);
      await clearOperatorSession();
      expect(getSuspendedOperatorSession()).toBeNull();
      expect(logouts()).toHaveLength(1);
    });

    it('a saída do Posto de Reposição preserva quem está fora da Coleta', async () => {
      await login();
      await suspendOperatorSession(30);
      await clearOperatorSession({ keepSuspended: true });
      expect(getSuspendedOperatorSession()).not.toBeNull();
    });

    it('não guarda a identificação do Posto de Reposição', async () => {
      await login({ purpose: 'replacement' });
      await suspendOperatorSession(30);
      expect(getSuspendedOperatorSession()).toBeNull();
    });

    it('não devolve o operador se outro já entrou no posto', async () => {
      await login();
      await suspendOperatorSession(30);
      rpc.mockResolvedValueOnce(loginResult('session-2'));
      await loginOperator('outro', '321');
      expect(resumeOperatorSession()).toBeNull();
      expect(getOperatorSession()).toMatchObject({ session_id: 'session-2' });
      expect(getSuspendedOperatorSession()).toBeNull();
    });

    it('encerra a coleta retomada se o servidor já tiver encerrado a sessão', async () => {
      await login();
      await suspendOperatorSession(30);
      rpc.mockResolvedValue({ data: { success: false, error: 'Sessão encerrada.' } });
      resumeOperatorSession();
      await vi.waitFor(() => expect(getOperatorSession()).toBeNull());
    });
  });
});
