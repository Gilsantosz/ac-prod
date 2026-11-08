import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ list: vi.fn(), summary: vi.fn(), scope: null, tables: {} }));
vi.mock('@/lib/orderConsultationService', () => ({ listOngoingConsultationLots: mocks.list, loadOrderConsultationSummary: mocks.summary,
  searchOrderConsultation: vi.fn(), loadOrderConsultation: vi.fn() }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope,
  workspaceError: () => Object.assign(new Error('scope changed'), { code: 'SECTOR_CONTEXT_CHANGED' }) }));
vi.mock('@/config/appRoutes', () => ({ canUserViewRoute: () => true }));
vi.mock('@/lib/supabaseClient', () => {
  const query = table => { const chain = { select: () => chain, in: () => chain, order: () => chain,
    abortSignal: () => Promise.resolve({ data: mocks.tables[table] || [], error: null }) }; return chain; };
  return { supabase: { from: query } };
});
import { isActiveLotsQuestion, answerActiveLotsQuestion } from './aiActiveLotsService';
import { answerConsultationQuestion } from './aiConsultationSearchService';
import { consultationCategoriesIn, stripConsultationCategoryTerms } from '../../../shared/consultationSearchIntent.mjs';

const user = { id: 'actor', active: true };
const lotId = n => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`;
const categories = extra => ({ tamburato: 0, sorrento: 0, pivotante: 0, gallardo: 0, maranello: 0, regua: 0, paileo: 0, painel_edi: 0,
  mao_amiga: 0, filete_miranda: 0, large: 0, joinery: 0, ...extra });
const population = (quantity, extra = {}) => ({ records: quantity, quantity, original_quantity: quantity, replacement_quantity: 0,
  review_records: 0, invalid_quantity_records: 0, special_quantity: 0, categories: categories(extra) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.scope = { id: 'sector', generation: 1, accountId: user.id };
  mocks.list.mockResolvedValue({ options: [{ kind: 'general_lot', id: lotId(1), code: '16012' }, { kind: 'general_lot', id: lotId(2), code: '16005' }], has_more: false });
  mocks.summary.mockImplementation(async ({ id }) => id === lotId(1)
    ? { summary_by_population: { original: population(3124, { filete_miranda: 9, joinery: 662, maranello: 45 }), replacement: population(0) },
      context: { orders: [{ order_number: '147194', customer_name: 'CLIENTE A' }, { order_number: '147211', customer_name: 'CLIENTE B' }], lots: [] } }
    : { summary_by_population: { original: population(3263, { pivotante: 12, joinery: 300 }), replacement: population(2, { pivotante: 2 }) },
      context: { orders: [{ order_number: '147300', customer_name: 'CLIENTE C' }], lots: [] } });
  mocks.tables = {
    promob_import_batches: [{ id: lotId(1), total_parts: 3124, progress_percent: '0.00' }, { id: lotId(2), total_parts: 3263, progress_percent: '92.74' }],
    customer_covers: [{ pcp_import_batch_id: lotId(1), cover_code: 'C01', customer_name_exact: 'CLIENTE A', status: 'planned' },
      { pcp_import_batch_id: lotId(1), cover_code: 'C02', customer_name_exact: 'CLIENTE B', status: 'planned' }],
  };
});

describe('lotes em andamento no chat', () => {
  it.each(['quais os lotes que estão em andamento?', 'liste os lotes abertos', 'quais pedidos estão em produção', 'quais lotes temos?'])('reconhece: %s', question => {
    expect(isActiveLotsQuestion(question)).toBe(true);
  });
  it.each(['situação do lote 16012', 'qual a produtividade hoje?', 'férias da equipe'])('não confunde: %s', question => {
    expect(isActiveLotsQuestion(question)).toBe(false);
  });

  it('lista número do lote, pedidos, capas e progresso', async () => {
    const r = await answerConsultationQuestion('quais os lotes que estavam em andamento', { user });
    expect(r.mode).toBe('active_lots');
    expect(r.content).toContain('Lote 16012');
    expect(r.content).toContain('147194 CLIENTE A');
    expect(r.content).toContain('Capas (2): C01, C02');
    expect(r.content).toContain('92,7% concluído');
    expect(r.content).toContain('Filete Miranda 9');
    expect(r.actions[0].path).toBe(`/consulta-pedidos?kind=general_lot&id=${lotId(1)}`);
    expect(mocks.summary).toHaveBeenCalledTimes(2);
    expect(r.charts[0]).toEqual(expect.objectContaining({ type: 'progress' }));
    expect(r.charts[0].items.map(item => item.label)).toEqual(['Lote 16012', 'Lote 16005']);
    expect(r.charts[1].items[0]).toEqual({ label: 'Marcenaria especial', value: 962 });
  });

  it('filete miranda sem lote soma os lotes em andamento em vez de pedir o alvo', async () => {
    const r = await answerConsultationQuestion('filete miranda', { user });
    expect(r.content).not.toContain('Informe o lote');
    expect(r.content).toContain('Filete Miranda: 9 peça(s) em 1 lote(s)');
    expect(r.actions[0].path).toContain('category=filete_miranda');
  });

  it('marcenaria, pivotante e porta maranhão na mesma pergunta', async () => {
    const r = await answerConsultationQuestion('peças que estão na marcenaria pivotante porta maranhão', { user });
    expect(r.content).toContain('Pivotante: 12 peça(s) e 2 reposição(ões)');
    expect(r.content).toContain('Maranelo: 45 peça(s)');
    expect(r.content).toContain('“porta”');
    expect(r.actions.some(action => action.path.includes('category=maranello') && action.path.includes('pieceSearch=porta'))).toBe(true);
  });

  it('peças na marcenaria agrupa a marcenaria especial', async () => {
    const r = await answerActiveLotsQuestion(user, { request: { categories: consultationCategoriesIn('peças que estão na marcenaria') } });
    expect(r.content).toContain('Marcenaria especial: 962 peça(s) em 2 lote(s)');
  });

  it('sem setor pede o setor sem ler dados', async () => {
    mocks.scope = null;
    const r = await answerActiveLotsQuestion(user, {});
    expect(r.content).toContain('Selecione um setor');
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it('separa tipos e texto livre', () => {
    expect(consultationCategoriesIn('porta maranhão')).toEqual(['maranello']);
    expect(stripConsultationCategoryTerms('porta maranhão')).toBe('porta');
  });
});
