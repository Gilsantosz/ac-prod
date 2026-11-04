import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import OrderConsultation from './OrderConsultation';

const mocks = vi.hoisted(() => ({ workspace: { context: null }, search: vi.fn(), load: vi.fn(), ongoing: vi.fn(), pdf: vi.fn(), labels: vi.fn(), scroll: vi.fn(), contentScroll: vi.fn() }));
const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
afterAll(() => {
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
  else delete HTMLElement.prototype.scrollIntoView;
});
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => mocks.workspace }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'consultation-test-actor', active: true, permission_version: 1 } }) }));
vi.mock('@/lib/orderConsultationService', () => ({ searchOrderConsultation: mocks.search, loadOrderConsultation: mocks.load, listOngoingConsultationLots: mocks.ongoing }));
vi.mock('@/lib/exportOrderConsultation', () => ({ exportOrderConsultationPdf: mocks.pdf }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: mocks.labels }));
vi.mock('@/lib/consultationReplacementService', () => ({ canRequestConsultationReplacements: () => Promise.resolve(false), requestConsultationReplacements: vi.fn(), MAX_CONSULTATION_REPLACEMENTS: 200 }));

const sectorId = '00000000-0000-4000-8000-000000000900';
const orderId = '00000000-0000-4000-8000-000000000100';
const piece = (n, extra = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  traceability_code: String(n).padStart(8, '0'), piece_name: 'Peça comum',
  length: 500, width: 300, thickness: 18, quantity: 1, is_active: true,
  route_steps: ['cut', 'edge'], completed_steps: ['cut'], order_number: '001234', ...extra,
});
const snapshot = () => ({
  found: true, sector_id: sectorId, as_of: '2026-10-15T10:00:00Z',
  target: { kind: 'order', id: orderId, code: '001234', description: 'Pedido de teste' },
  rows: decorateConsultationPieces([
    piece(1, { piece_name: 'Painel Tamburato', length: 1500, width: 1300, completed_steps: ['cut', 'edge'] }),
    piece(2, { piece_name: 'Frente Sorrento' }), piece(3),
    piece(4, { piece_name: 'Porta Pivotante', is_replacement: true, quantity: 2 }),
  ]),
});
function renderPage(entry = '/consulta-pedidos') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><main data-app-scroll ref={element => { if (element) element.scrollTo = mocks.contentScroll; }}><OrderConsultation /></main></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  mocks.scroll.mockClear();
  mocks.contentScroll.mockClear();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: mocks.scroll });
  mocks.workspace.context = { id: sectorId, generation: 1, name: 'LSM' };
  mocks.search.mockResolvedValue({ sector_id: sectorId, has_more: false, options: [
    { kind: 'order', id: orderId, code: '001234', label: 'Pedido', context: 'Pedido de teste' },
  ] });
  mocks.load.mockResolvedValue(snapshot());
  mocks.ongoing.mockReset().mockResolvedValue({ sector_id: sectorId, sector_generation: 1, options: [], has_more: false, next_after: null });
  mocks.pdf.mockReset().mockResolvedValue({ records: 3, printed: false });
  mocks.labels.mockReset().mockResolvedValue({ records: 2, printed: false });
});

describe('Consulta de Lotes e Pedidos', () => {
  it('opens the canonical piece detail from an MES link once and preserves manual close', async () => {
    const found = piece(2, { machining_code: 'MOD.0002' });
    mocks.load.mockResolvedValue({ ...snapshot(), target: { kind: 'piece', id: found.id, code: found.traceability_code }, rows: decorateConsultationPieces([found]) });
    renderPage(`/consulta-pedidos?kind=piece&id=${found.id}&detail=1`);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('link', { name: 'Abrir na Rastreabilidade' })).toHaveAttribute('href', '/rastreabilidade?tab=search&q=00000002');
    expect(within(dialog).getAllByText('MOD.0002').length).toBeGreaterThan(0);
    const close = within(dialog).getByRole('button', { name: 'Close' });
    await waitFor(() => expect(getComputedStyle(close).pointerEvents).not.toBe('none'));
    await userEvent.click(close);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Atualizar', exact: true }));
    expect(await screen.findByRole('heading', { name: 'Peça 00000002' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
  it('keeps an ordinary piece consultation closed until the user requests details', async () => {
    const found = piece(2);
    mocks.load.mockResolvedValue({ ...snapshot(), target: { kind: 'piece', id: found.id, code: found.traceability_code }, rows: decorateConsultationPieces([found]) });
    renderPage(`/consulta-pedidos?kind=piece&id=${found.id}`);
    expect(await screen.findByRole('heading', { name: 'Peça 00000002' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ver detalhes da peça 00000002' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });
  it('does not open a piece detail from a snapshot belonging to another sector', async () => {
    const found = piece(2);
    mocks.load.mockResolvedValue({ ...snapshot(), sector_id: '00000000-0000-4000-8000-000000000901', target: { kind: 'piece', id: found.id, code: found.traceability_code }, rows: decorateConsultationPieces([found]) });
    renderPage(`/consulta-pedidos?kind=piece&id=${found.id}&detail=1`);
    await waitFor(() => expect(mocks.load).toHaveBeenCalledWith({ kind: 'piece', id: found.id }, sectorId, expect.anything()));
    await waitFor(() => expect(screen.queryByText('Conferindo peças e classificações…')).not.toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByText('00000002')).not.toBeInTheDocument();
  });
  it('updates the open order by partial mixed-decimal measures and abbreviated descriptions, including PDF scope', async () => {
    const records = [piece(10, { piece_name: 'PRATELEIRA INFERIOR DIREITA 500X150.75X150,75MM' }), piece(11, { piece_name: 'PAINEL 500X150.75X18MM' }), piece(12, { piece_name: 'PRATELEIRA SUPERIOR 800X250X18MM' })];
    mocks.load.mockResolvedValue({ ...snapshot(), rows: decorateConsultationPieces(records) });
    renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    const description = await screen.findByLabelText('Buscar peças por descrição ou medidas');
    expect(screen.queryByLabelText('Buscar peça por medidas')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Buscar peças por descrição ou medidas'), '500x150');
    expect(screen.getByText(records[0].piece_name)).toBeVisible();
    expect(screen.queryByText(records[2].piece_name)).not.toBeInTheDocument();
    await userEvent.type(description, ' pra inf dir');
    expect(screen.queryByText(records[1].piece_name)).not.toBeInTheDocument();
    await userEvent.clear(description);
    await userEvent.type(description, 'pra inf dir 500x150.75x150,75mm');
    expect(screen.getByText(records[0].piece_name)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Baixar PDF', exact: true }));
    expect(mocks.pdf.mock.lastCall[0].filters).toMatchObject({ measureSearch: '500x150.75x150,75mm', descriptionSearch: 'pra inf dir' });
  });
  it('opens a unique code match as one piece and exports only that piece until the full order is requested', async () => {
    const found=piece(2,{machining_code:'MOD.0002'});
    const exact={...snapshot(),target:{kind:'piece',id:found.id,code:found.traceability_code,description:found.piece_name,order_id:orderId},rows:decorateConsultationPieces([found])};
    mocks.search.mockResolvedValue({sector_id:sectorId,has_more:false,options:[{kind:'piece',id:found.id,code:found.traceability_code,label:'Peça'}]});
    mocks.load.mockImplementation(({kind})=>Promise.resolve(kind==='piece' ? exact : snapshot()));
    const user=userEvent.setup();renderPage();
    await user.selectOptions(screen.getByLabelText('Consultar por'),'barcode');await user.type(screen.getByLabelText('Número ou código'),'00000002');
    await user.click(screen.getByRole('button',{name:'Consultar',exact:true}));
    expect(await screen.findByRole('heading',{name:'Peça 00000002'})).toBeInTheDocument();
    expect(screen.queryByText('00000001')).not.toBeInTheDocument();expect(screen.queryByText('00000003')).not.toBeInTheDocument();
    expect(mocks.load).toHaveBeenCalledWith({kind:'piece',id:found.id},sectorId,expect.anything());
    await user.click(screen.getByRole('button',{name:'Baixar PDF'}));expect(mocks.pdf.mock.calls.at(-1)[0].snapshot.rows.map(p=>p.id)).toEqual([found.id]);
    await user.click(screen.getByRole('button',{name:'Etiquetas 105 × 90 mm'}));await user.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Baixar etiquetas'}));
    expect(mocks.labels.mock.calls.at(-1)[0].snapshot.rows.map(p=>p.id)).toEqual([found.id]);
    await user.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Close'}));
    await user.click(screen.getByRole('link',{name:'Ver pedido completo'}));expect(await screen.findByRole('heading',{name:'Pedido 001234'})).toBeInTheDocument();
    expect(await screen.findByText('00000003')).toBeInTheDocument();
  });
  it('requires choosing the physical piece when a machining code has several exact matches', async () => {
    const a=piece(1),b=piece(2);
    mocks.search.mockResolvedValue({sector_id:sectorId,has_more:false,options:[a,b].map(p=>({kind:'piece',id:p.id,code:p.traceability_code,label:'Peça',context:'Pedido 001234 · Usinagem MOD.01'}))});
    mocks.load.mockResolvedValue({...snapshot(),target:{kind:'piece',id:b.id,code:b.traceability_code},rows:decorateConsultationPieces([b])});
    const user=userEvent.setup();renderPage();await user.selectOptions(screen.getByLabelText('Consultar por'),'barcode');await user.type(screen.getByLabelText('Número ou código'),'MOD.01');await user.click(screen.getByRole('button',{name:'Consultar',exact:true}));
    const results=await screen.findByRole('region',{name:'Resultados da busca'});expect(within(results).getAllByRole('button')).toHaveLength(2);expect(mocks.load).not.toHaveBeenCalled();
    await user.click(within(results).getByRole('button',{name:/Peça 00000002/}));expect(await screen.findByRole('heading',{name:'Peça 00000002'})).toBeInTheDocument();expect(screen.queryByText('00000001')).not.toBeInTheDocument();
  });
  it('keeps later pages of a shared code available without automatically opening the last single result', async () => {
    const initial={kind:'piece',id:piece(1).id,code:'00000001',label:'Peça'};
    mocks.search.mockImplementation(({after})=>Promise.resolve({sector_id:sectorId,has_more:!after,next_after:!after ? initial.id : undefined,options:[after ? {...initial,id:piece(31).id,code:'00000031'} : initial]}));
    const user=userEvent.setup();renderPage();await user.selectOptions(screen.getByLabelText('Consultar por'),'barcode');await user.type(screen.getByLabelText('Número ou código'),'SHARED.01');await user.click(screen.getByRole('button',{name:'Consultar',exact:true}));
    await user.click(await screen.findByRole('button',{name:'Próximas peças'}));expect(await screen.findByRole('button',{name:/Peça 00000031/})).toBeInTheDocument();expect(mocks.load).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button',{name:'Peças anteriores'}));expect(await screen.findByRole('button',{name:/Peça 00000001/})).toBeInTheDocument();
  });
  it('shows a replacement code match in its own population and preserves audited label generation', async () => {
    const p=piece(4,{is_replacement:true});mocks.load.mockResolvedValue({...snapshot(),target:{kind:'piece',id:p.id,code:p.traceability_code},rows:decorateConsultationPieces([p])});
    renderPage(`/consulta-pedidos?kind=piece&id=${p.id}`);expect(await screen.findByRole('heading',{name:'Peça 00000004'})).toBeInTheDocument();
    expect(screen.getByLabelText('Composição')).toHaveValue('replacement');expect(screen.getByLabelText('Composição')).toBeDisabled();
    expect(screen.getByRole('button',{name:'Etiquetas 105 × 90 mm'})).toBeDisabled();expect(screen.getByRole('link',{name:'fluxo de Reposição'})).toHaveAttribute('href','/reposicao');
  });
  it('preserves the audited replacement label workflow while retaining replacement reports', async () => {
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    await screen.findByRole('button', { name: 'Etiquetas 105 × 90 mm' });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Composição' }), 'replacement');
    expect(screen.getByRole('button', { name: 'Etiquetas 105 × 90 mm' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Baixar PDF' })).toBeEnabled();
    expect(screen.getByRole('link', { name: 'fluxo de Reposição' })).toHaveAttribute('href', '/reposicao');
  });
  it('generates vector labels for a chosen range within the full filtered composition', async () => {
    mocks.load.mockResolvedValue({ ...snapshot(), rows: decorateConsultationPieces(Array.from({ length: 261 }, (_, i) => piece(i + 1, { piece_name: 'Sorrento' }))) });
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    await user.click(await screen.findByRole('button', { name: 'Sorrento 261' }));
    await user.click(screen.getByRole('button', { name: 'Próxima' }));
    await user.click(screen.getByRole('button', { name: 'Etiquetas 105 × 90 mm' }));
    const modal = within(screen.getByRole('dialog'));
    expect(modal.getByLabelText('Última etiqueta')).toHaveValue(200);
    await user.clear(modal.getByLabelText('Primeira etiqueta')); await user.type(modal.getByLabelText('Primeira etiqueta'), '201');
    await user.clear(modal.getByLabelText('Última etiqueta')); await user.type(modal.getByLabelText('Última etiqueta'), '261');
    await user.click(modal.getByRole('button', { name: 'Baixar etiquetas' }));
    expect(mocks.labels).toHaveBeenCalledWith(expect.objectContaining({ sector: mocks.workspace.context, filters: { category: 'sorrento', status: 'all', population: 'original', measureSearch: '', descriptionSearch: '' } }), { start: 201, end: 261, print: false, feedOrientation: 'wide' });
    expect(mocks.labels.mock.calls[0][0].snapshot.rows).toHaveLength(261);
    expect(await modal.findByRole('status')).toHaveTextContent('105 × 90 mm');
    mocks.labels.mockResolvedValueOnce({ records: 61, printed: true });
    await user.click(modal.getByRole('button', { name: 'Imprimir etiquetas' }));
    expect(mocks.labels.mock.calls.at(-1)[1].print).toBe(true);
    expect(await modal.findByRole('status')).toHaveTextContent('PDF aberto em nova aba');
    expect(modal.getByRole('status')).toHaveTextContent('Tamanho real / 100%');
  });
  it('keeps label failures visible and allows correcting the range without losing filters', async () => {
    mocks.labels.mockRejectedValue(new Error('Confira o intervalo selecionado.'));
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    await user.click(await screen.findByRole('button', { name: 'Etiquetas 105 × 90 mm' }));
    const modal = within(screen.getByRole('dialog')); await user.click(modal.getByRole('button', { name: 'Baixar etiquetas' }));
    expect(await modal.findByRole('alert')).toHaveTextContent('Confira o intervalo selecionado.');
    expect(modal.getByRole('button', { name: 'Baixar etiquetas' })).toBeEnabled();
  });
  it('exports the whole snapshot with active filters from page two and offers direct printing', async () => {
    mocks.load.mockResolvedValue({ ...snapshot(), rows: decorateConsultationPieces(Array.from({ length: 61 }, (_, i) => piece(i + 1, { piece_name: 'Sorrento' }))) });
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    await user.click(await screen.findByRole('button', { name: 'Sorrento 61' }));
    await user.click(screen.getByRole('button', { name: 'Próxima' }));
    await user.click(screen.getByRole('button', { name: 'Baixar PDF' }));
    expect(mocks.pdf.mock.calls[0][0]).toMatchObject({ sector: mocks.workspace.context, filters: { category: 'sorrento', status: 'all', population: 'original' } });
    expect(mocks.pdf.mock.calls[0][0].snapshot.rows).toHaveLength(61);
    expect(mocks.pdf.mock.calls[0][1]).toEqual({ print: false });
    await user.selectOptions(screen.getByLabelText('Situação'), 'blocked');
    await user.click(screen.getByRole('button', { name: 'Imprimir PDF' }));
    expect(mocks.pdf.mock.calls[1][0].filters.status).toBe('blocked');
    expect(mocks.pdf.mock.calls[1][1]).toEqual({ print: true });
  });

  it('blocks duplicate exports and recovers the buttons after a generation error', async () => {
    let fail;
    mocks.pdf.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    await user.click(await screen.findByRole('button', { name: 'Baixar PDF' }));
    expect(screen.getByRole('button', { name: 'Baixar PDF' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Imprimir PDF' })).toBeDisabled();
    fail(new Error('Falha ao gerar o PDF.'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao gerar o PDF.');
    expect(screen.getByRole('button', { name: 'Baixar PDF' })).toBeEnabled();
    expect(mocks.pdf).toHaveBeenCalledOnce();
  });
  it('searches by the selected mode, filters pieces and preserves whole-order totals', async () => {
    const user = userEvent.setup(); renderPage();
    await user.selectOptions(screen.getByLabelText('Consultar por'), 'order');
    await user.type(screen.getByLabelText('Número ou código'), '001234');
    await user.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
    await user.click(await screen.findByRole('button', { name: /Pedido 001234/ }));
    expect(await screen.findByText('00000003')).toBeInTheDocument();
    expect(mocks.search.mock.calls[0][0]).toMatchObject({ mode: 'order', text: '001234' });
    expect(mocks.load.mock.calls[0][1]).toBe(sectorId);
    await user.click(screen.getByRole('button', { name: /Sorrento/ }));
    expect(screen.getByText('00000002')).toBeInTheDocument();
    expect(screen.queryByText('00000001')).not.toBeInTheDocument();
    expect(screen.queryByText('00000003')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Peças do pedido/ })).toHaveTextContent('3');
    await user.selectOptions(screen.getByLabelText('Composição'), 'replacement');
    expect(screen.getByText('00000004')).toBeInTheDocument();
    expect(screen.queryByText('00000002')).not.toBeInTheDocument();
  });

  it('highlights the real general lot beside the order in details while preserving traceability and machining', async () => {
    const detail = snapshot();
    detail.rows[0] = { ...detail.rows[0], general_lot_code: '0015921', lot_code: 'PEDIDO-INTERNO-0042', machining_code: 'LAT01.000728481' };
    mocks.load.mockResolvedValue(detail);
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    const traceability = await screen.findByText('00000001');
    const row = within(traceability.closest('tr'));
    expect(row.getByText('001234', { exact: true })).toBeInTheDocument();
    expect(row.getByText('Rastreabilidade', { exact: true })).toBeInTheDocument();
    await user.click(row.getByRole('button', { name: 'Ver detalhes da peça 00000001' }));
    const dialog = screen.getByRole('dialog');
    const lot = within(dialog).getByRole('group', { name: 'Lote geral da peça' });
    expect(within(lot).getByText('Lote geral', { exact: true })).toBeInTheDocument();
    expect(within(lot).getByText('0015921', { exact: true }).tagName).toBe('STRONG');
    expect(within(dialog).getAllByText('0015921', { exact: true })).toHaveLength(1);
    expect(within(dialog).queryByText('PEDIDO-INTERNO-0042')).not.toBeInTheDocument();
    expect(within(dialog).getAllByText('001234', { exact: true }).length).toBeGreaterThan(0);
    expect(within(within(dialog).getByRole('group', { name: 'Rastreabilidade da peça' })).getByText('00000001', { exact: true })).toBeInTheDocument();
    expect(within(within(dialog).getByRole('group', { name: 'Código de barras', exact: true })).getByText('00000001', { exact: true })).toBeInTheDocument();
    await user.click(within(dialog).getByText('Ver códigos de barras da peça', { exact: true }));
    const barcode = within(within(dialog).getByRole('group', { name: 'Código de rastreabilidade' }));
    expect(barcode.getByText('00000001', { exact: true })).toBeInTheDocument();
    expect(barcode.getByRole('img', { name: 'Código de barras de rastreabilidade: 00000001', exact: true })).toBeInTheDocument();
    expect(within(within(dialog).getByRole('group', { name: 'Usinagem da peça' })).getByText('LAT01.000728481', { exact: true })).toBeInTheDocument();
    const machining = within(within(dialog).getByRole('group', { name: 'Código de usinagem' }));
    expect(machining.getByText('LAT01.000728481', { exact: true })).toBeInTheDocument();
    expect(machining.getByRole('img', { name: 'Código de barras de usinagem: LAT01.000728481', exact: true })).toBeInTheDocument();
    expect(within(dialog).getAllByText('Painel Tamburato').length).toBeGreaterThan(0);
    expect(within(dialog).getByRole('link', { name: 'Abrir na Rastreabilidade' })).toHaveAttribute('href', '/rastreabilidade?tab=search&q=00000001');
  });

  it('shows an explicit unknown general lot instead of using the order or internal lot number', async () => {
    const detail = snapshot();
    detail.rows[0] = { ...detail.rows[0], general_lot_code: null, lot_code: 'PEDIDO-INTERNO-0042' };
    mocks.load.mockResolvedValue(detail);
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    const traceability = await screen.findByText('00000001');
    await user.click(within(traceability.closest('tr')).getByRole('button', { name: 'Ver detalhes da peça 00000001' }));
    const dialog = screen.getByRole('dialog');
    const lot = within(dialog).getByRole('group', { name: 'Lote geral da peça' });
    expect(within(lot).getByText('Não informado')).toBeInTheDocument();
    expect(lot).not.toHaveTextContent('001234');
    expect(lot).not.toHaveTextContent('PEDIDO-INTERNO-0042');
    expect(within(dialog).getByText('001234', { exact: true })).toBeInTheDocument();
    expect(within(within(dialog).getByRole('group', { name: 'Rastreabilidade da peça' })).getByText('00000001', { exact: true })).toBeInTheDocument();
    expect(within(within(dialog).getByRole('group', { name: 'Código de barras', exact: true })).getByText('00000001', { exact: true })).toBeInTheDocument();
    await user.click(within(dialog).getByText('Ver códigos de barras da peça', { exact: true }));
    const barcode = within(within(dialog).getByRole('group', { name: 'Código de rastreabilidade' }));
    expect(barcode.getByText('00000001', { exact: true })).toBeInTheDocument();
    expect(barcode.getByRole('img', { name: 'Código de barras de rastreabilidade: 00000001', exact: true })).toBeInTheDocument();
  });

  it('shows the read failure without displaying composition totals', async () => {
    mocks.load.mockRejectedValue(new Error('Não foi possível atualizar a consulta.'));
    renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível atualizar a consulta.');
    expect(screen.queryByRole('button', { name: /^Peças do (pedido|lote)/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeEnabled();
  });

  it('shows manual Gallardo pieces and requires both oversize sides for dimensional highlighting', async () => {
    mocks.load.mockResolvedValue({ ...snapshot(), rows: decorateConsultationPieces([
      piece(1, { piece_name: 'PAINEL GALLARDO ZERO 6MM', length: 576, width: 706, manual_joinery: true, manual_joinery_reason: 'Baixa manual na Marcenaria' }),
      piece(2, { piece_name: 'PAINEL GALLARDO ZERO 15MM', length: 576, width: 706, requires_joinery: true }),
      piece(3, { piece_name: 'Painel comprido', length: 2400, width: 800 }),
      piece(4, { piece_name: 'Painel largo', length: 1800, width: 1258 }),
    ]) });
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    const joinery = await screen.findByRole('button', { name: 'Marcenaria especial 2' });
    expect(screen.getByRole('button', { name: /Peças especiais/ })).toHaveTextContent('3');
    const gallardoRow = screen.getByText('00000001').closest('tr');
    expect(within(gallardoRow).getByText('576 × 706 × 18 mm')).toBeInTheDocument();
    expect(within(gallardoRow).getByText('Marcenaria especial')).toBeInTheDocument();
    await user.click(joinery);
    expect(screen.getByText('00000001')).toBeInTheDocument();
    expect(screen.getByText('00000002')).toBeInTheDocument();
    expect(screen.queryByText('00000003')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ver detalhes da peça 00000001' }));
    expect(within(screen.getByRole('dialog')).getByText('Baixa manual na Marcenaria')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Dimensões > 1.200 mm 1' }));
    expect(screen.getByText('00000004')).toBeInTheDocument();
    expect(screen.queryByText('00000003')).not.toBeInTheDocument();
    expect(screen.queryByText('00000001')).not.toBeInTheDocument();
    expect(screen.getByText('Painel grande')).toBeInTheDocument();
  });

  it('prevents a search until a sector has been selected', async () => {
    mocks.workspace.context = null;
    const user = userEvent.setup(); renderPage();
    await user.type(screen.getByLabelText('Número ou código'), '001234');
    expect(screen.getByRole('button', { name: 'Consultar', exact: true })).toBeDisabled();
    expect(mocks.search).not.toHaveBeenCalled();
  });

  it('opens the full card population after a previous situation filter and keeps the card selected on repeat', async () => {
    const outerScroll = vi.spyOn(window, 'scrollTo');
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    await screen.findByText('00000003');
    const content = screen.getByRole('main');
    content.scrollTop = 250;
    vi.spyOn(content, 'getBoundingClientRect').mockReturnValue({ top: 60 });
    const result = screen.getByRole('region', { name: 'Relação de peças' });
    vi.spyOn(result, 'getBoundingClientRect').mockReturnValue({ top: 600 });
    await user.selectOptions(screen.getByLabelText('Situação'), 'completed');
    expect(screen.getByText('00000001')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sorrento 1' }));
    expect(screen.getByLabelText('Situação')).toHaveValue('all');
    expect(screen.getByText('00000002')).toBeInTheDocument();
    expect(mocks.contentScroll).toHaveBeenCalledWith({ top: 774, behavior: 'smooth' });
    expect(mocks.scroll).not.toHaveBeenCalled();
    expect(outerScroll).not.toHaveBeenCalled();
    expect(content.scrollTop).toBe(250);
    expect(result).toHaveFocus();
    expect(screen.queryByText('00000001')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sorrento 1' }));
    expect(screen.queryByText('00000003')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sorrento 1' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('filters each new product card and preserves the joinery exceptions and shared visual icons', async () => {
    const names = ['PAINEL GALLARDO', 'PORTA MARANELLO', 'RÉGUA BATENTE', 'PAILEO', 'PAINEL EDI', 'Mão amiga', 'Painel grande'];
    mocks.load.mockResolvedValue({ ...snapshot(), rows: decorateConsultationPieces(names.map((piece_name, i) => piece(i + 1, { piece_name, length: i === 6 ? 2400 : 500 }))) });
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    await screen.findByRole('button', { name: 'Gallardo 1' });
    for (const [index, label] of ['Gallardo', 'Maranelo', 'Réguas', 'PaiLeo', 'Painel Edi'].entries()) {
      const card = screen.getByRole('button', { name: `${label} 1` });
      expect(card.querySelector('svg')).toBeInTheDocument();
      await user.click(card);
      expect(card).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText(String(index + 1).padStart(8, '0'))).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Peças do pedido/ })).toHaveTextContent('7');
      expect(screen.getByText('1 peça · 1 registro no filtro')).toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: 'Marcenaria especial 5' }));
    expect(screen.getByText('00000001')).toBeInTheDocument();
    expect(screen.queryByText('00000006')).not.toBeInTheDocument();
    expect(screen.queryByText('00000007')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mão amiga 1' }));
    expect(screen.getByText('00000006')).toBeInTheDocument();
    expect(screen.queryByText('00000001')).not.toBeInTheDocument();
  });

  it('respects reduced motion and never scrolls an ancestor outside the application content', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true });
    const outerScroll = vi.spyOn(window, 'scrollTo');
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    await user.click(await screen.findByRole('button', { name: 'Sorrento 1' }));
    expect(mocks.contentScroll).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
    screen.getByRole('main').removeAttribute('data-app-scroll');
    mocks.contentScroll.mockClear();
    await user.click(screen.getByRole('button', { name: 'Sorrento 1' }));
    expect(screen.getByRole('region', { name: 'Relação de peças · Sorrento' })).toHaveFocus();
    expect(mocks.contentScroll).not.toHaveBeenCalled();
    expect(mocks.scroll).not.toHaveBeenCalled();
    expect(outerScroll).not.toHaveBeenCalled();
  });

  it('navigates directly to the correct summary and pagination for a 2676-piece general lot', async () => {
    const all = Array.from({ length: 2676 }, (_, i) => piece(i + 1, { piece_name: i < 60 ? 'SORRENTO' : 'Peça comum', completed_steps: i % 2 ? ['cut', 'edge'] : ['cut'] }));
    mocks.load.mockResolvedValue({ ...snapshot(), target: { kind: 'general_lot', id: orderId, code: '15855' }, rows: decorateConsultationPieces(all) });
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=general_lot&id=${orderId}`);
    await user.click(await screen.findByRole('button', { name: 'Ver lote completo' }));
    await user.click(await screen.findByRole('button', { name: /Especiais não concluídas/ }));
    expect(screen.getByLabelText('Situação')).toHaveValue('pending');
    await user.click(screen.getByRole('button', { name: 'Sorrento 60' }));
    const result = screen.getByRole('region', { name: 'Relação de peças · Sorrento' });
    expect(result).toHaveFocus();
    expect(mocks.contentScroll).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    expect(mocks.scroll).not.toHaveBeenCalled();
    expect(within(result).getByText('60 peças · 60 registros no filtro')).toBeInTheDocument();
    expect(within(result).getByText('Exibindo 1–50 de 60 registros · Situação: Todas')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Peças do lote/ })).toHaveTextContent('2.676');
    await user.click(within(result).getByRole('button', { name: 'Próxima' }));
    expect(within(result).getByText('Exibindo 51–60 de 60 registros · Situação: Todas')).toBeInTheDocument();
    expect(screen.getByText('00000060')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sorrento 60' }));
    expect(within(result).getByText('Página 1 de 2')).toBeInTheDocument();
    await user.click(within(result).getByRole('button', { name: 'Ver todas as peças' }));
    expect(within(result).getByText('2.676 peças · 2.676 registros no filtro')).toBeInTheDocument();
  });

  it('removes the French support card and displays packaging on product cards, rows and details', async () => {
    mocks.load.mockResolvedValue({ ...snapshot(), rows: decorateConsultationPieces([
      piece(1, { piece_name: 'PaiLeo', quantity: 2 }), piece(2, { piece_name: 'Painel Edi' }), piece(3, { piece_name: 'Mão francesa' }),
    ]) });
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    const paileo = await screen.findByRole('button', { name: 'PaiLeo 2' });
    expect(within(paileo).getByText('Embalagem especial: caixa')).toBeInTheDocument();
    expect(within(screen.getByRole('button', { name: 'Painel Edi 1' })).getByText('Embalagem padrão')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Mão francesa/ })).not.toBeInTheDocument();
    expect(within(screen.getByText('00000001').closest('tr')).getByText('Embalagem especial: caixa')).toBeInTheDocument();
    expect(within(screen.getByText('00000002').closest('tr')).getByText('Embalagem padrão')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ver detalhes da peça 00000001' }));
    expect(within(screen.getByRole('region', { name: 'Orientação de embalagem' })).getByText('PaiLeo deve receber embalagem especial em caixa.')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Ver detalhes da peça 00000002' }));
    expect(within(screen.getByRole('region', { name: 'Orientação de embalagem' })).getByText('Painel Edi deve receber embalagem padrão.')).toBeInTheDocument();
  });
});



