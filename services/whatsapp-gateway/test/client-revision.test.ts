import { describe, expect, it, vi } from 'vitest';
import { currentClientRevision, FALLBACK_CLIENT_REVISION, parseClientRevision } from '../src/client-revision';

const page = (revision: string) => `self.__swData=JSON.parse(\"{\\\"client_revision\\\":${revision},\\\"server_revision\\\":1}\");`;

describe('revisão do cliente WhatsApp Web', () => {
  it('lê a revisão do sw.js, escapada ou não', () => {
    expect(parseClientRevision(page('1060000000'))).toBe(1060000000);
    expect(parseClientRevision('{"client_revision": 1060000001}')).toBe(1060000001);
    expect(parseClientRevision('{"client_revision":12345}')).toBeNull();
    expect(parseClientRevision('sem revisão')).toBeNull();
  });

  it('usa a revisão vigente publicada pelo WhatsApp Web', async () => {
    const fetcher = vi.fn(async () => new Response(page('1060000000')));
    await expect(currentClientRevision(fetcher as unknown as typeof fetch)).resolves.toEqual({ revision: 1060000000, source: 'live' });
    expect(fetcher).toHaveBeenCalledWith('https://web.whatsapp.com/sw.js', expect.objectContaining({ redirect: 'error' }));
  });

  it('volta à revisão conferida quando a consulta falha ou traz revisão mais antiga', async () => {
    const fallback = { revision: FALLBACK_CLIENT_REVISION, source: 'fallback' };
    await expect(currentClientRevision((async () => { throw new Error('rede'); }) as unknown as typeof fetch)).resolves.toEqual(fallback);
    await expect(currentClientRevision((async () => new Response('erro', { status: 503 })) as unknown as typeof fetch)).resolves.toEqual(fallback);
    await expect(currentClientRevision((async () => new Response(page('1043857760'))) as unknown as typeof fetch)).resolves.toEqual(fallback);
    await expect(currentClientRevision((async () => new Response('<html></html>')) as unknown as typeof fetch)).resolves.toEqual(fallback);
  });

  it('a revisão conferida não é a que o WhatsApp recusou em 28/11/2026', () => {
    expect(FALLBACK_CLIENT_REVISION).toBeGreaterThan(1043857760);
  });
});
