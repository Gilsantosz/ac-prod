import { afterEach, expect, it, vi } from 'vitest';
import { withPcpImportLock } from './pcpImportLock';
afterEach(() => vi.unstubAllGlobals());
it('duas abas da mesma conta/setor não executam nem criam checkpoints concorrentes', async () => {
  const held = new Set();
  vi.stubGlobal('navigator', { locks: { request: async (key, options, operation) => {
    if (held.has(key)) return operation(null);
    held.add(key); try { return await operation({ name: key }); } finally { held.delete(key); }
  } } });
  let finish;
  const first = withPcpImportLock('actor/sector', () => new Promise(resolve => { finish = resolve; }));
  const secondWrite = vi.fn();
  await expect(withPcpImportLock('actor/sector', secondWrite)).rejects.toThrow(/outra aba/);
  expect(secondWrite).not.toHaveBeenCalled(); finish(); await first;
  await withPcpImportLock('actor/sector', secondWrite); expect(secondWrite).toHaveBeenCalledOnce();
});
it('sem trava atômica entre abas não começa uma importação insegura', async () => {
  vi.stubGlobal('navigator', {}); const write = vi.fn();
  await expect(withPcpImportLock('actor/sector', write)).rejects.toThrow(/proteção contra importações/);
  expect(write).not.toHaveBeenCalled();
});
