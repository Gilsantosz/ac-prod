import { describe, expect, it, vi } from 'vitest';
import { createPcpImagePreviewSigner, createPcpImagePreviewUrls } from './pcpImagePreviewUrl';

describe('scoped thumbnail signing budget', () => {
  const initial = { accountId: 'actor', id: 'sector', generation: 1 };
  it('deduplicates simultaneous and repeated thumbnail signing in the same scope', async () => {
    const sign = vi.fn(async path => ({ data: { signedUrl: `https://images.test/${path}` } }));
    const get = createPcpImagePreviewUrls({ sign, context: () => initial });
    const [a, b] = await Promise.all([get('batch/image.png'), get('batch/image.png')]);
    expect(a).toBe(b); expect(await get('batch/image.png')).toBe(a); expect(sign).toHaveBeenCalledOnce();
  });
  it('never reuses a URL from another account, sector or generation', async () => {
    let context = initial;
    const sign = vi.fn(async () => ({ data: { signedUrl: 'https://images.test/file' } }));
    const get = createPcpImagePreviewUrls({ sign, context: () => context });
    await get('path'); context = { ...initial, generation: 2 }; await get('path');
    context = { ...initial, accountId: 'other' }; await get('path');
    context = { ...initial, id: 'other-sector' }; await get('path');
    expect(sign).toHaveBeenCalledTimes(4);
  });
  it('rejects an old response after changing scope and retries failed signing', async () => {
    let context = initial, finish;
    const sign = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const get = createPcpImagePreviewUrls({ sign, context: () => context });
    const pending = get('path'), rejected = expect(pending).rejects.toThrow('setor mudou');
    await Promise.resolve(); context = { ...initial, generation: 2 }; finish({ data: { signedUrl: 'https://images.test/old' } }); await rejected;
    sign.mockResolvedValue({ data: { signedUrl: 'https://images.test/new' } });
    expect(await get('path')).toBe('https://images.test/new');
  });
  it('bounds stored entries and expires them before the server URL expiry', async () => {
    let now = 0;
    const sign = vi.fn(async path => ({ data: { signedUrl: path } }));
    const get = createPcpImagePreviewUrls({ sign, context: () => initial, now: () => now, limit: 2, ttlMs: 10 });
    await get('a'); await get('b'); await get('c'); await get('a');
    expect(sign).toHaveBeenCalledTimes(4); now = 11; await get('a'); expect(sign).toHaveBeenCalledTimes(5);
  });
});

describe('bounded thumbnail signing batches', () => {
  const context = { accountId: 'actor', id: 'sector', generation: 1 };
  it('signs a visible 24-image gallery in one request instead of one request per image', async () => {
    const signMany = vi.fn(async paths => ({ data: paths.map(path => ({ path, signedUrl: `https://images.test/${path}` })) }));
    const sign = createPcpImagePreviewSigner({ signMany, context: () => context });
    const paths = Array.from({ length: 24 }, (_, index) => `batch/${index}.png`);
    const results = await Promise.all(paths.map(sign));
    expect(signMany).toHaveBeenCalledExactlyOnceWith(paths); expect(results.every(result => result.data.signedUrl)).toBe(true);
  });
  it('limits batches to 24 and only two simultaneous storage requests', async () => {
    const finish = []; let active = 0, peak = 0;
    const signMany = vi.fn(paths => new Promise(resolve => {
      active += 1; peak = Math.max(peak, active);
      finish.push(() => { active -= 1; resolve({ data: paths.map(path => ({ path, signedUrl: path })) }); });
    }));
    const sign = createPcpImagePreviewSigner({ signMany, context: () => context });
    const result = Promise.all(Array.from({ length: 60 }, (_, index) => sign(`${index}.png`)));
    await vi.waitFor(() => expect(finish).toHaveLength(2)); finish[0](); finish[1]();
    await vi.waitFor(() => expect(finish).toHaveLength(3)); finish[2](); await result;
    expect(peak).toBe(2); expect(signMany.mock.calls.every(([paths]) => paths.length <= 24)).toBe(true);
  });
});
