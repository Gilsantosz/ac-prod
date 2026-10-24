import { afterEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '@/lib/supabaseClient';
import {
  getCanonicalReplacementOrder,
  getCanonicalReplacementOrders,
} from '../replacementCanonicalService';

describe('replacementCanonicalService', () => {
  it('applies the 24-hour delay predicate before ordering and paging', async () => {
    const query = { in: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data: [], count: 0 }) };
    vi.spyOn(supabase, 'from').mockReturnValue({ select: () => query });
    await getCanonicalReplacementOrders({ delayedOnly: true, statuses: ['requested'], limit: 24, offset: 48 });
    expect(query.lt).toHaveBeenCalledWith('created_at', expect.any(String));
    expect(query.in).toHaveBeenCalledWith('status', expect.arrayContaining(['released', 'Reposição em produção']));
    expect(query.lt.mock.invocationCallOrder[0]).toBeLessThan(query.range.mock.invocationCallOrder[0]);
    expect(query.range).toHaveBeenCalledWith(48, 71);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const context = {
    order: {
      id: 'order-1',
      replacement_code: 'REP-1',
      original_piece_id: 'piece-1',
      lot_code: '143348',
      general_lot_code: '15587',
    },
    original_piece: {
      id: 'piece-1',
      piece_uid: '09907891',
      traceability_code: '09907891',
      route_steps: ['cut', 'edge'],
    },
    replacement_piece: null,
    route_steps: ['cut', 'edge'],
    barcode: '09907891',
    integrity: { piece_link_valid: true },
  };

  it('deve buscar a ordem pelo ID e usar somente a peça vinculada por original_piece_id', async () => {
    const rpc = vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: context, error: null });

    const result = await getCanonicalReplacementOrder('order-1');

    expect(rpc).toHaveBeenCalledWith('get_replacement_order_context', { p_order_id: 'order-1' });
    expect(result.original_piece.id).toBe('piece-1');
    expect(result.original_piece.traceability_code).toBe('09907891');
    expect(result.resolved_client_lot).toBe('143348');
    expect(result.resolved_general_lot).toBe('15587');
  });

  it('deve bloquear uma resposta cujo original_piece_id não corresponde à peça retornada', async () => {
    vi.spyOn(supabase, 'rpc').mockResolvedValue({
      data: {
        ...context,
        original_piece: { ...context.original_piece, id: 'piece-wrong' },
      },
      error: null,
    });

    await expect(getCanonicalReplacementOrder('order-1')).rejects.toThrow(/Vínculo inconsistente/);
  });

  it('deve carregar a lista básica sem joins frágeis e hidratar cada card pelo RPC canônico', async () => {
    const range = vi.fn().mockResolvedValue({
      data: [{ id: 'order-1', replacement_code: 'REP-1', original_piece_id: 'piece-1' }],
      error: null,
      count: 1,
    });
    const order = vi.fn(() => ({ range }));
    const select = vi.fn(() => ({ order }));
    const from = vi.spyOn(supabase, 'from').mockReturnValue({ select });
    vi.spyOn(supabase, 'rpc').mockResolvedValue({ data: context, error: null });

    const result = await getCanonicalReplacementOrders({ limit: 50 });

    expect(from).toHaveBeenCalledWith('replacement_orders');
    expect(result.orders[0].original_piece.piece_uid).toBe('09907891');
    expect(result.orders[0].canonical_barcode).toBe('09907891');
    expect(result.count).toBe(1);
  });
  it('localiza a peça pelo código exato de usinagem e busca as reposições dos dois vínculos', async () => {
    const filters = [];
    const pieceQuery = { eq: vi.fn().mockReturnThis(), ilike: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: [{ id: 'piece-1' }], error: null }) };
    const orderQuery = { in: vi.fn().mockReturnThis(), or: vi.fn(filter => { filters.push(filter); return orderQuery; }), order: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data: [{ id: 'order-1' }], count: 1 }) };
    vi.spyOn(supabase,'from').mockImplementation(table => ({ select: () => table === 'production_pieces' ? pieceQuery : orderQuery }));
    vi.spyOn(supabase,'rpc').mockResolvedValue({ data: context });
    const result = await getCanonicalReplacementOrders({ search: 'FUN01.000232339', searchMode: 'machining', statuses: ['released'] });
    expect(pieceQuery.ilike).toHaveBeenCalledWith('machining_side_a','FUN01.000232339');
    expect(pieceQuery.ilike).toHaveBeenCalledWith('machining_side_b','FUN01.000232339');
    expect(filters[0]).toContain('original_piece_id.in.(piece-1)');
    expect(filters[0]).toContain('replacement_piece_id.in.(piece-1)');
    expect(orderQuery.in).toHaveBeenCalledWith('status',['released']);
    expect(result.count).toBe(1);
  });
  it('não injeta operadores PostgREST por texto digitado nem amplia uma busca sem correspondências', async () => {
    const filters = [];
    const query = { or: vi.fn(filter => { filters.push(filter); return query; }), order: vi.fn().mockReturnThis(), range: vi.fn().mockResolvedValue({ data: [], count: 0 }) };
    vi.spyOn(supabase,'from').mockReturnValue({ select: () => query });
    await getCanonicalReplacementOrders({ search: '15921),status.eq.completed', searchMode: 'lot' });
    expect(filters[0]).toContain('general_lot_code.ilike."%15921),status.eq.completed%"');
    expect(filters[0]).toContain('lot_code.ilike."%15921),status.eq.completed%"');
  });
  it.each(['name', 'all'])('busca nomes em %s no servidor antes da paginação e hidrata só a página', async searchMode => {
    const query = { eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [{ id: 'order-1' }], count: 123 }) };
    const from = vi.spyOn(supabase, 'from');
    const rpc = vi.spyOn(supabase, 'rpc').mockImplementation(name => name === 'search_replacement_orders_by_name_v1'
      ? query : Promise.resolve({ data: context }));
    const result = await getCanonicalReplacementOrders({ search: 'regua', searchMode, priority: 'high', statuses: ['released'], limit: 24, offset: 48 });
    expect(rpc).toHaveBeenCalledWith('search_replacement_orders_by_name_v1', {
      p_search: 'regua', p_include_other_fields: searchMode === 'all',
    }, { count: 'exact' });
    expect(from).not.toHaveBeenCalled();
    expect(query.range).toHaveBeenCalledWith(48, 71);
    expect(query.in).toHaveBeenCalledWith('status', ['released']);
    expect(query.eq).toHaveBeenCalledWith('priority', 'high');
    expect(result.count).toBe(123);
    expect(result.orders).toHaveLength(1);
  });
  it('valida modo e tamanho antes de consultar o servidor', async () => {
    const rpc = vi.spyOn(supabase, 'rpc');
    await expect(getCanonicalReplacementOrders({ searchMode: 'invalido', search: 'regua' })).rejects.toThrow('Tipo de busca inválido');
    await expect(getCanonicalReplacementOrders({ searchMode: 'name', search: 'x'.repeat(81) })).rejects.toThrow('80 caracteres');
    expect(rpc).not.toHaveBeenCalled();
  });
  it('rejeita um status de outra aba antes de buscar ou hidratar reposições', async () => {
    const rpc = vi.spyOn(supabase, 'rpc');
    const from = vi.spyOn(supabase, 'from');
    await expect(getCanonicalReplacementOrders({ status: 'completed', statuses: ['requested', 'released'] }))
      .rejects.toThrow('O status selecionado não pertence à aba');
    expect(rpc).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });
});
