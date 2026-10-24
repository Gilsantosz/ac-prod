import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ filters: vi.fn(), from: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: mocks.from, rpc: mocks.rpc } }));
vi.mock('@/lib/replacementCanonicalService', () => ({ replacementSearchFilters: mocks.filters }));
import { fetchReplacementReportRows } from './replacementReportData';
beforeEach(() => vi.clearAllMocks());
describe('filtros do relatório de reposições', () => {
  it('exports the same delayed filter as the visible list using one captured cutoff', async () => {
    mocks.filters.mockResolvedValue('');
    const query = { select: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data: [] }) };
    mocks.from.mockReturnValue(query);
    const result = await fetchReplacementReportRows({ delayedOnly: true });
    expect(query.lt).toHaveBeenCalledWith('created_at', new Date(Date.parse(result.snapshotAt) - 86400000).toISOString());
    expect(query.in).toHaveBeenCalledWith('status', expect.arrayContaining(['requested', 'in_production']));
  });
  it.each(['name','all'])('exporta apenas os nomes filtrados em %s, mantendo status e prioridade', async searchMode => {
    mocks.filters.mockResolvedValue('');
    const query = { select: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data: [{ id: 'regua' }] }) };
    mocks.rpc.mockReturnValue(query);
    const result = await fetchReplacementReportRows({ search: 'regua', searchMode, priority: 'high' });
    expect(mocks.rpc).toHaveBeenCalledWith('search_replacement_orders_by_name_v1', { p_search: 'regua', p_include_other_fields: searchMode === 'all' });
    expect(mocks.from).not.toHaveBeenCalled();
    expect(query.in).toHaveBeenCalledWith('status', expect.arrayContaining(['requested','released']));
    expect(query.eq).toHaveBeenCalledWith('priority','high');
    expect(result.rows).toEqual([{ id: 'regua' }]);
  });
  it('exporta a mesma busca exata de usinagem e status exibida na página', async () => {
    mocks.filters.mockResolvedValue('original_piece_id.in.(piece-1)');
    const query = { select: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data: [{ id: 'rep1' }] }) };
    mocks.from.mockReturnValue(query);
    const result = await fetchReplacementReportRows({ search: 'FUN01', searchMode: 'machining', status: 'released' });
    expect(mocks.filters).toHaveBeenCalledWith({ search: 'FUN01', searchMode: 'machining' });
    expect(query.or).toHaveBeenCalledWith('original_piece_id.in.(piece-1)');
    expect(query.eq).toHaveBeenCalledWith('status', 'released');
    expect(query.select.mock.calls[0][0]).not.toContain('deadline');
    expect(result.rows).toEqual([{ id: 'rep1' }]);
  });
  it('não exporta outras reposições quando o código não existe', async () => {
    mocks.filters.mockResolvedValue(null);
    expect((await fetchReplacementReportRows({ search: 'ausente', searchMode: 'machining' })).rows).toEqual([]);
    expect(mocks.from).not.toHaveBeenCalled();
  });
  it('mantém os status antigos concluídos no mesmo histórico exportado', async () => {
    mocks.filters.mockResolvedValue('');
    const query = { select: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data: [] }) };
    mocks.from.mockReturnValue(query);
    await fetchReplacementReportRows({ tab: 'completed' });
    expect(query.in).toHaveBeenCalledWith('status', ['completed', 'cancelled', 'Finalizada', 'Cancelada']);
  });
  it('não exporta um status pertencente à outra aba', async () => {
    await expect(fetchReplacementReportRows({ tab: 'active', status: 'completed' })).rejects.toThrow('O status selecionado não pertence à aba');
    expect(mocks.filters).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
