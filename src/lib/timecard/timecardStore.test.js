import { describe, expect, it, vi } from 'vitest';
import { compactCards, importKind, importSummary, replacementLoss, resultFromImport, saveTimecardImport } from './timecardStore.js';
import { TIMECARD_COLUMNS } from './timecardParser.js';

vi.mock('@/lib/sectorWorkspaceRuntime.mjs', async (importOriginal) => ({ ...(await importOriginal()), getWorkspaceContext: () => ({ id: 'LSM', generation: 1 }) }));

const values = (partial = {}) => ({ ...Object.fromEntries(TIMECARD_COLUMNS.map(column => [column, 0])), ...partial });
const day = (date, overrides = {}) => ({ date, day: Number(date.slice(8)), weekday: 'SEG', code: '0241', punches: ['14:30', '19:30', '20:00', '22:30'], note: '', values: values({ worked: 420, night: 30 }), unread: [], ...overrides });
const card = {
  id: '1|a|b', kind: undefined, source: 'ponto.pdf', period: { from: '2026-11-15', to: '2026-12-15' }, schedules: { '0241': ['14:30', '19:30', '20:00', '22:30'] },
  employee: { code: '1', name: 'ANA EXEMPLO', role: '', team: '', location: '', category: '' },
  days: [day('2026-12-01'), day('2026-12-02', { punches: ['16:15', '19:30', '20:00', '22:30'], values: values({ bank_debit: 105 }) }), day('2026-12-03', { code: '9999', note: 'DSR', punches: [], values: values() })],
  totals: { worked: 9000, night: 600, bank_credit: 0, bank_debit: 105, bank_balance: -105 },
};
const bank = { id: '2||', kind: 'bank', source: 'banco.pdf', period: { from: null, to: '2026-12-15' }, schedules: {}, days: [], employee: { code: '2', name: 'BRUNO TESTE' }, totals: { bank_balance: 300 } };

describe('cargas salvas no sistema', () => {
  it('diz o tipo da carga e guarda no histórico só os dias com ocorrência', () => {
    expect(importKind([card])).toBe('cartao');
    expect(importKind([bank])).toBe('banco');
    expect(importKind([card, bank])).toBe('misto');
    const [compact, sameBank] = compactCards([card, bank]);
    expect(compact).toMatchObject({ compact: true, totals: card.totals });
    expect(compact.days.map(item => item.date)).toEqual(['2026-12-02']);
    expect(sameBank).toBe(bank);
    expect(importSummary([card])).toMatchObject({ negative: 1, negative_minutes: -105, positive: 0 });
  });

  it('envia a carga completa e a versão enxuta numa só chamada', async () => {
    const rpc = vi.fn(async () => ({ data: { id: 'imp-1', archived_id: null }, error: null }));
    const result = { cards: [card, bank], files: [{ name: 'ponto.pdf', status: 'ok', cards: 1, pages: 1 }], duplicates: [], loadedAt: '2026-12-17T12:00:00.000Z' };
    await expect(saveTimecardImport(result, { requestId: 'req-1', client: { rpc } })).resolves.toEqual({ id: 'imp-1', archived_id: null });
    const [name, args] = rpc.mock.calls[0];
    expect(name).toBe('save_timecard_import_v1');
    expect(args).toMatchObject({ p_request_id: 'req-1', p_kind: 'misto', p_period_from: '2026-11-15', p_period_to: '2026-12-15', p_employees: 2,
      p_files: [{ name: 'ponto.pdf', status: 'ok', cards: 1, check: null }] });
    expect(args.p_payload.cards[0].days).toHaveLength(3);
    expect(args.p_compact.cards[0].days).toHaveLength(1);
    const denied = { rpc: async () => ({ data: null, error: { message: 'HR_COMMAND_DENIED' } }) };
    await expect(saveTimecardImport(result, { client: denied })).rejects.toThrow(/Sem permissão/);
  });

  it('aponta o que se perde ao trocar a carga atual', () => {
    const other = { ...card, id: '3', employee: { ...card.employee, code: '3', name: 'CARLA PROVA' } };
    const later = { ...card, period: { from: '2026-12-16', to: '2027-01-15' } };
    expect(replacementLoss(null, [card])).toBeNull();
    expect(replacementLoss([card], [card, other])).toBeNull();
    // Mês seguinte com as mesmas pessoas e matrícula com zero à esquerda: troca normal.
    expect(replacementLoss([card], [{ ...later, employee: { ...card.employee, code: '0001' } }])).toBeNull();
    expect(replacementLoss([card, other], [card])).toMatchObject({ missing: [{ code: '3', name: 'CARLA PROVA' }], losesDays: false, older: false, current: { people: 2 }, next: { people: 1 } });
    expect(replacementLoss([card], [{ ...bank, employee: card.employee }])).toMatchObject({ missing: [], losesDays: true });
    expect(replacementLoss([later], [card])).toMatchObject({ missing: [], older: true });
  });

  it('converte a carga salva para a tela, com lançamentos e histórico', () => {
    expect(resultFromImport(null)).toBeNull();
    expect(resultFromImport({ id: 'imp-1', status: 'archived', created_at: '2026-12-16T10:00:00Z', archived_at: '2026-12-17T10:00:00Z',
      payload: { compact: true, cards: [card], files: [], loadedAt: '2026-12-16T09:59:00Z' }, state: { launched: { x: 'hr-1' } } }))
      .toMatchObject({ importId: 'imp-1', status: 'archived', compact: true, stored: true, launched: { x: 'hr-1' }, links: {}, savedAt: '2026-12-16T10:00:00Z', archivedAt: '2026-12-17T10:00:00Z' });
  });
});
