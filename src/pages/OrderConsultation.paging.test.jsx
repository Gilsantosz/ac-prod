import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { buildConsultationView, decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import OrderConsultation from './OrderConsultation';

const mocks = vi.hoisted(() => ({ summary: vi.fn(), page: vi.fn(), missing: vi.fn(), full: vi.fn(), revision: vi.fn(), pdf: vi.fn() }));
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
vi.mock('@/components/consultation/ExternalPackagingPanel', () => ({ default: () => <section aria-label="Conciliação" /> }));
const rows = decorateConsultationPieces(Array.from({ length: 123 }, (_, n) => ({ id: id(n + 1),
  traceability_code: String(n + 1).padStart(8, '0'), piece_name: `Painel ${n + 1}`, quantity: 1,
  length: 500, width: 400, thickness: 15, is_active: true, route_steps: ['cut'], completed_steps: [] })));
const full = { found: true, sector_id: sector.id, as_of: '2026-10-29T20:00:00Z',
  target: { kind: 'general_lot', id: id(800), code: '15921', description: 'PCP do lote' }, rows };
const summary = revision => ({ ...full, rows: [], version: 2, revision, official_import: null,
  summary_by_population: Object.fromEntries(['original', 'replacement'].map(population => [population, buildConsultationView(full, { population }).summary])) });
let client;
function start() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/consulta-pedidos?kind=general_lot&id=${id(800)}`]}><OrderConsultation /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  vi.stubEnv('VITE_CONSULTATION_PAGING_V2', 'true');
  Object.values(mocks).forEach(mock => mock.mockReset());
  mocks.summary.mockResolvedValue(summary('1'));
  mocks.revision.mockResolvedValue(true);
  mocks.full.mockResolvedValue(full);
  mocks.pdf.mockResolvedValue({ records: 123, printed: false });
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

it('restarts from the first cursor on a revision change without mixing old rows', async () => {
  const user = userEvent.setup(); start();
  await user.click(await screen.findByLabelText('Selecionar peça 00000001'));
  mocks.summary.mockResolvedValue(summary('2'));
  const normal = mocks.page.getMockImplementation();
  mocks.page.mockImplementation(async input => {
    if (input.after && input.revision === '1') throw Object.assign(new Error('Os dados mudaram. A leitura será reiniciada a partir de uma nova revisão.'), { code: '40001', revisionChanged: true });
    return normal(input);
  });
  await user.click(screen.getByRole('button', { name: 'Próxima', exact: true }));
  await waitFor(() => expect(mocks.summary).toHaveBeenCalledTimes(2));
  await screen.findByLabelText('Selecionar peça 00000001');
  expect(screen.getByLabelText('Selecionar peça 00000001')).not.toBeChecked();
  expect(screen.queryByLabelText('Selecionar peça 00000051')).not.toBeInTheDocument();
  expect(screen.getByText(/consulta foi reiniciada/)).toBeInTheDocument();
  expect(mocks.page.mock.calls.at(-1)[0]).toMatchObject({ after: null, revision: '2' });
});

it('does not export when the authoritative revision guard detects a newer composition', async () => {
  const user = userEvent.setup(); start();
  await screen.findByLabelText('Selecionar peça 00000001');
  mocks.revision.mockRejectedValueOnce(new Error('CONSULTATION_REVISION_CHANGED'));
  await user.click(screen.getByRole('button', { name: 'Baixar PDF', exact: true }));
  await screen.findByText('CONSULTATION_REVISION_CHANGED');
  expect(mocks.full).not.toHaveBeenCalled(); expect(mocks.pdf).not.toHaveBeenCalled();
});

it('closes an open detail on a new revision without automatically downloading the composition again', async () => {
  const user = userEvent.setup(); start();
  await user.click(await screen.findByRole('button', { name: 'Ver detalhes da peça 00000001', exact: true }));
  await waitFor(() => expect(mocks.full).toHaveBeenCalledOnce());
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  const detailKey = client.getQueryCache().findAll({ queryKey: ['order-consultation'] })[0].queryKey;
  await act(async () => { client.setQueryData(detailKey, summary('2')); });
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(mocks.full).toHaveBeenCalledOnce();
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
