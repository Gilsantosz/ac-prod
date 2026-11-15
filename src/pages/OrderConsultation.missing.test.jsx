import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decorateConsultationPieces, filterConsultationRows } from '@/lib/orderConsultationModel.mjs';
import OrderConsultation from './OrderConsultation';

const mocks = vi.hoisted(() => ({ load: vi.fn(), pdf: vi.fn(), labels: vi.fn(), reconciliation: null, notify: null }));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sector = { id: id(900), generation: 1, name: 'LSM' };
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: sector }) }));
vi.mock('@/lib/orderConsultationService', () => ({ loadOrderConsultation: mocks.load, searchOrderConsultation: vi.fn(), listOngoingConsultationLots: async () => ({ options: [], has_more: false }) }));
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

it('finds measurements beyond the visible page and applies the same filter to PDF and selection without reloading the lot', async () => {
  const source = snapshot(80);
  source.rows[79].piece_name = 'LATERAL DIREITA GAVETA 450X96X15X96MM FREIJO IMPERIAL';
  mocks.load.mockResolvedValue(source); mocks.reconciliation = { sector_id: sector.id, batch_id: id(800), selection: null };
  const user = userEvent.setup(); renderPage();
  const field = await screen.findByRole('searchbox', { name: 'Buscar peças por descrição ou medidas' });
  expect(screen.queryByRole('checkbox', { name: 'Selecionar peça 00000080' })).not.toBeInTheDocument();
  // One paste instead of 18 keystrokes: each keystroke re-filters and re-renders
  // the 80-piece lot, which pushed this test past 5 s on the GitHub runner.
  await user.click(field);
  await user.paste('450 x 96 x 15 x 96');
  expect(field).toHaveValue('450 x 96 x 15 x 96');
  expect(screen.getByRole('checkbox', { name: 'Selecionar peça 00000080' })).toBeInTheDocument();
  expect(screen.queryByRole('checkbox', { name: 'Selecionar peça 00000001' })).not.toBeInTheDocument();
  expect(screen.getByText('450 × 96 × 15 × 96 mm')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  expect(screen.getByText('1 item(ns) selecionado(s)')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Baixar PDF', exact: true }));
  const exported = mocks.pdf.mock.calls[0][0];
  expect(exported.filters.measureSearch).toBe('450 x 96 x 15 x 96');
  expect(filterConsultationRows(exported.snapshot, exported.filters).map(piece => piece.id)).toEqual([id(80)]);
  expect(mocks.load).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button', { name: 'Limpar busca' }));
  expect(screen.getByText('0 item(ns) selecionado(s)')).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: 'Selecionar peça 00000001' })).toBeInTheDocument();
}, 15_000);

it('keeps a dimension sequence typed in the main lookup inside the open lot', async () => {
  const source = snapshot(20);
  source.rows[12].piece_name = 'REGUA 2600X120X18MM';
  mocks.load.mockResolvedValue(source); mocks.reconciliation = { sector_id: sector.id, batch_id: id(800), selection: null };
  const user = userEvent.setup(); renderPage();
  await screen.findByRole('searchbox', { name: 'Buscar peças por descrição ou medidas' });
  await user.type(screen.getByRole('textbox', { name: 'Número ou código' }), '2600x120x18');
  await user.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
  expect(screen.getByRole('searchbox', { name: 'Buscar peças por descrição ou medidas' })).toHaveValue('2600x120x18');
  expect(screen.getByRole('checkbox', { name: 'Selecionar peça 00000013' })).toBeInTheDocument();
  expect(screen.queryByRole('checkbox', { name: 'Selecionar peça 00000001' })).not.toBeInTheDocument();
  expect(mocks.load).toHaveBeenCalledTimes(1);
});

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
  expect(screen.getByRole('button', { name: /^Peças do lote 20/ })).toBeInTheDocument();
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

const documentedMissing = () => {
  const result = missing([id(1)]);
  const sourceItems = Array.from({ length: 18 }, (_, index) => ({
    source_row: index + 2, order_number: index < 2 ? '146482' : '146507', lot_code: '15926',
    source_identifier: null, source_machining: index === 1 ? 'CNA01' : `ITEM.${index + 1}`,
    source_description: index === 0 ? 'PAINEL PORTA PIVOTANTE F458 LINEAR' : index === 1 ? 'CANTO ARREDONDADO 1L' : `PRODUTO ESPECIAL ${index + 1}`,
    source_customer: 'CLIENTE DO CSV', source_quantity: index === 1 ? 2 : 1,
    match_method: index === 17 ? 'order_item' : 'order_scope',
    physical_piece_ids: index === 17 ? [id(1)] : [], physical_root_piece_ids: index === 17 ? [id(1)] : [],
  }));
  result.selection = { ...result.selection, file_name: '15926.2.csv', state: 'completed', missing_count: 1,
    external_missing_count: 18, order_scope_missing_count: 18, source_row_count: 18, declared_missing_quantity: 19,
    source_items_complete: true, source_item_count: 18, source_quantity_total: 19, source_unknown_quantity_count: 0, source_items: sourceItems };
  return result;
};
it('shows the linked PCP route and barcodes for a CSV product found by its four source dimensions', async () => {
  const detail = snapshot(20);
  detail.rows[0] = decorateConsultationPieces([{ ...detail.rows[0], route_steps: ['cut', 'edge', 'packaging'],
    completed_steps: ['Corte'], current_stage: 'Borda', machining_side_a: 'PROG0001A', machining_side_b: 'PROG0001B' }])[0];
  mocks.load.mockResolvedValue(detail);
  mocks.reconciliation = documentedMissing();
  mocks.reconciliation.selection.source_items[17].source_description = 'LATERAL DIREITA GAVETA 450X96X15X96MM FREIJO IMPERIAL';
  const user = userEvent.setup(); renderPage();
  await screen.findByRole('button', { name: /Peças faltantes do CSV 19/ });
  await user.type(screen.getByRole('searchbox', { name: 'Buscar peças por descrição ou medidas' }), '450X96X15X96mm');
  expect(screen.getByRole('checkbox', { name: 'Selecionar peça ITEM.18 · linha 19' })).toBeInTheDocument();
  expect(screen.getByText('450 × 96 × 15 × 96 mm')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Ver detalhes da peça ITEM.18 · linha 19' }));
  const modal = within(screen.getByRole('dialog'));
  const route = within(modal.getByRole('region', { name: 'Roteiro e situação' }));
  expect(route.getByText('Corte').closest('li')).toHaveTextContent('Concluída');
  expect(route.getByText('Borda').closest('li')).toHaveTextContent('Etapa atual');
  expect(route.getByText('Embalagem').closest('li')).toHaveTextContent('Aguardando');
  expect(route.getByText('Faltante informado no CSV')).toBeVisible();
  expect(modal.getByRole('img', { name: 'Código de barras de rastreabilidade: 00000001' })).toBeVisible();
  expect(modal.getByRole('img', { name: 'Código de barras de usinagem A: PROG0001A' })).toBeVisible();
  expect(modal.getByRole('img', { name: 'Código de barras de usinagem B: PROG0001B' })).toBeVisible();
  await user.click(modal.getByRole('button', { name: 'Fechar detalhes' }));
  await user.click(screen.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  await user.click(screen.getByRole('button', { name: 'Imprimir etiquetas selecionadas', exact: true }));
  expect(mocks.labels.mock.calls[0][0].snapshot.rows.map(piece => piece.id)).toEqual([id(1)]);
  expect(mocks.labels.mock.calls[0][0].filters).toEqual({ category: 'all', status: 'all', population: 'original' });
  await user.click(screen.getByRole('button', { name: 'Baixar PDF', exact: true }));
  const exported = mocks.pdf.mock.calls[0][0];
  expect(filterConsultationRows(exported.snapshot, exported.filters).map(piece => piece.source_row)).toEqual([19]);
});
it('reviews source-only labels and includes them with the physical labels instead of omitting products', async () => {
  mocks.reconciliation = documentedMissing();
  const user = userEvent.setup(); renderPage();
  await screen.findByRole('button', { name: /Peças faltantes do CSV 19/ });
  expect(screen.getByRole('button', { name: 'Pivotante 1' })).toBeVisible();
  expect(screen.getByText(/Relação completa: 19 peça/)).toHaveTextContent('18 registro(s)');
  expect(screen.getByText(/Mostrando o início: 3 de 18 registros/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  expect(screen.getByText('18 item(ns) selecionado(s)')).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Imprimir etiquetas selecionadas', exact: true }));
  expect(mocks.labels).not.toHaveBeenCalled();
  await user.click(screen.getByRole('checkbox', { name: /Conferi os produtos e as medidas/ }));
  await user.click(screen.getByRole('button', { name: 'Gerar etiquetas conferidas' }));
  expect(mocks.labels.mock.calls[0][0].snapshot.rows).toHaveLength(18);
  expect(mocks.labels.mock.calls[0][0].snapshot.rows.some(piece => piece.id === id(1))).toBe(true);
  expect(mocks.labels.mock.calls[0][1].allowDocumentedReferences).toBe(true);
  expect(mocks.labels.mock.calls[0][0].filters).toEqual({ category: 'all', status: 'all', population: 'original' });
  await user.click(screen.getByRole('button', { name: 'Baixar PDF', exact: true }));
  const document = mocks.pdf.mock.calls[0][0].snapshot;
  expect(document.rows).toHaveLength(18);
  expect(document.rows.reduce((sum, piece) => sum + piece.counted_quantity, 0)).toBe(19);
  expect(document.rows[1]).toMatchObject({ source_item_code: 'CNA01', quantity: 2, source_only: true });
  expect(document.rows.filter(piece => piece.source_only).every(piece => !piece.traceability_code && !piece.machining_side_a && !piece.machining_side_b)).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Ver mais produtos', exact: true }));
  expect(screen.queryByText(/Mostrando o início/)).not.toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /Ver detalhes da peça/ })).toHaveLength(18);
  await user.click(screen.getByRole('button', { name: 'Recolher produtos', exact: true }));
  expect(screen.getAllByRole('button', { name: /Ver detalhes da peça/ })).toHaveLength(3);
});
it('lets a source-only product generate a reviewed reference label without enabling physical replacement', async () => {
  mocks.reconciliation = documentedMissing();
  const user = userEvent.setup(); renderPage();
  await screen.findByRole('button', { name: /Peças faltantes do CSV 19/ });
  await user.click(screen.getByRole('button', { name: 'Pivotante 1' }));
  await user.click(screen.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  expect(screen.getByRole('button', { name: 'Imprimir etiquetas selecionadas', exact: true })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Relatório PDF da seleção', exact: true })).toBeEnabled();
  await user.click(screen.getByRole('button', { name: /Ver detalhes da peça/ }));
  const modal = within(screen.getByRole('dialog'));
  expect(modal.getByText('Item informado no CSV')).toBeVisible();
  expect(within(modal.getByRole('region', { name: 'Roteiro e situação' })).queryByRole('listitem')).toBeNull();
  expect(modal.queryByRole('img', { name: /Código de barras/ })).toBeNull();
  expect(modal.getByText('Esquema ilustrativo do produto do CSV')).toBeVisible();
  expect(modal.getByRole('button', { name: 'Imprimir etiqueta', exact: true })).toBeEnabled();
  expect(modal.queryByRole('button', { name: 'Enviar peça para reposição' })).toBeNull();
  await user.click(modal.getByRole('button', { name: 'Relatório PDF da peça', exact: true }));
  expect(mocks.pdf.mock.calls[0][0].snapshot.rows).toHaveLength(1);
  expect(mocks.pdf.mock.calls[0][0].snapshot.rows[0].source_item_code).toBe('ITEM.1');
  expect(mocks.labels).not.toHaveBeenCalled();
  await user.click(modal.getByRole('button', { name: 'Imprimir etiqueta', exact: true }));
  expect(screen.getByRole('button', { name: 'Gerar etiquetas conferidas' })).toBeDisabled();
  await user.click(screen.getByRole('checkbox', { name: /Conferi os produtos e as medidas/ }));
  await user.click(screen.getByRole('button', { name: 'Gerar etiquetas conferidas' }));
  expect(mocks.labels.mock.calls[0][0].snapshot.rows[0].source_item_code).toBe('ITEM.1');
  expect(mocks.labels.mock.calls[0][1].allowDocumentedReferences).toBe(true);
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

it('keeps the page usable when a selected physical original disappears during a same-file refresh', async () => {
  mocks.reconciliation = missing([id(1), id(3)]);
  const user = userEvent.setup(); renderPage();
  await screen.findByRole('button', { name: /Peças faltantes do CSV 2/ });
  await user.click(screen.getByRole('button', { name: 'Selecionar todos do filtro', exact: true }));
  expect(screen.getByText('2 item(ns) selecionado(s)')).toBeVisible();
  const refreshed = snapshot(20); refreshed.rows = refreshed.rows.filter(piece => piece.id !== id(1));
  mocks.load.mockResolvedValueOnce(refreshed);
  await user.click(screen.getByRole('button', { name: 'Atualizar', exact: true }));
  await waitFor(() => expect(screen.getByText('1 item(ns) selecionado(s)')).toBeVisible());
  expect(screen.getByRole('checkbox', { name: 'Selecionar peça 00000003' })).toBeChecked();
  expect(screen.queryByRole('checkbox', { name: 'Selecionar peça 00000001' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Imprimir etiquetas selecionadas', exact: true }));
  expect(mocks.labels.mock.calls[0][0].snapshot.rows.map(piece => piece.id)).toEqual([id(3)]);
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


