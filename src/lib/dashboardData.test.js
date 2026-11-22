import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fromMock } = vi.hoisted(() => ({ fromMock: vi.fn() }));

vi.mock('@/lib/supabaseClient', () => ({
  supabase: { from: fromMock },
}));

import {
  DASHBOARD_PRODUCTION_SELECT,
  fetchDashboardProductionEntries,
  fetchDashboardDailyGoals,
  fetchDashboardGoalContext,
  fetchDashboardYearBounds,
  fetchDashboardQualityContext,
} from '@/lib/dashboardData';
import { resolveDashboardPeriod } from '@/lib/dashboardPeriod';

// Construtor encadeável e "thenable", como o do supabase-js: qualquer ponto da
// cadeia pode ser aguardado. `result` decide o que a leitura devolve.
function productionQuery(page) {
  const query = {
    select: vi.fn(),
    gte: vi.fn(),
    lt: vi.fn(),
    gt: vi.fn(),
    order: vi.fn(),
    in: vi.fn(),
    or: vi.fn(),
    not: vi.fn(),
    abortSignal: vi.fn(),
    limit: vi.fn(),
    range: vi.fn(),
    result: vi.fn().mockResolvedValue({ data: page, error: null }),
    // Como no supabase-js, a requisição parte quando a cadeia é aguardada.
    then: (resolve, reject) => Promise.resolve(query.result()).then(resolve, reject),
  };
  ['select', 'gte', 'lt', 'gt', 'order', 'in', 'or', 'not', 'abortSignal', 'limit', 'range']
    .forEach((method) => query[method].mockReturnValue(query));
  return query;
}

 describe('dashboardData', () => {
  beforeEach(() => vi.clearAllMocks());

  it('aplica o mesmo intervalo inclusivo a produção, calendário, metas e NCs', async () => {
    const period = resolveDashboardPeriod({ periodMode: 'custom', from: '2026-09-28', to: '2026-10-02' });
    const queries = {};
    fromMock.mockImplementation(table => queries[table] ||= productionQuery([]));
    const options = { period, cellNames: ['Corte'] };
    await fetchDashboardProductionEntries('2026-10-15', 'disabled', options);
    await fetchDashboardGoalContext('2026-10-15', 'disabled', options);
    await fetchDashboardQualityContext('2026-10-15', 'disabled', options);
    for (const table of ['production_entries', 'workday_calendar']) {
      expect(queries[table].gte).toHaveBeenCalledWith('date', '2026-09-28');
      expect(queries[table].lt).toHaveBeenCalledWith('date', '2026-10-03');
    }
    expect(queries.production_daily_goals.gte).not.toHaveBeenCalled();
    expect(queries.production_daily_goals.lt).toHaveBeenCalledWith('date', '2026-10-03');
    expect(queries.quality_nonconformities.gte).toHaveBeenCalledWith('created_at', '2026-09-28T03:00:00.000Z');
    expect(queries.quality_nonconformities.lt).toHaveBeenCalledWith('created_at', '2026-10-03T03:00:00.000Z');
  });

  it('carrega somente a projeção necessária e preserva o contrato do dashboard', async () => {
    const query = productionQuery([
      {
        id: 'entry-1',
        date: '2026-08-31',
        cell: 'Corte',
        produced: 10,
        created_at: '2026-08-31T12:00:00Z',
      },
    ]);
    fromMock.mockReturnValue(query);

    const rows = await fetchDashboardProductionEntries('2026-08-31', 'disabled');

    expect(fromMock).toHaveBeenCalledWith('production_entries');
    expect(query.select).toHaveBeenCalledWith(DASHBOARD_PRODUCTION_SELECT);
    expect(DASHBOARD_PRODUCTION_SELECT).not.toContain('*');
    expect(query.gte).toHaveBeenCalledWith('date', '2026-07-25');
    expect(query.lt).toHaveBeenCalledWith('date', '2026-09-02');
    expect(query.limit).toHaveBeenCalledWith(1000);
    expect(query.gt).not.toHaveBeenCalled();
    expect(rows).toEqual([
      expect.objectContaining({
        id: 'entry-1',
        created_date: '2026-08-31T12:00:00Z',
      }),
    ]);
  });

  it('mantém os campos usados pelos cálculos, unidades e exportações', () => {
    const fields = new Set(DASHBOARD_PRODUCTION_SELECT.split(','));
    [
      'date', 'shift', 'cell', 'hour', 'produced', 'target', 'scrap',
      'downtime', 'operator', 'approval_status', 'metric_unit',
      'planned_capacity', 'planned_target', 'realized_quantity',
      'sheet_count', 'edge_meters', 'pieces_quantity', 'covers_quantity',
      'notes', 'process_step', 'operation_name', 'route_name', 'source',
      'entry_mode', 'client_event_id', 'metric_name', 'created_at',
    ].forEach((field) => expect(fields.has(field)).toBe(true));
  });

  it('pagina por keyset períodos com mais de mil registros sem truncar o dashboard', async () => {
    const firstPage = Array.from({ length: 1000 }, (_, index) => ({
      id: `entry-${index}`,
      created_at: '2026-08-31T12:00:00Z',
    }));
    const secondPage = productionQuery([
      { id: 'entry-1000', created_at: '2026-08-31T12:01:00Z' },
    ]);
    const firstQuery = productionQuery(firstPage);
    fromMock
      .mockReturnValueOnce(firstQuery)
      .mockReturnValueOnce(secondPage);

    const rows = await fetchDashboardProductionEntries('2026-08-31', 'disabled');

    expect(firstQuery.gt).not.toHaveBeenCalled();
    expect(secondPage.gt).toHaveBeenCalledWith('id', 'entry-999');
    expect(rows).toHaveLength(1001);
    // Mesma ordem que o banco aplicava: data, criação e id decrescentes.
    expect(rows[0]).toEqual(expect.objectContaining({
      id: 'entry-1000',
      created_date: '2026-08-31T12:01:00Z',
    }));
  });

  it('propaga erros do Supabase sem entregar dados parciais', async () => {
    const query = productionQuery([]);
    query.result.mockResolvedValue({ data: null, error: new Error('query failed') });
    fromMock.mockReturnValue(query);

    await expect(
      fetchDashboardProductionEntries('2026-08-31', 'disabled'),
    ).rejects.toThrow('query failed');
  });
  it('carrega histórico de metas oficiais, inclusive vigências anteriores ao recorte', async () => {
    const query = productionQuery([{ id: 'goal', date: '2025-08-01', cell_name: 'Corte', metric_unit: 'sheets', target: 80 }]);
    fromMock.mockReturnValue(query);
    const goals = await fetchDashboardDailyGoals('2026-09-05', '2025');
    expect(fromMock).toHaveBeenCalledWith('production_daily_goals');
    expect(query.gte).not.toHaveBeenCalled();
    expect(query.lt).toHaveBeenCalledWith('date', '2026-01-01');
    expect(query.limit).toHaveBeenCalledWith(1000);
    expect(query.gt).not.toHaveBeenCalled();
    expect(goals[0].target).toBe(80);
  });

  it('pagina mais de 1000 metas oficiais e preserva unidade/ordem estável', async () => {
    const first = productionQuery(Array.from({ length: 1000 }, (_, i) => ({ id: String(i), cell_name: 'Bordo', metric_unit: 'meters' })));
    const second = productionQuery([{ id: 'last', cell_name: 'Corte', metric_unit: 'sheets', target: 150 }]);
    fromMock.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const rows = await fetchDashboardDailyGoals('2026-09-21', 'disabled');
    expect(rows).toHaveLength(1001);
    expect(rows.at(-1)).toMatchObject({ cell: 'Corte', metric_unit: 'sheets', target: 150 });
    expect(second.gt).toHaveBeenCalledWith('id', '999');
    expect(first.order).toHaveBeenCalledWith('id', { ascending: true });
  });
  it('erro de metas não retorna lista vazia como se não houvesse cadastro', async () => {
    const query = productionQuery([]);
    query.result.mockResolvedValue({ data: null, error: new Error('goal read failed') });
    fromMock.mockReturnValue(query);
    await expect(fetchDashboardDailyGoals('2026-09-21', 'disabled')).rejects.toThrow('goal read failed');
  });
  it('consulta calendário e metas sem aceitar um contexto parcial', async () => {
    const goals = productionQuery([{ id: 'g', cell_name: 'Bordo', target: 3000 }]);
    const calendar = productionQuery([]);
    calendar.result.mockResolvedValue({ data: null, error: new Error('calendar failed') });
    fromMock.mockImplementation((table) => table === 'production_daily_goals' ? goals : calendar);
    await expect(fetchDashboardGoalContext('2026-09-21', 'disabled')).rejects.toThrow('calendar failed');
  });

  it('escopo vazio impede consultas de produção, metas, calendário e anos', async () => {
    expect(await fetchDashboardProductionEntries('2026-09-21', 'disabled', { cellNames: [] })).toEqual([]);
    expect(await fetchDashboardGoalContext('2026-09-21', 'disabled', { cellNames: [] })).toEqual({ goals: [], calendar: [], machineGoals: [], range: null });
    expect(await fetchDashboardYearBounds({ cellNames: [] })).toEqual({ oldestDate: undefined, newestDate: undefined });
    expect(await fetchDashboardQualityContext('2026-09-21', 'disabled', { cellNames: [] })).toEqual([]);
    expect(fromMock).not.toHaveBeenCalled();
  });
  it('filtra produção e anos por células do setor no servidor, preservando nomes legados', async () => {
    const query = productionQuery([]);
    fromMock.mockReturnValue(query);
    await fetchDashboardProductionEntries('2026-09-21', 'disabled', { cellNames: ['Furação '] });
    await fetchDashboardYearBounds({ cellNames: ['Furação '] });
    expect(query.in).toHaveBeenCalledTimes(3);
    expect(query.in).toHaveBeenCalledWith('cell', ['Furação ', 'Furação']);
  });
  it('escopo de metas inclui calendário global sem buscar células de outros setores', async () => {
    const goals = productionQuery([]), calendar = productionQuery([]);
    fromMock.mockImplementation((table) => table === 'production_daily_goals' ? goals : calendar);
    await fetchDashboardGoalContext('2026-09-21', 'disabled', { cellNames: ['Corte', 'Bordo'] });
    expect(goals.in).toHaveBeenCalledWith('cell_name', ['Corte', 'Bordo']);
    expect(calendar.or).toHaveBeenCalledWith('cell.is.null,cell.eq."",cell.in.("Corte","Bordo")');
  });
  it('escapa pontuação de nomes no filtro PostgREST de calendário', async () => {
    const query = productionQuery([]);
    fromMock.mockReturnValue(query);
    await fetchDashboardGoalContext('2026-09-21', 'disabled', { cellNames: ['Célula "A", 1'] });
    expect(query.or).toHaveBeenCalledWith('cell.is.null,cell.eq."",cell.in.("Célula \\"A\\", 1")');
  });

  it('consulta NCs somente no dia operacional selecionado, em São Paulo', async () => {
    const query = productionQuery([{ id: 'nc-1', cell_name: 'Usinagem CNC', quantity: 2, status: 'open' }]);
    fromMock.mockReturnValue(query);
    const rows = await fetchDashboardQualityContext('2026-09-05', 'disabled', { cellNames: ['Usinagem CNC'] });
    expect(fromMock).toHaveBeenCalledWith('quality_nonconformities');
    expect(query.gte).toHaveBeenCalledWith('created_at', '2026-09-05T03:00:00.000Z');
    expect(query.lt).toHaveBeenCalledWith('created_at', '2026-09-06T03:00:00.000Z');
    expect(query.in).toHaveBeenCalledWith('cell_name', ['Usinagem CNC']);
    expect(query.order).toHaveBeenCalledWith('id', { ascending: true });
    expect(rows).toHaveLength(1);
  });
  it('carrega NCs do ano inteiro sem confundir seleção diária nem fim do ano', async () => {
    const query = productionQuery([]);
    fromMock.mockReturnValue(query);
    await fetchDashboardQualityContext('2026-09-05', '2024');
    expect(query.gte).toHaveBeenCalledWith('created_at', '2024-01-01T03:00:00.000Z');
    expect(query.lt).toHaveBeenCalledWith('created_at', '2025-01-01T03:00:00.000Z');
    await fetchDashboardQualityContext('2026-12-31', 'disabled');
    expect(query.lt).toHaveBeenCalledWith('created_at', '2027-01-01T03:00:00.000Z');
  });
  it('pagina NCs e não retorna total parcial quando a segunda página falha', async () => {
    const first = productionQuery(Array.from({ length: 1000 }, (_, id) => ({ id })));
    const second = productionQuery([]);
    second.result.mockResolvedValue({ data: null, error: new Error('Sem acesso') });
    fromMock.mockReturnValueOnce(first).mockReturnValueOnce(second);
    await expect(fetchDashboardQualityContext('2026-09-05', 'disabled')).rejects.toThrow('Sem acesso');
    expect(second.gt).toHaveBeenCalledWith('id', 999);
  });
  it('rejeita datas inválidas antes de consultar NCs', async () => {
    await expect(fetchDashboardQualityContext('2026-02-31', 'disabled')).rejects.toThrow('Data inválida');
    expect(fromMock).not.toHaveBeenCalled();
  });

});


describe('barreira do escopo entre páginas do painel', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['produção', fetchDashboardProductionEntries],
    ['metas', fetchDashboardDailyGoals],
    ['qualidade', fetchDashboardQualityContext],
  ])('interrompe %s antes da segunda página e repassa o AbortSignal', async (_name, fetchRows) => {
    const signal = new AbortController().signal;
    let current = true;
    const query = productionQuery([]);
    query.result.mockImplementation(async () => {
      current = false;
      return { data: Array.from({ length: 1000 }, (_, id) => ({ id })), error: null };
    });
    fromMock.mockReturnValue(query);
    await expect(fetchRows('2026-10-20', 'disabled', {
      signal, assertScope: () => { if (!current) throw new Error('scope changed'); },
    })).rejects.toThrow('scope changed');
    expect(query.abortSignal).toHaveBeenCalledWith(signal);
    expect(query.result).toHaveBeenCalledTimes(1);
    expect(fromMock).toHaveBeenCalledTimes(1);
  });

  it('não inicia o limite seguinte após mudar a identidade da leitura anterior', async () => {
    let current = true;
    const query = productionQuery([]);
    query.result.mockImplementation(async () => { current = false; return { data: [], error: null }; });
    fromMock.mockReturnValue(query);
    await expect(fetchDashboardYearBounds({ assertScope: () => { if (!current) throw new Error('scope changed'); } })).rejects.toThrow('scope changed');
    expect(fromMock).toHaveBeenCalledTimes(1);
  });

  it('metas, calendário e metas por máquina partem juntos, mas nenhum pede outra página após mudar o escopo', async () => {
    let current = true;
    const query = productionQuery([]);
    query.result.mockImplementation(async () => {
      current = false;
      return { data: Array.from({ length: 1000 }, (_, id) => ({ id })), error: null };
    });
    fromMock.mockReturnValue(query);
    await expect(fetchDashboardGoalContext('2026-10-20', 'disabled', {
      assertScope: () => { if (!current) throw new Error('scope changed'); },
    })).rejects.toThrow('scope changed');
    expect(fromMock.mock.calls.length).toBeLessThanOrEqual(3);
    expect(query.gt).not.toHaveBeenCalled();
  });

  it('rejeita sinal cancelado antes de enviar qualquer requisição', async () => {
    const controller = new AbortController(); controller.abort();
    await expect(fetchDashboardProductionEntries('2026-10-20', 'disabled', { signal: controller.signal })).rejects.toThrow();
    expect(fromMock).not.toHaveBeenCalled();
  });
});
