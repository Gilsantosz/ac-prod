import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import OrderConsultation from './OrderConsultation';

const mocks = vi.hoisted(() => ({ load: vi.fn(), pdf: vi.fn(), labels: vi.fn(), reconciliation: null, notify: null }));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sector = { id: id(900), generation: 1, name: 'LSM' };
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: sector }) }));
vi.mock('@/lib/orderConsultationService', () => ({ loadOrderConsultation: mocks.load, searchOrderConsultation: vi.fn(), listOngoingConsultationLots: vi.fn() }));
vi.mock('@/lib/exportOrderConsultation', () => ({ exportOrderConsultationPdf: mocks.pdf }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: mocks.labels }));
vi.mock('@/components/consultation/ExternalPackagingPanel', async () => {
  const { useEffect } = await import('react');
  return { default: function MockExternalPackagingPanel({ onDataLoaded, refreshToken }) {
    useEffect(() => { mocks.notify = onDataLoaded; onDataLoaded(mocks.reconciliation); }, [onDataLoaded, refreshToken]);
    return <section aria-label="Painel de conciliação de teste" />;
  } };
});
const row = n => ({ id: id(n), traceability_code: String(n).padStart(8, '0'), piece_name: n === 1 ? 'Porta Tamburato' : `Peça ${n}`,
  quantity: 1, length: 700, width: 590, thickness: 15, is_active: true, route_steps: ['cut'], completed_steps: [], is_replacement: false });
const snapshot = count => ({ found: true, sector_id: sector.id, as_of: '2026-10-18T05:00:00Z',
  target: { kind: 'general_lot', id: id(800), code: '15921', description: 'PCP do lote' },
  rows: decorateConsultationPieces(Array.from({ length: count }, (_, n) => row(n + 1))) });
const missing = ids => ({ sector_id: sector.id, batch_id: id(800), selection: { import_id: id(700), state: 'preview', file_name: 'faltantes.csv',
  missing_count: ids.length, conflict_count: 0, invalid_count: 0, missing_piece_ids: ids, missing_root_piece_ids: ids } });
let client;
function renderPage() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/consulta-pedidos?kind=general_lot&id=${id(800)}`]}><OrderConsultation /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  mocks.load.mockReset().mockResolvedValue(snapshot(20));
  mocks.pdf.mockReset().mockResolvedValue({ records: 7, printed: false });
  mocks.labels.mockReset().mockResolvedValue({ records: 7, printed: true, warnings: [] });
  mocks.reconciliation = missing([1, 3, 5, 7, 9, 11, 13].map(id));
});
afterEach(() => { cleanup(); client?.clear(); });

it('mounts the CSV panel while lot details load and keeps the same instance when they arrive', async () => {
  let finishLoad;
  mocks.load.mockImplementationOnce(()=>new Promise(resolve=>{finishLoad=resolve;}));
  renderPage();
  const panel=screen.getByRole('region',{name:'Painel de conciliação de teste'});
  await act(async()=>{finishLoad(snapshot(20));});
  expect(await screen.findByRole('button',{name:/Peças faltantes do CSV 7/})).toBeInTheDocument();
  expect(screen.getByRole('region',{name:'Painel de conciliação de teste'})).toBe(panel);
});

it('preserves the CSV panel instance when a background lot-detail refresh fails', async () => {
  renderPage();await screen.findByRole('button',{name:/Peças faltantes do CSV 7/});
  const panel=screen.getByRole('region',{name:'Painel de conciliação de teste'});
  mocks.load.mockRejectedValueOnce(new Error('Falha temporária nos detalhes do lote'));
  await userEvent.click(screen.getByRole('button',{name:'Atualizar',exact:true}));
  expect(await screen.findByText('Falha temporária nos detalhes do lote')).toBeInTheDocument();
  expect(screen.getByRole('region',{name:'Painel de conciliação de teste'})).toBe(panel);
});

it('updates cards from the whole missing set, starts compact and prints all selected hidden missing rows only', async () => {
  const user = userEvent.setup(); renderPage();
  await screen.findByRole('button', { name: /Peças faltantes do CSV 7/ });
  expect(screen.getByRole('button', { name: 'Tamburato 1' })).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'Mostrar na consulta' })).toHaveValue('missing');
  expect(screen.getByRole('checkbox', { name: 'Selecionar peça 00000001' })).toBeInTheDocument();
  expect(screen.queryByRole('checkbox', { name: 'Selecionar peça 00000013' })).not.toBeInTheDocument();
  expect(screen.queryByRole('checkbox', { name: 'Selecionar peça 00000002' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  expect(screen.getByText('7 item(ns) selecionado(s)')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Imprimir etiquetas selecionadas', exact: true }));
  expect(mocks.labels.mock.calls[0][0].snapshot.rows.map(piece => piece.id)).toEqual([1, 3, 5, 7, 9, 11, 13].map(id));
  expect(mocks.labels.mock.calls[0][0].snapshot.target.description).toContain('Prévia de faltantes');
  expect(mocks.labels.mock.calls[0][1]).toEqual({ start: 1, end: 7, print: true, feedOrientation: 'wide' });
  await user.click(screen.getByRole('button', { name: 'Baixar PDF', exact: true }));
  expect(mocks.pdf.mock.calls[0][0].snapshot.rows).toHaveLength(7);
  await user.click(screen.getByRole('button', { name: 'Ver mais produtos', exact: true }));
  expect(screen.getByRole('checkbox', { name: 'Selecionar peça 00000013' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Recolher produtos', exact: true }));
  expect(screen.queryByRole('checkbox', { name: 'Selecionar peça 00000013' })).not.toBeInTheDocument();
  expect(screen.getByText('7 item(ns) selecionado(s)')).toBeInTheDocument();
});

it('uses all 155 missing IDs beyond the paginated panel, with no 100-row truncation', async () => {
  mocks.load.mockResolvedValue(snapshot(160));
  mocks.reconciliation = missing(Array.from({ length: 155 }, (_, n) => id(n + 1)));
  const user = userEvent.setup(); renderPage();
  await screen.findByRole('button', { name: /Peças faltantes do CSV 155/ });
  await user.click(screen.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  await user.click(screen.getByRole('button', { name: 'Imprimir etiquetas selecionadas', exact: true }));
  expect(mocks.labels.mock.calls[0][0].snapshot.rows).toHaveLength(155);
  expect(mocks.labels.mock.calls[0][0].snapshot.rows.at(-1).id).toBe(id(155));
  expect(mocks.labels.mock.calls[0][1].end).toBe(155);
});

it('switches to the complete lot deliberately and clears selections when the scope or CSV changes', async () => {
  const user = userEvent.setup(); renderPage();
  await screen.findByRole('button', { name: /Peças faltantes do CSV 7/ });
  await user.click(screen.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  await user.selectOptions(screen.getByLabelText('Mostrar na consulta'), 'all');
  expect(screen.getByRole('button', { name: /Peças do pedido \/ lote 20/ })).toBeInTheDocument();
  expect(screen.getByText('0 item(ns) selecionado(s)')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Mostrar na consulta'), 'missing');
  await user.click(screen.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  act(() => mocks.notify({ ...missing([id(2)]), selection: { ...missing([id(2)]).selection, import_id: id(701) } }));
  await waitFor(() => expect(screen.getByText('0 item(ns) selecionado(s)')).toBeInTheDocument());
  expect(screen.getByRole('button', { name: /Peças faltantes do CSV 1 / })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Baixar PDF', exact: true }));
  expect(mocks.pdf.mock.calls[0][0].snapshot.rows.map(piece => piece.id)).toEqual([id(2)]);
});

it('passes the alternate roll direction into the sequential label PDF export', async () => {
  const user = userEvent.setup(); renderPage();
  await screen.findByRole('button', { name: /Peças faltantes do CSV 7/ });
  await user.selectOptions(screen.getByLabelText('Sentido do rolo na Zebra'), 'tall');
  await user.click(screen.getByRole('button', { name: 'Etiquetas 105 × 90 mm', exact: true }));
  const modal = within(screen.getByRole('dialog'));
  expect(modal.getByLabelText('Sentido do rolo na Zebra')).toHaveValue('tall');
  expect(modal.getByText(/uma por página de 90 × 105 mm/)).toBeInTheDocument();
  await user.click(modal.getByRole('button', { name: 'Baixar etiquetas', exact: true }));
  expect(mocks.labels.mock.calls[0][1]).toEqual({ start: 1, end: 7, print: false, feedOrientation: 'tall' });
});

it('keeps zero missing as zero, rather than falling back to the full lot', async () => {
  mocks.reconciliation = missing([]);
  renderPage();
  await screen.findByRole('button', { name: /Peças faltantes do CSV 0/ });
  expect(screen.getByRole('button', { name: 'Etiquetas 105 × 90 mm', exact: true })).toBeDisabled();
  expect(screen.queryByRole('checkbox', { name: 'Selecionar peça 00000001' })).not.toBeInTheDocument();
});

it('keeps order-level products visible without adding arbitrary physical pieces to label selection', async () => {
  mocks.reconciliation = missing([id(1)]);
  mocks.reconciliation.selection.order_scope_missing_count = 23;
  renderPage();
  await screen.findByRole('button', { name: /Peças faltantes do CSV 1 / });
  expect(screen.getByText(/Além das peças físicas abaixo/)).toHaveTextContent('23 produto(s) faltante(s) associado(s) por lote + pedido');
  await userEvent.click(screen.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiquetas selecionadas', exact: true }));
  expect(mocks.labels.mock.calls[0][0].snapshot.rows.map(piece => piece.id)).toEqual([id(1)]);
});

it('refreshes the persisted CSV selection together with the lot instead of printing a previous file', async () => {
  const user = userEvent.setup(); renderPage();
  await screen.findByRole('button', { name: /Peças faltantes do CSV 7/ });
  await user.click(screen.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  mocks.reconciliation = missing([id(2), id(4)]);
  mocks.reconciliation.selection.import_id = id(702);
  await user.click(screen.getByRole('button', { name: 'Atualizar', exact: true }));
  await screen.findByRole('button', { name: /Peças faltantes do CSV 2 / });
  expect(mocks.load).toHaveBeenCalledTimes(2);
  expect(screen.getByText('0 item(ns) selecionado(s)')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  await user.click(screen.getByRole('button', { name: 'Imprimir etiquetas selecionadas', exact: true }));
  expect(mocks.labels.mock.calls[0][0].snapshot.rows.map(piece => piece.id)).toEqual([id(2), id(4)]);
});

it('blocks exporting a malformed or incompletely loaded missing set', async () => {
  mocks.reconciliation = missing([id(1)]);
  mocks.reconciliation.selection.missing_count = 7;
  renderPage();
  expect(await screen.findByRole('alert')).toHaveTextContent('lista completa de faltantes');
  expect(screen.getByRole('button', { name: 'Baixar PDF', exact: true })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Etiquetas 105 × 90 mm', exact: true })).toBeDisabled();
  expect(mocks.labels).not.toHaveBeenCalled();
});
