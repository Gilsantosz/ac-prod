import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { buildConsultationView, consultationProgress, decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import OrderConsultation from './OrderConsultation';

const mocks = vi.hoisted(() => ({ summary: vi.fn(), page: vi.fn(), missing: vi.fn(), full: vi.fn(), revision: vi.fn(), pdf: vi.fn(), packagingStatus: vi.fn() }));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sector = { id: id(900), accountId: id(901), generation: 1, name: 'LSM' };
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: sector }) }));
vi.mock('@/lib/orderConsultationService', () => ({
  loadOrderConsultationSummary: mocks.summary, loadOrderConsultationInitial: mocks.summary, loadOrderConsultationPage: mocks.page,
  loadOrderConsultationMissingPage: mocks.missing, assertOrderConsultationRevision: mocks.revision,
  loadOrderConsultation: mocks.full, searchOrderConsultation: vi.fn(),
  listOngoingConsultationLots: async () => ({ options: [], has_more: false }),
}));
vi.mock('@/lib/exportOrderConsultation', () => ({ exportOrderConsultationPdf: mocks.pdf }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: vi.fn() }));
vi.mock('@/lib/consultationReplacementService', () => ({ canRequestConsultationReplacements: async () => false, MAX_CONSULTATION_REPLACEMENTS: 200 }));
vi.mock('@/components/consultation/ExternalPackagingPanel', async () => {
  const { useEffect } = await import('react');
  return { default: function PackagingStatus({ batchId, sectorId, onDataLoaded, refreshToken, showSavedMissingRows }) {
    useEffect(() => {
      mocks.packagingStatus(result => onDataLoaded(result && { ...result, batch_id: batchId, sector_id: sectorId }));
    }, [batchId, sectorId, onDataLoaded, refreshToken]);
    return <section aria-label="Conciliação" data-show-saved-missing-rows={showSavedMissingRows} />;
  } };
});
const rows = decorateConsultationPieces(Array.from({ length: 123 }, (_, n) => ({ id: id(n + 1),
  traceability_code: String(n + 1).padStart(8, '0'), piece_name: `Painel ${n + 1}`, quantity: 1,
  length: 500, width: 400, thickness: 15, is_active: true, route_steps: ['cut'], completed_steps: [] })));
const full = { found: true, sector_id: sector.id, as_of: '2026-10-29T20:00:00Z',
  target: { kind: 'general_lot', id: id(800), code: '15921', description: 'PCP do lote' }, rows };
const summary = revision => ({ ...full, rows: [], version: 2, revision, official_import: null,
  summary_by_population: Object.fromEntries(['original', 'replacement'].map(population => [population, buildConsultationView(full, { population }).summary])) });
const official = { id: id(700), state: 'completed', file_name: 'faltantes.csv', source_item_count: 1, source_quantity_total: 1 };
const officialRows = [{
  ...rows[3], id: 'source:0000000002', is_documented_missing: true, source_row: 2, source_item_code: 'CSV-1',
  physical_piece_ids: [], physical_root_piece_ids: [], source_quantity: 1,
}];
const withOfficial = revision => ({
  ...summary(revision), official_import: official,
  missing_summary_by_population: Object.fromEntries(['original', 'replacement'].map(population => [
    population, buildConsultationView({ ...full, rows: officialRows }, { population }).summary,
  ])),
  initial_missing: true,
  initial_page: { version: 2, revision, rows: officialRows, filtered_records: 1, filtered_quantity: 1, has_more: false, next_after: null },
});
let client;
function start(extraSearch = '&view=all') {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/consulta-pedidos?kind=general_lot&id=${id(800)}${extraSearch}`]}><OrderConsultation /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  vi.stubEnv('VITE_CONSULTATION_PAGING_V2', 'true');
  Object.values(mocks).forEach(mock => mock.mockReset());
  mocks.summary.mockResolvedValue(summary('1'));
  mocks.revision.mockResolvedValue(true);
  mocks.full.mockResolvedValue(full);
  mocks.pdf.mockResolvedValue({ records: 123, printed: false });
  mocks.packagingStatus.mockImplementation(notify => notify({ active: null }));
  mocks.page.mockImplementation(async ({ after, includeTotals, revision }) => {
    const start = after ? rows.findIndex(row => row.id === after) + 1 : 0;
    const page = rows.slice(start, start + 50);
    return { version: 2, revision, rows: page, has_more: start + 50 < rows.length, next_after: page.at(-1)?.id,
      filtered_records: includeTotals ? rows.length : null, filtered_quantity: includeTotals ? rows.length : null };
  });
});
afterEach(() => { cleanup(); client?.clear(); vi.unstubAllEnvs(); });

it('shows canonical global totals and fetches cursor pages without the complete composition', async () => {
  const user = userEvent.setup(); start();
  await screen.findByLabelText('Selecionar peça 00000001');
  expect(mocks.full).not.toHaveBeenCalled();
  expect(mocks.page.mock.calls[0][0]).toMatchObject({ after: null, pageSize: 50, revision: '1', includeTotals: false });
  expect(screen.getByText('123 peças · 123 registros no filtro')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Próxima', exact: true }));
  await screen.findByLabelText('Selecionar peça 00000051');
  expect(mocks.page.mock.calls.at(-1)[0]).toMatchObject({ after: id(50), includeTotals: false });
  expect(screen.getByText('123 peças · 123 registros no filtro')).toBeInTheDocument();
  expect(mocks.full).not.toHaveBeenCalled();
});

it('uses the initial authorized page from the same response without another first-page request', async () => {
  const user = userEvent.setup();
  mocks.summary.mockResolvedValue({ ...summary('1'), initial_missing: false, initial_page: {
    version: 2, revision: '1', sector_id: sector.id, rows: rows.slice(0, 50), has_more: true,
    next_after: rows[49].id, filtered_records: 123, filtered_quantity: 123,
  } });
  start(); await screen.findByLabelText('Selecionar peça 00000001');
  expect(mocks.summary).toHaveBeenCalledOnce(); expect(mocks.page).not.toHaveBeenCalled();
  expect(screen.getByText('123 peças · 123 registros no filtro')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Próxima', exact: true }));
  await screen.findByLabelText('Selecionar peça 00000051');
  expect(mocks.page).toHaveBeenCalledOnce();
  expect(mocks.page.mock.calls[0][0]).toMatchObject({ after: rows[49].id, revision: '1', includeTotals: false });
});

it('opens only official missing rows and fetches full composition only after the operator selects it', async () => {
  mocks.summary.mockResolvedValue(withOfficial('1'));
  mocks.packagingStatus.mockImplementation(notify => notify({ active: official }));
  start('&view=missing');

  const selector = await screen.findByRole('combobox', { name: 'Mostrar na consulta' });
  expect(selector).toHaveValue('missing');
  expect(screen.getByLabelText('Selecionar peça CSV-1 · linha 2')).toBeVisible();
  expect(screen.queryByLabelText('Selecionar peça 00000001')).not.toBeInTheDocument();
  expect(mocks.page).not.toHaveBeenCalled();
  await userEvent.selectOptions(selector, 'all');
  expect(await screen.findByLabelText('Selecionar peça 00000001')).toBeVisible();
  expect(selector).toHaveValue('all');
  expect(screen.queryByLabelText('Selecionar peça CSV-1 · linha 2')).not.toBeInTheDocument();
});

it('does not show or fetch the full lot while the active CSV status and paged summary settle', async () => {
  let reportStatus;
  mocks.packagingStatus.mockImplementation(notify => { reportStatus = notify; });
  start('&view=missing');

  expect(await screen.findByRole('button', { name: 'Ver lote completo' })).toBeVisible();
  expect(screen.queryByLabelText('Selecionar peça 00000001')).not.toBeInTheDocument();
  expect(mocks.page).not.toHaveBeenCalled();
  act(() => reportStatus({ active: null, latest: { state: 'applying' } }));
  expect(screen.queryByLabelText('Selecionar peça 00000001')).not.toBeInTheDocument();
  expect(mocks.page).not.toHaveBeenCalled();
  mocks.summary.mockResolvedValue(withOfficial('2'));
  act(() => reportStatus({ active: official, latest: official }));
  expect(await screen.findByLabelText('Selecionar peça CSV-1 · linha 2')).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Mostrar na consulta' })).toHaveValue('missing');
  expect(mocks.summary).toHaveBeenCalledTimes(2);
  expect(mocks.page).not.toHaveBeenCalled();
});

it('preserves the authorized scoped composition when the whole-lot CSV is inaccessible', async () => {
  mocks.summary.mockResolvedValue({ ...summary('1'), missing_access_denied: true });
  mocks.packagingStatus.mockImplementation(notify => notify(null));
  start('&view=missing');
  expect(await screen.findByLabelText('Selecionar peça 00000001')).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Mostrar na consulta' })).toHaveValue('all');
});

it('does not switch a requested missing view to all when there is no official file', async () => {
  start('&view=missing');
  expect(await screen.findByText('Este lote ainda não tem um CSV de faltantes vigente.')).toBeVisible();
  expect(screen.queryByLabelText('Selecionar peça 00000001')).not.toBeInTheDocument();
  expect(mocks.page).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Ver lote completo' }));
  expect(await screen.findByLabelText('Selecionar peça 00000001')).toBeVisible();
});

it('keeps the saved CSV available while the initial consultation times out and clears the fallback after recovery', async () => {
  const timeout = new Error('A consulta do lote excedeu o tempo de leitura.');
  timeout.code = '57014';
  mocks.summary.mockRejectedValue(timeout);
  start();
  const panel = screen.getByRole('region', { name: 'Conciliação' });
  expect(panel).toHaveAttribute('data-show-saved-missing-rows', 'true');
  expect(await screen.findByText(timeout.message, {}, { timeout: 3000 })).toBeVisible();
  expect(panel).toHaveAttribute('data-show-saved-missing-rows', 'true');
  mocks.summary.mockResolvedValue(summary('2'));
  await userEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  await screen.findByLabelText('Selecionar peça 00000001');
  expect(panel).toHaveAttribute('data-show-saved-missing-rows', 'false');
});

it.each(['summary', 'page', 'revision'])('does not show fallback rows after a %s permission failure', async source => {
  const denied = new Error('Permissão insuficiente para a consulta.');
  denied.code = '42501';
  mocks[source].mockRejectedValue(denied);
  start();
  expect(await screen.findByText(denied.message)).toBeVisible();
  expect(screen.getByRole('region', { name: 'Conciliação' })).toHaveAttribute('data-show-saved-missing-rows', 'false');
});

it('selects the entire filter by revision, supports exclusions and loads full data only on export', async () => {
  const user = userEvent.setup(); start();
  await screen.findByLabelText('Selecionar peça 00000001');
  await user.click(screen.getByRole('button', { name: 'Selecionar todos do filtro' }));
  expect(screen.getByText('123 item(ns) selecionado(s)')).toBeInTheDocument();
  expect(mocks.full).not.toHaveBeenCalled();
  await user.click(screen.getByLabelText('Selecionar peça 00000001'));
  await user.click(screen.getByRole('button', { name: 'Próxima', exact: true }));
  expect(await screen.findByLabelText('Selecionar peça 00000051')).toBeChecked();
  expect(screen.getByText('122 item(ns) selecionado(s)')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Relatório PDF da seleção', exact: true }));
  await waitFor(() => expect(mocks.pdf).toHaveBeenCalledOnce());
  const exported = mocks.pdf.mock.calls[0][0].snapshot.rows;
  expect(exported).toHaveLength(122);
  expect(exported.some(row => row.id === id(1))).toBe(false);
  expect(exported.some(row => row.id === id(123))).toBe(true);
  expect(mocks.full).toHaveBeenCalledOnce();
  expect(mocks.revision.mock.calls.length).toBeGreaterThanOrEqual(3);
});

it('keeps explicit selections from earlier pages and exports exactly those IDs', async () => {
  const user = userEvent.setup(); start();
  await user.click(await screen.findByLabelText('Selecionar peça 00000001'));
  await user.click(screen.getByRole('button', { name: 'Próxima', exact: true }));
  await user.click(await screen.findByLabelText('Selecionar peça 00000051'));
  expect(screen.getByText('2 item(ns) selecionado(s)')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Relatório PDF da seleção', exact: true }));
  await waitFor(() => expect(mocks.pdf).toHaveBeenCalledOnce());
  expect(mocks.pdf.mock.calls[0][0].snapshot.rows.map(row => row.id)).toEqual([id(1), id(51)]);
});

it('keeps the visible page and rows while a new revision is loading', async () => {
  const user = userEvent.setup(); start();
  await screen.findByLabelText('Selecionar peça 00000001');
  await user.click(screen.getByRole('button', { name: 'Próxima', exact: true }));
  const row = await screen.findByLabelText('Selecionar peça 00000051');
  let release;
  const normal = mocks.page.getMockImplementation();
  mocks.page.mockImplementation(input => input.revision === '2'
    ? new Promise(resolve => { release = () => resolve(normal(input)); })
    : normal(input));
  const detailKey = client.getQueryCache().findAll({ queryKey: ['order-consultation'] })[0].queryKey;
  await act(async () => { client.setQueryData(detailKey, summary('2')); });
  await waitFor(() => expect(release).toBeTypeOf('function'));
  expect(screen.getByText('Página 2 de 3')).toBeVisible();
  expect(screen.getByLabelText('Selecionar peça 00000051')).toBe(row);
  expect(row).toBeDisabled();
  await act(async () => { release(); });
  await waitFor(() => expect(row).toBeEnabled());
  expect(mocks.page.mock.calls.at(-1)[0]).toMatchObject({ after: id(50), revision: '2' });
});

it('shows physical pending pieces by default and distinguishes the complementary route', async () => {
  const user = userEvent.setup();
  const specimens = [
    { ...rows[0], route_steps: ['cut', 'separation', 'packaging'], completed_steps: ['cut'] },
    { ...rows[1], route_steps: ['cut'], completed_steps: [] },
  ];
  mocks.summary.mockResolvedValue(withOfficial('1'));
  mocks.packagingStatus.mockImplementation(notify => notify({ active: official }));
  mocks.page.mockImplementation(async ({ revision, filters }) => {
    const visible = specimens.map(row => ({ ...row, progress: consultationProgress(row, filters) }))
      .filter(row => row.progress.state !== 'completed');
    return { revision, rows: visible, filtered_records: visible.length, filtered_quantity: visible.length };
  });
  start('');
  expect(await screen.findByLabelText('Selecionar peça 00000002')).toBeVisible();
  expect(screen.getByRole('combobox', { name: 'Mostrar na consulta' })).toHaveValue('live');
  expect(screen.queryByLabelText('Selecionar peça 00000001')).not.toBeInTheDocument();
  await user.selectOptions(screen.getByRole('combobox', { name: 'Percurso' }), 'extended');
  expect(await screen.findByLabelText('Selecionar peça 00000001')).toBeVisible();
  expect(screen.getByText('2 peças · 2 registros no filtro')).toBeVisible();
  expect(mocks.page.mock.calls.at(-1)[0].filters).toMatchObject({ status: 'pending', routeMode: 'extended' });
  await user.selectOptions(screen.getByRole('combobox', { name: 'Mostrar na consulta' }), 'missing');
  expect(await screen.findByLabelText('Selecionar peça CSV-1 · linha 2')).toBeVisible();
});

it('shows every piece of a category chosen from the attention cards, even when all of them are completed', async () => {
  const user = userEvent.setup();
  mocks.summary.mockResolvedValue(withOfficial('1'));
  mocks.packagingStatus.mockImplementation(notify => notify({ active: official }));
  start('');
  await screen.findByLabelText('Selecionar peça 00000001');
  expect(screen.getByRole('combobox', { name: 'Mostrar na consulta' })).toHaveValue('live');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Categoria das peças' }), 'joinery');
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Mostrar na consulta' })).toHaveValue('all'));
  const requested = () => [...mocks.page.mock.calls, ...mocks.summary.mock.calls]
    .map(([input]) => input?.filters || input?.view?.filters).filter(Boolean);
  await waitFor(() => expect(requested().some(filters => filters.category === 'joinery' && filters.status === 'all')).toBe(true));
  expect(requested().some(filters => filters.category === 'joinery' && filters.status === 'pending')).toBe(false);
});

it('opens the attention card category with a single click while showing the pieces in progress', async () => {
  const user = userEvent.setup();
  mocks.summary.mockResolvedValue(withOfficial('1'));
  mocks.packagingStatus.mockImplementation(notify => notify({ active: official }));
  start('');
  await screen.findByLabelText('Selecionar peça 00000001');
  expect(screen.getByRole('combobox', { name: 'Mostrar na consulta' })).toHaveValue('live');
  const card = screen.getByRole('button', { name: /^Marcenaria especial / });
  await user.click(card);
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Mostrar na consulta' })).toHaveValue('all'));
  // A troca de visão não pode apagar a categoria escolhida no mesmo clique.
  await waitFor(() => expect(screen.getByRole('button', { name: /^Marcenaria especial / })).toHaveAttribute('aria-pressed', 'true'));
  expect(screen.getByRole('combobox', { name: 'Categoria das peças' })).toHaveValue('joinery');
  await waitFor(() => expect(mocks.page.mock.calls.at(-1)?.[0].filters).toMatchObject({ category: 'joinery', status: 'all' }));
});

it('opens the lot summary cards with a single click while showing the missing pieces', async () => {
  const user = userEvent.setup();
  mocks.summary.mockResolvedValue(withOfficial('1'));
  mocks.packagingStatus.mockImplementation(notify => notify({ active: official }));
  start('');
  await screen.findByLabelText('Selecionar peça 00000001');
  const view = () => screen.getByRole('combobox', { name: 'Mostrar na consulta' });
  const lastFilters = () => mocks.page.mock.calls.at(-1)?.[0].filters;
  expect(view()).toHaveValue('live');

  // "Peças do lote" mostra o lote inteiro, não só os faltantes.
  await user.click(screen.getByRole('button', { name: /^Peças do lote/ }));
  await waitFor(() => expect(view()).toHaveValue('all'));
  await waitFor(() => expect(lastFilters()).toMatchObject({ category: 'all', status: 'all' }));

  // "Dados a revisar" troca a visão e mantém a situação escolhida no mesmo clique.
  await user.selectOptions(view(), 'live');
  expect(await screen.findByRole('button', { name: /^Faltantes no filtro/ })).toBeVisible();
  await user.click(screen.getByRole('button', { name: /^Dados a revisar/ }));
  await waitFor(() => expect(view()).toHaveValue('all'));
  await waitFor(() => expect(lastFilters()).toMatchObject({ category: 'all', status: 'review' }));

  // O card dos faltantes volta para "Faltantes agora".
  await user.click(screen.getByRole('button', { name: /^Peças no filtro/ }));
  await waitFor(() => expect(view()).toHaveValue('live'));
  expect(await screen.findByRole('button', { name: /^Faltantes no filtro/ })).toBeVisible();
});

it('shows the new filter as loading instead of zero pieces until its totals arrive', async () => {
  const user = userEvent.setup();
  start();
  await screen.findByLabelText('Selecionar peça 00000001');
  let release;
  const base = mocks.page.getMockImplementation();
  mocks.page.mockImplementation(input => input.filters.category === 'special'
    ? new Promise(resolve => { release = () => resolve(base(input)); }) : base(input));
  await user.click(screen.getByRole('button', { name: /^Peças especiais/ }));
  expect(await screen.findByText('Contando as peças deste filtro…')).toBeVisible();
  expect(screen.queryByText(/^0 peças/)).not.toBeInTheDocument();
  await waitFor(() => expect(release).toBeTypeOf('function'));
  await act(async () => { release(); });
  expect(await screen.findByText('123 peças · 123 registros no filtro')).toBeVisible();
});

it('does not export when the authoritative revision guard detects a newer composition', async () => {
  const user = userEvent.setup(); start();
  await screen.findByLabelText('Selecionar peça 00000001');
  mocks.revision.mockRejectedValueOnce(new Error('CONSULTATION_REVISION_CHANGED'));
  await user.click(screen.getByRole('button', { name: 'Baixar PDF', exact: true }));
  await screen.findByText('CONSULTATION_REVISION_CHANGED');
  expect(mocks.full).not.toHaveBeenCalled(); expect(mocks.pdf).not.toHaveBeenCalled();
});

it('keeps an open detail on a new revision without automatically downloading the composition again', async () => {
  const user = userEvent.setup(); start();
  await user.click(await screen.findByRole('button', { name: 'Ver detalhes da peça 00000001', exact: true }));
  await waitFor(() => expect(mocks.full).toHaveBeenCalledOnce());
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  const detailKey = client.getQueryCache().findAll({ queryKey: ['order-consultation'] })[0].queryKey;
  await act(async () => { client.setQueryData(detailKey, summary('2')); });
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(mocks.full).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: 'Fechar detalhes' }));
  await user.click(await screen.findByRole('button', { name: 'Ver detalhes da peça 00000001', exact: true }));
  await waitFor(() => expect(mocks.full).toHaveBeenCalledTimes(2));
});

it('reserves the print tab before a slow snapshot read and passes that tab to the PDF exporter', async () => {
  const user = userEvent.setup(); let release;
  const viewer = { closed: false, close: vi.fn(), document: { title: '', body: { textContent: '' } }, opener: {} };
  const open = vi.spyOn(window, 'open').mockReturnValue(viewer);
  try {
    start(); await screen.findByLabelText('Selecionar peça 00000001');
    mocks.full.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    await user.click(screen.getByRole('button', { name: 'Imprimir PDF', exact: true }));
    expect(open).toHaveBeenCalledOnce(); expect(viewer.opener).toBeNull();
    await waitFor(() => expect(mocks.full).toHaveBeenCalledOnce());
    expect(mocks.pdf).not.toHaveBeenCalled();
    await act(async () => { release(full); });
    await waitFor(() => expect(mocks.pdf).toHaveBeenCalledOnce());
    expect(mocks.pdf.mock.calls[0][1]).toEqual({ print: true, viewer });
    expect(viewer.close).not.toHaveBeenCalled();
  } finally { open.mockRestore(); }
});

it('closes the reserved tab when the authoritative snapshot read fails', async () => {
  const user = userEvent.setup();
  const viewer = { closed: false, close: vi.fn(), document: { title: '', body: { textContent: '' } } };
  const open = vi.spyOn(window, 'open').mockReturnValue(viewer);
  try {
    start(); await screen.findByLabelText('Selecionar peça 00000001');
    mocks.full.mockRejectedValueOnce(new Error('A composição não está disponível.'));
    await user.click(screen.getByRole('button', { name: 'Imprimir PDF', exact: true }));
    await screen.findByText('A composição não está disponível.');
    expect(viewer.close).toHaveBeenCalledOnce(); expect(mocks.pdf).not.toHaveBeenCalled();
  } finally { open.mockRestore(); }
});

it('returns to the top of the list on the next page and shows every filtered row on request', async () => {
  const user = userEvent.setup();
  start(); await screen.findByLabelText('Selecionar peça 00000001');
  const results = document.querySelector('[aria-labelledby="consultation-results-heading"]');
  results.blur?.(); document.body.focus();
  await user.click(screen.getByRole('button', { name: 'Próxima', exact: true }));
  await screen.findByLabelText('Selecionar peça 00000051');
  await waitFor(() => expect(document.activeElement).toBe(results));
  await user.click(screen.getByRole('button', { name: 'Ver todas (123)' }));
  await screen.findByText('Mostrando todas as 123 peças deste filtro');
  expect(screen.getByLabelText('Selecionar peça 00000001')).toBeInTheDocument();
  expect(screen.getByLabelText('Selecionar peça 00000123')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Próxima', exact: true })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Voltar às páginas' }));
  await screen.findByLabelText('Selecionar peça 00000001');
  expect(screen.queryByLabelText('Selecionar peça 00000123')).toBeNull();
});

it('voltar ao mesmo lote reaproveita o resumo guardado e só confere a revisão leve', async () => {
  start();
  await screen.findByLabelText('Selecionar peça 00000001');
  expect(mocks.summary).toHaveBeenCalledTimes(1);
  // Sai da Consulta e volta ao mesmo lote minutos depois, no mesmo cliente.
  cleanup();
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + 120_000);
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/consulta-pedidos?kind=general_lot&id=${id(800)}&view=all`]}><OrderConsultation /></MemoryRouter></QueryClientProvider>);
  await screen.findByLabelText('Selecionar peça 00000001');
  await waitFor(() => expect(mocks.revision).toHaveBeenCalled());
  expect(mocks.summary).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
});
