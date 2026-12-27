import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { invalidateExternalPackagingQueries } from '@/lib/externalPackagingInvalidation.mjs';
import { REPORT_TIME_ZONE } from '@/lib/reports/reportDataUtils';

const mocks = vi.hoisted(() => ({ production: vi.fn(), goals: vi.fn(), report: vi.fn(), quality: vi.fn(), external: vi.fn(), facts: vi.fn() }));
vi.mock('@/lib/dashboardData', () => ({ fetchDashboardProductionEntries: mocks.production, fetchDashboardGoalContext: mocks.goals, fetchDashboardQualityContext: mocks.quality, fetchDashboardYearBounds: async () => ({ oldestDate: '2025-01-01', newestDate: '2026-12-31' }) }));
vi.mock('@/lib/dashboardExternalCompletion', () => ({ fetchDashboardExternalCompletionMetrics: mocks.external }));
vi.mock('@/lib/localDb', () => ({ base44: { entities: { Occurrence: { filter: async () => [] } } } }));
vi.mock('@/lib/reports/productionReportData', () => ({ fetchProductionReportSnapshot: mocks.report }));
vi.mock('@/lib/oeeFacts', () => ({ fetchOeeFacts: mocks.facts }));
vi.mock('@/hooks/useCells', () => ({ HOURS_KEY: {}, useCells: () => ({ activeCells: ['Corte', 'Bordo', 'Embalagem', 'Furação'].map(name => ({ name, shift_hours: { shift1: 8 } })), getCell: name => ({ name, sourceName: name === 'Furação' ? 'Furação ' : name, shift_hours: { shift1: 8 } }) }) }));
vi.mock('@/hooks/useTheme', () => ({ useTheme: () => ['light', vi.fn()] }));
vi.mock('@/lib/KioskContext', () => ({ useKiosk: () => ({ kiosk: false, toggleKiosk: vi.fn() }) }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'filter-test-admin', name: 'Teste', role: 'admin', active: true } }) }));
vi.mock('@/hooks/useSectors', () => ({ useSectors: () => ({ sectors: [
  { id: 'machining', name: 'Usinagem', active: true, cells: [{ name: 'Corte' }, { name: 'Bordo' }] },
  { id: 'packing', name: 'Embalagem', active: true, cells: [{ name: 'Embalagem' }] },
], isAdmin: true, accessEnforced: true, isLoading: false, error: null }) }));
const layout = vi.hoisted(() => ({ hidden: [] }));
vi.mock('@/hooks/useDashboardLayout', () => ({ useDashboardLayout: (order) => ({ order, hidden: layout.hidden, sizes: {}, ready: true }) }));
vi.mock('@/hooks/usePerformanceAlert', () => ({ usePerformanceAlert: vi.fn() }));
vi.mock('@/hooks/useEfficiencyDropAlert', () => ({ useEfficiencyDropAlert: vi.fn() }));
vi.mock('@/hooks/useLowEfficiencyAlert', () => ({ useLowEfficiencyAlert: () => ({ open: false, alerts: [], dismiss: vi.fn() }) }));
vi.mock('@/components/dashboard/LowEfficiencyAlertModal', () => ({ default: () => null }));
vi.mock('@/components/dashboard/CellReportButton', () => ({ default: () => null }));
vi.mock('@/components/dashboard/DashboardProductivityPanel', () => ({ default: ({ analysis }) => <output data-testid="physical-analysis">{JSON.stringify(analysis.entries)}</output> }));
vi.mock('@/components/dashboard/DashboardLayoutSettings', () => ({ default: () => null }));
vi.mock('@/components/dashboard/SortablePanels', () => ({ default: ({ panels }) => <div>{panels.map((p) => <section key={p.id} data-testid={p.id}>{p.node}</section>)}</div> }));
vi.mock('@/components/dashboard/GeneralLotProgressPanel', async importOriginal => ({
  ...await importOriginal(),
  default: ({ operational, scopeKey }) => <output data-testid="lot-scope">{JSON.stringify({ operational, scopeKey })}</output>,
}));
// Fluxo dos lotes (mesmas leituras da Central): vazio aqui; o teste confere o recorte pedido.
const flowCalls = vi.hoisted(() => []);
vi.mock('@/hooks/useShiftLotFlow', () => ({ useShiftLotFlow: (args) => {
  flowCalls.push(args);
  return { summary: { data: null }, routes: {}, routeErrors: {}, orders: { data: [] }, stalled: null, machineSources: { data: null },
    replacementAgeByLot: new Map(), loading: false, error: false, updatedAt: 0 };
} }));
vi.mock('@/components/dashboard/GoalPeriodSummary', () => ({ default: ({ analysis }) => <output data-testid="monthly-values">{JSON.stringify(analysis.units[0] || {})}</output> }));
vi.mock('@/components/dashboard/ExportMenu', () => ({ default: ({ entries }) => <output data-testid="dashboard-export">{JSON.stringify(entries)}</output> }));
vi.mock('@/components/reports/ExportReportMenu', () => ({ default: ({ report, disabled }) => <output data-testid="report-export" data-disabled={disabled}>{JSON.stringify(report?.tables[0].rows || [])}</output> }));
vi.mock('@/components/trend/ExportTrendButton', () => ({ default: () => null }));
// Drawings are replaced with their input data; selectors, React state, queries and calculations are real.
vi.mock('recharts', () => {
  const Chart = ({ data }) => <output data-testid="chart-data">{JSON.stringify(data)}</output>;
  const Empty = () => null;
  return { ResponsiveContainer: ({ children }) => <div>{children}</div>, ComposedChart: Chart, BarChart: Chart, LineChart: Chart, AreaChart: Chart,
    Bar: Empty, Line: Empty, Area: Empty, XAxis: Empty, YAxis: Empty, Tooltip: Empty, Legend: Empty, LabelList: Empty, CartesianGrid: Empty, ReferenceLine: Empty, Rectangle: Empty, PieChart: Empty, Pie: Empty, Cell: Empty };
});

import Dashboard from './Dashboard';
import Reports from './Reports';
import OEE from './OEE';

const row = (date, cell, produced, shift = '1º Turno', extra = {}) => ({ date, cell, produced, target: produced * 2, shift, hour: '08:00', scrap: 0, downtime: 0, lot_id: `${cell}-${date}-${shift}`, ...extra });
const entries = [row('2026-08-01', 'Corte', 10), row('2026-08-01', 'Corte', 30, '2º Turno'), row('2026-08-01', 'Bordo', 200), row('2026-08-01', 'Embalagem', 50), row('2026-08-02', 'Corte', 90), row('2025-08-01', 'Corte', 7), row('2026-08-01', 'Corte', 999, '1º Turno', { approval_status: 'reversed' })];
const data = (testId) => JSON.parse(screen.getByTestId(testId).textContent);
// Cards por etapa do modo dia: um por célula e unidade (Corte em chapas, Bordo em metros, demais em peças).
const stageCard = (cell, unit = 'pieces') => document.querySelector(`[data-stage-card="${cell}"][data-unit="${unit}"]`);
const stageValue = (cell, unit) => stageCard(cell, unit)?.querySelector('[data-stage-value]');
function mount(Page, initialEntries = ['/'], client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })) {
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={initialEntries}><Page /></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}
async function selectRadix(label, text) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'Enter', code: 'Enter' });
  fireEvent.click(await screen.findByRole('option', { name: text, exact: true }));
}
beforeEach(() => {
  layout.hidden = [];
  mocks.facts.mockReset().mockResolvedValue({ stops: [], rejects: [], machines: [], machineGoals: [], unavailable: [] });
  flowCalls.length = 0;
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() });
  HTMLElement.prototype.hasPointerCapture = () => false;
  HTMLElement.prototype.setPointerCapture = () => {};
  HTMLElement.prototype.releasePointerCapture = () => {};
  mocks.production.mockImplementation(async (date, year, options = {}) => entries.filter(e => (options.cellNames === undefined || options.cellNames.includes(e.cell)) && (options.period ? e.date >= options.period.from && e.date <= options.period.to : year !== 'disabled' ? e.date.startsWith(year) : e.date.slice(0, 7) === date.slice(0, 7))));
  mocks.quality.mockResolvedValue([]);
  mocks.external.mockResolvedValue({ version: 1, entries: [], cutting: [], coverage: {}, warnings: [] });
  // The new context uses registry goals, not the target stored on each reading.
  // Explicit weekend overrides keep this original Aug 1/2 filter fixture productive.
  mocks.goals.mockResolvedValue({
    goals: entries.filter(e => e.approval_status !== 'reversed').map((e, i) => ({
      id: `registered-${i}`, date: e.date, cell_name: e.cell, shift: e.shift,
      metric_unit: e.cell === 'Corte' ? 'sheets' : e.cell === 'Bordo' ? 'meters' : 'pieces', target: e.target,
    })),
    calendar: ['2026-08-01', '2026-08-02'].map(date => ({ date, is_workday: true })),
  });
  mocks.report.mockImplementation(async ({ period, filters = {} }) => ({ period, filters, generatedAt: '2026-09-05T12:00:00Z', comparisonPeriod: null, comparisonEntries: [], goalContext: await mocks.goals(), entries: entries.filter(e => e.date >= period.from && e.date <= period.to && (!filters.cell || filters.cell === 'all' || e.cell === filters.cell) && (!filters.shift || filters.shift === 'all' || e.shift === filters.shift)) }));
});

describe('filtros conectados aos indicadores e gráficos', () => {
  it('o botão de relatórios manuais atualiza cards, gráficos e exportações sem depender de CSV', async () => {
    const manual = row('2026-08-01', 'Embalagem', 2279, '1º Turno', { source: 'manual_daily_report', is_manual: true, metric_unit: 'pieces' });
    mocks.production.mockResolvedValue([...entries, manual]);
    mocks.external.mockRejectedValue(new Error('CSV indisponível'));
    const user = mount(Dashboard, ['/?origin=manual_reports']);
    fireEvent.change(screen.getByLabelText('Data do painel'), { target: { value: '2026-08-01' } });
    await waitFor(() => expect(data('dashboard-export').map(e => e.source)).toEqual(['manual_daily_report']));
    await waitFor(() => expect(stageValue('Embalagem')).toHaveTextContent(/^2\.279$/));
    expect(screen.getByRole('button', { name: 'Relatórios manuais', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(mocks.external).not.toHaveBeenCalled();
    await user.selectOptions(screen.getByLabelText('Origem da produção'), 'recorded');
    await waitFor(() => expect(data('dashboard-export').some(e => e.source === 'manual_daily_report')).toBe(false));
    expect(mocks.external).not.toHaveBeenCalled();
  });

  it.each(['official_missing_csv', 'admin_production_confirmation'])('inclui %s nos cards sem atribuir turno nem contaminar o OEE', async source => {
    const csv = { id: 'csv-cut', date: '2026-08-01', hour: '10:00', cell: 'Corte', shift: 'Não informado no arquivo', source,
      entry_mode: 'external_completion', metric_unit: 'pieces', produced: 2096, pieces_quantity: 2096, measurement_complete: true };
    mocks.external.mockResolvedValue({ version: 1, entries: [csv], cutting: [], coverage: {}, warnings: [] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    mount(Dashboard, ['/'], client);
    fireEvent.change(screen.getByLabelText('Data do painel'), { target: { value: '2026-08-01' } });
    await selectRadix('Célula do painel', 'Corte');
    await waitFor(() => expect(data('dashboard-export').map((entry) => entry.produced)).toEqual([2096]));
    await waitFor(() => expect(stageValue('Corte')).toHaveTextContent(/^2\.096$/));
    // Tocar na etapa abre a produção dela por hora: a baixa entra na hora da confirmação.
    fireEvent.click(stageCard('Corte'));
    expect(stageCard('Corte')).toHaveAttribute('aria-pressed', 'true');
    const hourly = JSON.parse(screen.getByTestId('hourly').querySelector('output').textContent);
    expect(hourly).toEqual([{ hour: '10:00', volume: 2096, accumulated: 2096 }]);
    expect(data('physical-analysis').some((entry) => entry.source === source)).toBe(false);
    expect(stageCard('Corte')).toHaveTextContent('Baixa sem turno informado');
    expect(screen.getByLabelText('Origem das baixas confirmadas')).toHaveTextContent('hora indicam a confirmação');
    const query = client.getQueryCache().findAll({ queryKey: ['dashboard-external-completion'], type: 'active' })[0];
    expect(query.meta).toEqual({
      revisionTracked: true,
      recoveryStaleTimeMs: 60_000,
      manualRecoveryOnError: true,
      minRefreshIntervalMs: 60_000,
      errorRecoveryIntervalMs: expect.any(Function),
    });
    // The selected day and the earlier history are separate active projections.
    const activeCsvQueries = client.getQueryCache().findAll({ queryKey: ['dashboard-external-completion'], type: 'active' });
    expect(activeCsvQueries.map(active => active.queryKey[1]).sort()).toEqual(['history', 'selected-period']);
    await waitFor(() => expect(activeCsvQueries.every(active => active.state.fetchStatus === 'idle')).toBe(true));
    const before = mocks.external.mock.calls.length;
    await act(async () => {
      for (let event = 0; event < 10; event++) await client.invalidateQueries({ queryKey: ['production'] });
    });
    expect(mocks.external.mock.calls).toHaveLength(before);
    expect(stageValue('Corte')).toHaveTextContent(/^2\.096$/);
    mocks.external.mockResolvedValue({ version: 1, entries: [{ ...csv, produced: 2097, pieces_quantity: 2097 }], cutting: [], coverage: {}, warnings: [] });
    await act(async () => { expect(await invalidateExternalPackagingQueries(client)).toBe(true); });
    await waitFor(() => expect(stageValue('Corte')).toHaveTextContent(/^2\.097$/));
    expect(mocks.external.mock.calls).toHaveLength(before + activeCsvQueries.length);
    expect(mocks.external.mock.calls.slice(before).map(([, , options]) => options.dateRange))
      .toEqual(expect.arrayContaining(activeCsvQueries.map(active => active.queryKey.at(-1))));
    await selectRadix('Turno do painel', '1º Turno');
    await waitFor(() => expect(data('dashboard-export').every((entry) => entry.source !== 'official_missing_csv')).toBe(true));
    expect(screen.getByLabelText('Origem das baixas confirmadas')).toHaveTextContent('O turno selecionado exclui');
  });

  it('com o acompanhamento mensal escondido, o histórico de CSV cobre só os 6 dias dos minigráficos', async () => {
    layout.hidden = ['monthlyTracker'];
    mount(Dashboard);
    fireEvent.change(screen.getByLabelText('Data do painel'), { target: { value: '2026-08-19' } });
    await waitFor(() => expect(mocks.external.mock.calls.map(([, , options]) => options.dateRange))
      .toEqual(expect.arrayContaining([{ from: '2026-08-13', to: '2026-08-18' }])));
    expect(mocks.external.mock.calls.map(([, , options]) => options.dateRange.from).every(from => from >= '2026-08-13')).toBe(true);
    expect(await screen.findByText(/Minigráficos dos últimos 7 dias/)).toBeInTheDocument();
  });

  it('CSV participa do mês e período e é consultado outra vez na atualização manual', async () => {
    const csv = { id: 'csv-cut', date: '2026-08-02', hour: '10:00', cell: 'Corte', shift: 'Não informado no arquivo', source: 'official_missing_csv',
      entry_mode: 'external_completion', metric_unit: 'pieces', produced: 2096, pieces_quantity: 2096 };
    mocks.external.mockResolvedValue({ version: 1, entries: [csv], cutting: [], coverage: {}, warnings: [] });
    mount(Dashboard);
    await selectRadix('Período do painel', 'Mês');
    fireEvent.change(screen.getByLabelText('Mês do painel'), { target: { value: '2026-08' } });
    await selectRadix('Célula do painel', 'Corte');
    await waitFor(() => expect(data('dashboard-export').some((entry) => entry.id === 'csv-cut')).toBe(true));
    expect(data('monthly-values').produced).toBe(2096);
    const before = mocks.external.mock.calls.length;
    await waitFor(() => expect(screen.getByRole('button', { name: 'Atualizar produção e metas' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar produção e metas' }));
    await waitFor(() => expect(mocks.external.mock.calls.length).toBeGreaterThan(before));
    await selectRadix('Período do painel', 'Período personalizado');
    fireEvent.change(screen.getByLabelText('Data inicial do painel'), { target: { value: '2026-08-01' } });
    fireEvent.change(screen.getByLabelText('Data final do painel'), { target: { value: '2026-08-01' } });
    await waitFor(() => expect(data('dashboard-export').every((entry) => entry.id !== 'csv-cut')).toBe(true));
  });

  it('falha na projeção CSV é visível e não invalida o OEE dos apontamentos', async () => {
    mocks.external.mockRejectedValue(new Error('CSV timeout'));
    mount(Dashboard);
    fireEvent.change(screen.getByLabelText('Data do painel'), { target: { value: '2026-08-01' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Baixas por CSV e encerramento administrativo pendentes.');
    await waitFor(() => expect(data('dashboard-export').map((entry) => entry.produced)).toEqual([10, 30]));
    expect(data('physical-analysis').map((entry) => entry.produced)).toEqual([10, 30]);
    // O volume dos apontamentos continua visível; o percentual da meta fica suspenso até as baixas voltarem.
    expect(stageValue('Corte', 'sheets')).toHaveTextContent(/^40$/);
    expect(stageCard('Corte', 'sheets')).toHaveTextContent('Indisponível');
    expect(stageCard('Corte', 'sheets').querySelector('[data-stage-reason="unavailable"]')).not.toBeNull();
    expect(stageCard('Corte', 'sheets')).not.toHaveTextContent('% da meta');
  });

  it('Painel aplica dia, turno, célula, unidade e ano aos gráficos e às exportações', async () => {
    const user = mount(Dashboard);
    fireEvent.change(screen.getByLabelText('Data do painel'), { target: { value: '2026-08-01' } });
    await waitFor(() => expect(data('dashboard-export').reduce((s, e) => s + e.produced, 0)).toBe(40));
    expect(data('monthly-values').produced).toBe(40); // não inclui 90 do dia seguinte
    await waitFor(() => expect(data('monthly-values').target).toBe(80)); // dois turnos, uma meta por turno
    expect(JSON.parse(screen.getByTestId('hourly').querySelector('output').textContent)[0].volume).toBe(40);
    await selectRadix('Turno do painel', '1º Turno');
    await waitFor(() => expect(data('dashboard-export').map(e => e.produced)).toEqual([10]));
    // Tocar na etapa escolhe a unidade da exportação e do gráfico por hora (antes, a aba "metros").
    await user.click(stageCard('Bordo', 'meters'));
    expect(data('dashboard-export').map(e => e.produced)).toEqual([200]);
    expect(stageCard('Bordo', 'meters')).toHaveAttribute('aria-pressed', 'true');
    expect(stageCard('Bordo', 'meters')).toHaveTextContent('50% da meta de 400 metros');
    // Dia já encerrado: fecha como meta não alcançada, sem projeção de ritmo.
    expect(stageCard('Bordo', 'meters')).toHaveTextContent('Meta não alcançada');
    expect(screen.getByRole('region', { name: 'Resumo do dia' })).toHaveTextContent('Etapas com meta atingida0de 3dia encerrado');
    expect(JSON.parse(screen.getByTestId('hourly').querySelector('output').textContent)[0].volume).toBe(200);
    // Dia que não é hoje: a faixa de lotes em andamento e a matriz não aparecem.
    expect(screen.queryByTestId('lotMatrix')).not.toBeInTheDocument();
    await selectRadix('Célula do painel', 'Corte');
    expect(data('dashboard-export').map(e => e.produced)).toEqual([10]);
    fireEvent.change(screen.getByLabelText('Data do painel'), { target: { value: '2026-08-02' } });
    await waitFor(() => expect(data('dashboard-export').map(e => e.produced)).toEqual([90]));
    await selectRadix('Período do painel', 'Ano');
    await selectRadix('Filtro de ano', 'Resumo anual · 2025');
    await waitFor(() => expect(data('dashboard-export').map(e => e.produced)).toEqual([7]));
    const annual = JSON.parse(screen.getByTestId('monthlyTracker').querySelector('output').textContent);
    expect(annual.find(m => m.label === 'Ago').produced).toBe(7);
    expect(mocks.goals).toHaveBeenCalledWith('2026-08-02', '2025', expect.objectContaining({ cellNames: undefined }));
  });

  it('Painel aplica mês e período personalizado aos resultados sem incluir dias externos', async () => {
    mount(Dashboard);
    await selectRadix('Período do painel', 'Mês');
    fireEvent.change(screen.getByLabelText('Mês do painel'), { target: { value: '2026-08' } });
    await waitFor(() => expect(data('dashboard-export').map(e => e.produced)).toEqual([10, 30, 90]));
    expect(data('monthly-values').produced).toBe(130);
    expect(screen.queryByTestId('hourly')).not.toBeInTheDocument();
    await selectRadix('Período do painel', 'Período personalizado');
    fireEvent.change(screen.getByLabelText('Data inicial do painel'), { target: { value: '2026-08-02' } });
    fireEvent.change(screen.getByLabelText('Data final do painel'), { target: { value: '2026-08-02' } });
    await waitFor(() => expect(data('dashboard-export').map(e => e.produced)).toEqual([90]));
    fireEvent.change(screen.getByLabelText('Data final do painel'), { target: { value: '2026-08-01' } });
    expect(screen.getByRole('alert')).toHaveTextContent('data final');
    expect(screen.queryByTestId('monthlyTracker')).not.toBeInTheDocument();
    expect(screen.queryByTestId('executive-kpis')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Atualizar produção e metas' })).toBeDisabled();
  });

  it('Quiosque aplica a célula escolhida e permite voltar a todas', async () => {
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: REPORT_TIME_ZONE });
    mocks.production.mockResolvedValue(entries.filter(e => e.date === '2026-08-01').map(e => ({ ...e, date: today })));
    const user = mount(() => <Dashboard kioskModeOverride />);
    // A TV do dia passa pelas páginas do fluxo; a de etapas segue a célula escolhida.
    for (let page = 0; page < 10 && !document.querySelector('.lf-flow-tv-stages'); page += 1)
      await user.click(screen.getByRole('button', { name: 'Próximo', exact: true }));
    await waitFor(() => expect(stageValue('Corte', 'sheets')).toHaveTextContent(/^40$/));
    expect(stageValue('Bordo', 'meters')).toHaveTextContent(/^200$/);
    await selectRadix('Célula do quiosque', 'Bordo');
    await waitFor(() => expect(stageCard('Corte', 'sheets')).toBeNull());
    expect(stageValue('Bordo', 'meters')).toHaveTextContent(/^200$/);
    await selectRadix('Célula do quiosque', 'Todas as células');
    await waitFor(() => expect(stageValue('Corte', 'sheets')).toHaveTextContent(/^40$/));
    expect(document.querySelectorAll('[data-stage-card]')).toHaveLength(3);
    // Os lotes do dia mantêm o setor autorizado, independentemente da célula da TV.
    expect(flowCalls.at(-1)).toMatchObject({ scope: expect.objectContaining({ id: 'all' }), lots: true, withMachines: true });
  });
  it('modo TV mantém as baixas nos cards e gráficos sem mostrar o aviso de CSV', async () => {
    const today = new Date().toLocaleDateString('sv-SE', { timeZone: REPORT_TIME_ZONE });
    mocks.production.mockResolvedValue([row(today, 'Corte', 40, '1º Turno', { metric_unit: 'pieces', pieces_quantity: 40, source: 'collection_fabric_v3' })]);
    mocks.external.mockResolvedValue({ version: 1, entries: [{ id: 'csv-tv', date: today, hour: '10:00', cell: 'Corte', shift: 'Não informado no arquivo', source: 'official_missing_csv', entry_mode: 'external_completion', produced: 100, pieces_quantity: 100, metric_unit: 'pieces', is_additive: true, _externalCompletion: true }], cutting: [], coverage: {}, warnings: ['Data da conciliação'] });
    const user = mount(() => <Dashboard kioskModeOverride />);
    for (let page = 0; page < 10 && !document.querySelector('.lf-flow-tv-stages'); page += 1)
      await user.click(screen.getByRole('button', { name: 'Próximo', exact: true }));
    await waitFor(() => expect(stageValue('Corte')).toHaveTextContent(/^140$/));
    expect(screen.queryByLabelText('Origem das baixas confirmadas')).not.toBeInTheDocument();
    expect(screen.queryByText('Informações das baixas por CSV')).not.toBeInTheDocument();
    expect(screen.queryByText(/Os cards e gráficos somam/)).not.toBeInTheDocument();
  });

  it('trocar setor recupera uma unidade com produção quando a unidade anterior não existe no novo recorte', async () => {
    const user = mount(Dashboard);
    fireEvent.change(screen.getByLabelText('Data do painel'), { target: { value: '2026-08-01' } });
    await waitFor(() => expect(data('dashboard-export').map(e => e.produced)).toEqual([10, 30]));
    await user.click(stageCard('Bordo', 'meters'));
    expect(data('dashboard-export').map(e => e.produced)).toEqual([200]);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Setor do painel' }), 'packing');
    await waitFor(() => expect(data('dashboard-export').map(e => e.produced)).toEqual([50]));
    // A etapa de metros não existe no novo setor: volta para a unidade com produção.
    expect(stageCard('Bordo', 'meters')).toBeNull();
    expect(stageValue('Embalagem')).toHaveTextContent(/^50$/);
    expect(mocks.production).toHaveBeenCalledWith('2026-08-01', 'disabled', expect.objectContaining({ cellNames: ['Embalagem'] }));
    expect(mocks.quality).toHaveBeenCalledWith('2026-08-01', 'disabled', expect.objectContaining({ cellNames: ['Embalagem'] }));
    // Os lotes do dia seguem o setor escolhido; em um dia que não é hoje, não há lotes em andamento.
    expect(flowCalls.at(-1)).toMatchObject({ userId: 'filter-test-admin', scope: expect.objectContaining({ id: 'packing' }), lots: false });
  });

  it('Relatórios mantém gráficos, tabela e arquivo no recorte e não troca a unidade quando ele está vazio', async () => {
    const user = mount(Reports);
    fireEvent.change(screen.getByLabelText('De'), { target: { value: '2026-08-01' } });
    fireEvent.change(screen.getByLabelText('Até'), { target: { value: '2026-08-01' } });
    await waitFor(() => expect(data('report-export').map(e => e.produced)).toEqual([10, 30]));
    await user.click(screen.getByRole('button', { name: 'metros', exact: true }));
    expect(data('report-export').map(e => e.produced)).toEqual([200]);
    expect(JSON.parse(screen.getAllByTestId('chart-data')[0].textContent)[0].produced).toBe(200);
    expect(screen.getAllByRole('table')[0]).toHaveTextContent('Bordo');
    expect(screen.getAllByRole('table')[0]).not.toHaveTextContent('Corte');
    fireEvent.change(screen.getByLabelText('Turno do relatório'), { target: { value: '2º Turno' } });
    await waitFor(() => expect(data('report-export')).toEqual([]));
    expect(screen.getByRole('button', { name: 'metros', exact: true })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('chart-data')).not.toBeInTheDocument();
    expect(screen.getByTestId('report-export')).toHaveAttribute('data-disabled', 'true');
    await user.click(await screen.findByRole('button', { name: 'chapas', exact: true }));
    expect(data('report-export').map(e => e.produced)).toEqual([30]);
  });

  it('OEE abre e informa ausência de produção em vez de mostrar zero como resultado confirmado', async () => {
    mocks.report.mockResolvedValue({ entries: [], goalContext: { goals: [], calendar: [], status: 'ready' } });
    mount(OEE);
    await screen.findByRole('heading', { name: /^Nenhuma produção em / });
    expect(screen.queryByText(/^0([.,]0)?%$/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Atualizar OEE' })).toBeEnabled();
  });

  it('OEE calcula coleta automática por capacidade em peças e permite atualizar a consulta', async () => {
    const entry = { date: '2026-10-01', cell: 'Corte', shift: '1º Turno', produced: 80, pieces_quantity: 80, metric_unit: 'pieces', _reportedUnit: 'sheets', source: 'collection_fabric_v3', scrap: 20, downtime: 60 };
    mocks.report.mockImplementation(async () => ({ entries: [entry], goalContext: {
      goals: [{ id: 'g', date: entry.date, cell_name: 'Corte', shift: entry.shift, metric_unit: 'pieces', target: 90, capacity: 200 }], calendar: [], status: 'ready',
    } }));
    const user = mount(OEE);
    fireEvent.change(screen.getByLabelText('Data do painel'), { target: { value: entry.date } });
    await selectRadix('Célula do painel', 'Corte');
    await selectRadix('Turno do painel', '1º Turno');
    // 80 boas de 200 por turno = 40%; 80 boas e 20 refugadas = 80% de qualidade.
    await waitFor(() => expect(data('report-export')[0]).toMatchObject({ cell: 'Corte', oee: expect.closeTo(0.4, 5), quality: expect.closeTo(0.8, 5), downtimeMin: 60, basis: 'Registrado' }));
    expect(screen.getByRole('button', { name: 'Ver só Corte, OEE 40%' })).toBeInTheDocument();
    const calls = mocks.report.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Atualizar OEE' }));
    await waitFor(() => expect(mocks.report.mock.calls.length).toBeGreaterThan(calls));
  });

  it('OEE consulta o nome original de uma célula legada com espaço no fim', async () => {
    const user = mount(OEE);
    await selectRadix('Célula do painel', 'Furação');
    await waitFor(() => expect(mocks.report).toHaveBeenCalledWith(expect.objectContaining({ filters: { cell: 'Furação ', shift: 'all', origin: 'all' } })));
    await user.click(screen.getByRole('button', { name: 'Atualizar OEE' }));
  });

  it('OEE manual preserva volume e origem no arquivo e avisa que paradas e reprovas não informadas foram presumidas', async () => {
    const date = '2026-10-21';
    const manual = { date, cell: 'Embalagem', shift: '1º Turno', metric_unit: 'pieces', pieces_quantity: 120, produced: 120,
      source: 'manual_daily_report', scrap: 0, downtime: 0 };
    const scan = { ...manual, source: 'collection_fabric_v3', pieces_quantity: 80, produced: 80, scrap: 10, downtime: 30 };
    mocks.report.mockImplementation(async ({ filters }) => ({ entries: filters.origin === 'manual_reports' ? [manual] : [scan, manual], goalContext: {
      goals: [{ id: 'g', date, cell_name: 'Embalagem', shift: manual.shift, metric_unit: 'pieces', target: 200, capacity: 400 }], calendar: [], status: 'ready',
    } }));
    const user = mount(OEE);
    fireEvent.change(screen.getByLabelText('Data do painel'), { target: { value: date } });
    await waitFor(() => expect(data('report-export')[0]).toMatchObject({ produced: 200, scrap: 10, downtimeMin: 30, remarks: expect.stringContaining('relatório manual') }));
    await user.selectOptions(screen.getByLabelText('Origem da produção'), 'manual_reports');
    await waitFor(() => expect(data('report-export')[0]).toMatchObject({ produced: 120, production_origin: 'Relatórios manuais', basis: 'Estimado' }));
    expect(data('report-export')[0].remarks).toMatch(/Nenhuma parada registrada.*Nenhuma peça reprovada registrada/);
    expect(screen.getByText('Estimado')).toBeInTheDocument();
  });

  it('Tendência permite limpar o mês e voltar a consultar sem quebrar a página', async () => {
    const user = mount(Reports);
    await user.click(screen.getByRole('tab', { name: 'Tendência' }));
    fireEvent.change(screen.getByLabelText('Mês da tendência'), { target: { value: '' } });
    expect(screen.getByText('Informe um mês válido para consultar a tendência.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Mês da tendência'), { target: { value: '2026-08' } });
    await waitFor(() => expect(screen.queryByText('Informe um mês válido para consultar a tendência.')).not.toBeInTheDocument());
    await waitFor(() => expect(mocks.report).toHaveBeenCalledWith(expect.objectContaining({ period: expect.objectContaining({ from: '2026-08-01', to: '2026-08-31' }) })));
  });

  it('Tendência preserva o setor da URL ao trocar de aba e consulta o nome original da célula', async () => {
    function Page() {
      const location = useLocation();
      return <><Reports /><output data-testid="route-search">{location.search}</output></>;
    }
    const user = mount(Page, ['/?sector=setor-autorizado']);
    fireEvent.change(screen.getByLabelText('Célula do relatório'), { target: { value: 'Furação' } });
    await user.click(screen.getByRole('tab', { name: 'Tendência' }));
    expect(new URLSearchParams(screen.getByTestId('route-search').textContent).get('sector')).toBe('setor-autorizado');
    fireEvent.change(screen.getByLabelText('Mês da tendência'), { target: { value: '2026-08' } });
    await waitFor(() => expect(mocks.report).toHaveBeenCalledWith(expect.objectContaining({ filters: { cell: 'Furação ', shift: 'all', origin: 'all' }, includeComparison: false })));
  });

  it('Tendência recebe os mesmos filtros de célula e turno ao trocar de aba', async () => {
    const user = mount(Reports);
    fireEvent.change(screen.getByLabelText('Célula do relatório'), { target: { value: 'Corte' } });
    fireEvent.change(screen.getByLabelText('Turno do relatório'), { target: { value: '2º Turno' } });
    await user.click(screen.getByRole('tab', { name: 'Tendência' }));
    fireEvent.change(screen.getByLabelText('Mês da tendência'), { target: { value: '2026-08' } });
    await waitFor(() => expect(mocks.report).toHaveBeenCalledWith(expect.objectContaining({ period: { from: '2026-08-01', to: '2026-08-31' }, filters: { cell: 'Corte', shift: '2º Turno', origin: 'all' }, includeComparison: false })));
    await waitFor(() => expect(screen.getAllByTestId('chart-data').length).toBe(3));
    const plotted = JSON.parse(screen.getAllByTestId('chart-data')[2].textContent);
    expect(Object.keys(plotted[0])).toEqual(['day', 'Corte']);
    expect(plotted[0].Corte).toBe(50);
  });
});
