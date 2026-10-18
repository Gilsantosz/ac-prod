import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthDeadlineFetch } from './authDeadlineFetch';

afterEach(() => vi.useRealTimers());

describe('prazo do transporte de autenticação', () => {
  it('cancela HTTP Auth travado e permite a próxima validação', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn((input, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    })).mockResolvedValueOnce(new Response('{"id":"user"}', { headers: { 'content-type': 'application/json' } }));
    const bounded = createAuthDeadlineFetch(fetch);
    expect(await (await bounded('https://example.supabase.co/auth/v1/user')).json()).toEqual({ id: 'user' });
    const pending = bounded('https://example.supabase.co/auth/v1/user');
    const rejected = expect(pending).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(10_000);
    await rejected;
    expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    fetch.mockResolvedValueOnce(new Response('{"id":"user"}'));
    expect(await (await bounded('https://example.supabase.co/auth/v1/user')).json()).toEqual({ id: 'user' });
  });

  it('preserva método, cabeçalhos e payload e propaga cancelamento do chamador', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetch = vi.fn((input, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
    const bounded = createAuthDeadlineFetch(fetch);
    const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"refresh_token":"synthetic"}', signal: controller.signal };
    const pending = bounded('https://example.supabase.co/auth/v1/token?grant_type=refresh_token', init);
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort(); await rejected;
    expect(fetch.mock.calls[0][1]).toMatchObject({ method: init.method, headers: init.headers, body: init.body });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('não impõe prazo nem troca o sinal de coletas, imports, RPC ou Storage', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async () => new Response('{}'));
    const bounded = createAuthDeadlineFetch(fetch);
    const init = { method: 'POST', signal: new AbortController().signal };
    for (const path of ['/rest/v1/rpc/import_pcp_batch', '/rest/v1/production_entries', '/storage/v1/object/pcp-piece-images/a']) {
      await bounded(`https://example.supabase.co${path}`, init);
      expect(fetch.mock.calls.at(-1)[1]).toBe(init);
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it('mantém resposta sem corpo do logout e encerra temporizador após sucesso', async () => {
    vi.useFakeTimers();
    const bounded = createAuthDeadlineFetch(async () => new Response(null, { status: 204 }));
    const response = await bounded('https://example.supabase.co/auth/v1/logout', { method: 'POST' });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('inclui o corpo da resposta no prazo, não somente a chegada dos cabeçalhos', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async (input, { signal }) => ({
      status: 200, headers: new Headers(),
      arrayBuffer: () => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
    }));
    const pending = createAuthDeadlineFetch(fetch)('https://example.supabase.co/auth/v1/user');
    const rejected = expect(pending).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(10_000); await rejected;
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
