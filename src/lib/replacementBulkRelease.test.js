import { describe, expect, it, vi } from 'vitest';

vi.mock('./replacementApprovalService', () => ({ approveReplacement: vi.fn() }));
vi.mock('./replacementService', () => ({ releaseReplacement: vi.fn() }));

import { bulkReleaseErrorMessage, releaseReplacementsInBulk, replacementBulkAction } from './replacementBulkRelease';

const manager = { approve_replacements: true, manage_replacements: true };
const order = (id, status) => ({ id, status, replacement_code: `REP-${id}` });

describe('replacementBulkAction', () => {
  it('aprova as solicitadas, libera as aprovadas e ignora as demais', () => {
    expect(replacementBulkAction(order(1, 'requested'), manager)).toBe('approve');
    expect(replacementBulkAction(order(2, 'under_review'), manager)).toBe('approve');
    expect(replacementBulkAction(order(3, 'approved'), manager)).toBe('release');
    for (const status of ['released', 'in_production', 'completed', 'cancelled', 'Finalizada']) {
      expect(replacementBulkAction(order(4, status), manager)).toBeNull();
    }
  });

  it('respeita a permissão de cada ação', () => {
    expect(replacementBulkAction(order(1, 'requested'), { manage_replacements: true })).toBeNull();
    expect(replacementBulkAction(order(2, 'approved'), { approve_replacements: true })).toBeNull();
    expect(replacementBulkAction(order(3, 'requested'), { admin: true })).toBe('approve');
  });
});

describe('releaseReplacementsInBulk', () => {
  it('libera cada ordem elegível uma vez, informa o progresso e guarda as falhas', async () => {
    const approve = vi.fn(async id => { if (id === 2) throw new Error('Status atual inválido para aprovação: completed'); });
    const release = vi.fn(async () => ({ success: true }));
    const progress = [];
    const orders = [order(1, 'requested'), order(2, 'requested'), order(3, 'approved'), order(4, 'released'), order(5, 'under_review')];
    const result = await releaseReplacementsInBulk(orders, { permissions: manager, approve, release, concurrency: 2, onProgress: (done, total) => progress.push([done, total]) });
    expect(approve.mock.calls.map(([id]) => id).sort()).toEqual([1, 2, 5]);
    expect(release.mock.calls.map(([id]) => id)).toEqual([3]);
    expect(result.released.map(item => item.id).sort()).toEqual([1, 3, 5]);
    expect(result.failed).toEqual([{ order: orders[1], message: 'Status atual inválido para aprovação: completed' }]);
    expect(result.total).toBe(4);
    expect(result.skipped).toEqual([]);
    expect(progress.at(-1)).toEqual([4, 4]);
  });

  it('interrompe o restante quando falta permissão', async () => {
    const approve = vi.fn(async () => { throw new Error('REPLACEMENT_APPROVAL_PERMISSION_REQUIRED'); });
    const orders = Array.from({ length: 6 }, (_, index) => order(index + 1, 'requested'));
    const result = await releaseReplacementsInBulk(orders, { permissions: manager, approve, release: vi.fn(), concurrency: 1 });
    expect(approve).toHaveBeenCalledTimes(1);
    expect(result.stopped).toBe(true);
    expect(result.failed[0].message).toBe('Seu usuário não tem permissão para aprovar reposições.');
    expect(result.skipped).toHaveLength(5);
  });

  it('não chama o banco quando nada selecionado pode ser liberado', async () => {
    const approve = vi.fn();
    const result = await releaseReplacementsInBulk([order(1, 'completed')], { permissions: manager, approve, release: vi.fn() });
    expect(approve).not.toHaveBeenCalled();
    expect(result).toMatchObject({ total: 0, released: [], failed: [], skipped: [] });
  });

  it('traduz os códigos de erro do banco', () => {
    expect(bulkReleaseErrorMessage(new Error('REPLACEMENT_OUTSIDE_CELL_SCOPE'))).toBe('A reposição é de uma célula fora do seu acesso.');
    expect(bulkReleaseErrorMessage({})).toBe('Falha ao liberar a reposição.');
  });
});
