import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enqueue, flushQueue, getQueue, getSectorQueue } from '@/lib/offlineQueue';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';

const LSM = { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', active: true, cells: [{ name: 'Corte' }] };
const CS = { id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', active: true, cells: [] };

describe('apontamento manual sem envio fica com o setor em que foi feito', () => {
  beforeEach(() => { localStorage.clear(); sectorRuntime.reset(); sectorRuntime.enable(); });
  it('não é enviado no outro setor e segue quando o de origem reabre', async () => {
    sectorRuntime.activate(LSM); enqueue({ cell: 'Corte', quantity: 5 });
    sectorRuntime.activate(CS); enqueue({ cell: 'Coladeira', quantity: 7 });
    const create = vi.fn(async () => {});
    expect(getSectorQueue()).toHaveLength(1);
    expect(await flushQueue(create)).toEqual({ synced: 1, remaining: 0 });
    expect(create.mock.calls).toEqual([[{ cell: 'Coladeira', quantity: 7 }]]);
    expect(getQueue()).toHaveLength(1);
    sectorRuntime.activate(LSM);
    expect(await flushQueue(create)).toEqual({ synced: 1, remaining: 0 });
    expect(create).toHaveBeenLastCalledWith({ cell: 'Corte', quantity: 5 });
    expect(getQueue()).toHaveLength(0);
  });
});
