import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { consultationDrawingKey } from '@/lib/consultationDrawingService';
const mocks = vi.hoisted(() => ({ drawings: vi.fn(), search: vi.fn(), load: vi.fn(), save: vi.fn(), recipients: vi.fn(), options: vi.fn(), captureDispose: vi.fn(), captureReference: null, sector: { id: '00000000-0000-4000-8000-000000000900', generation: 1, name: 'LSM' } }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: mocks.sector, switching: false }) }));
vi.mock('@/lib/consultationDrawingService', async importOriginal => ({ ...await importOriginal(), loadConsultationResultDrawings: mocks.drawings }));
vi.mock('@/lib/mobilePieceSearchService', () => ({ searchMobilePieces: mocks.search, listMobilePieceFilterOptions: mocks.options }));
vi.mock('@/lib/savedPieceLabelsService', () => ({ savePieceLabel: mocks.save, listSavedPieceLabelRecipients: mocks.recipients }));
// Stand-in for the standard Lotes e Pedidos piece modal: loads the piece by id like the real one
// and renders the host-specific extra content (label saving) below the details.
vi.mock('@/components/consultation/PieceDetailDialog', async () => {
  const React = await import('react');
  function Detail({ pieceId, pieceExtra, onClose }) {
    const [piece, setPiece] = React.useState(null);
    React.useEffect(() => {
      let alive = true;
      void mocks.load({ kind: 'piece', id: pieceId, source: 'pcp' }).then(data => { if (alive) setPiece(data.rows[0]); });
      return () => { alive = false; };
    }, [pieceId]);
    return <section role="dialog" aria-label="Detalhes da peça"><button type="button" onClick={onClose}>Fechar detalhes</button>
      {piece && <><p>Cliente: {piece.customer_name}</p>{pieceExtra?.(piece)}</>}</section>;
  }
  return { default: Detail };
});
vi.mock('@/components/consultation/MobilePieceCapture', async () => {
  const React = await import('react');
  function Capture({ onReference }) { React.useEffect(() => () => mocks.captureDispose(), []); return <button type="button" onClick={() => onReference(mocks.captureReference || { query: '0010012989', filters: {}, origin: 'label_text' })}>Usar código extraído para revisar</button>; }
  return { default: Capture };
});
import MobilePieceConsultation from './MobilePieceConsultation';
const id = '00000000-0000-4000-8000-000000000001';
const row = { id, traceability_code: '0010012989', piece_name: 'LATERAL ESQUERDA', order_number: '143364', general_lot_code: '15783', customer_name: 'CLIENTE TESTE', environment: 'COZINHA', material: 'MDF CINZA', color: 'CINZA', length: 700, width: 590, thickness: 15, machining_code: 'LAT00360661A', is_replacement: false };
const answer = rows => ({ sector_id: mocks.sector.id, sector_generation: mocks.sector.generation, rows, has_more: false, match_kind: 'candidates', exact_piece_id: null });
const mount = (drawing) => {
  const client = new QueryClient();
  if (drawing) client.setQueryData(consultationDrawingKey(row, mocks.sector), drawing);
  return render(<MemoryRouter><MobilePieceConsultation /></MemoryRouter>, {
    wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
};
const input = () => screen.getByRole('textbox', { name: 'Código, lote, pedido ou cliente' });
const find = async (text = '0010012989') => { await userEvent.type(input(), text); await userEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true })); return screen.findByRole('button', { name: /Ver detalhes de/ }); };
const second = { ...row, id: '00000000-0000-4000-8000-000000000002', traceability_code: '0010012990' };
const findMany = async () => { await userEvent.type(input(), '0010012989'); await userEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true })); return screen.findAllByRole('button', { name: /Ver detalhes de/ }); };
beforeEach(() => {
  mocks.sector = { id: '00000000-0000-4000-8000-000000000900', generation: 1, name: 'LSM' };
  mocks.drawings.mockReset().mockImplementation(async pieces => pieces.map(piece => ({ piece, label: null, warnings: [] })));
  mocks.search.mockReset().mockImplementation(async () => answer([row]));
  mocks.load.mockReset().mockImplementation(async target => ({ found: true, sector_id: mocks.sector.id, target: { kind: 'piece', id: target.id }, rows: [row] }));
  mocks.options.mockReset().mockImplementation(async ({ kind }) => ({ kind, requires_lot: false, has_more: false, options: [] }));
  mocks.captureDispose.mockReset(); mocks.captureReference = null;
  mocks.save.mockReset().mockImplementation(async ({ pieceId }) => ({ row: { piece_id: pieceId }, sector_id: mocks.sector.id, sector_generation: mocks.sector.generation }));
  mocks.recipients.mockReset().mockImplementation(async () => ({ rows: [{ id: '00000000-0000-4000-8000-000000000010', name: 'Pessoa autorizada A' }, { id: '00000000-0000-4000-8000-000000000011', name: 'Pessoa autorizada B' }], has_more: false, sector_id: mocks.sector.id, sector_generation: mocks.sector.generation }));
});
describe('consulta móvel de peças', () => {
  it('crosses partial photo references when the printed identifier is unreadable and keeps pagination in that scope', async () => {
    const partial = { query: '', filters: { environment: 'SALA', measure_search: '700x590x15mm' } };
    mocks.captureReference = { query: 'UNCLEAR-ERP', filters: {}, origin: 'label_text', searchPlan: [{ query: 'UNCLEAR-ERP', filters: {} }, partial] };
    mocks.search.mockImplementation(async ({ query }) => query ? answer([]) : { ...answer([row, { ...row, id: '00000000-0000-4000-8000-000000000002' }]), has_more: true });
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Ler etiqueta' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Usar código extraído para revisar' }));
    await waitFor(() => expect(mocks.search).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/Busca por referências parciais da foto/)).toBeVisible();
    expect(mocks.search.mock.lastCall[0]).toMatchObject({ ...partial, offset: 0 });
    await userEvent.click(screen.getByRole('button', { name: 'Próxima', exact: true }));
    await waitFor(() => expect(mocks.search).toHaveBeenCalledTimes(3));
    expect(mocks.search.mock.lastCall[0]).toMatchObject({ ...partial, offset: 20 });
  });
  it('removes the combined measure field while keeping general search and label capture', () => {
    mount();
    expect(screen.queryByLabelText('Buscar por medidas', { exact: true })).not.toBeInTheDocument();
    expect(input()).toBeVisible();
    expect(screen.getByRole('button', { name: 'Ler etiqueta', exact: true })).toBeVisible();
  });
  it('loads drawings for every search result before opening any detail', async () => {
    const pieces = [row, {...row,id:'second',traceability_code:'00000002',piece_name:'BASE'}];
    mocks.search.mockResolvedValue(answer(pieces));
    mocks.drawings.mockImplementation(async pieces => pieces.map(piece => ({piece,warnings:[],label:{DESENHO_VETOR:{width:64,height:32,rects:[[1,2,25,13]]}}})));
    mount(); await userEvent.type(input(), 'BASE'); await userEvent.click(screen.getByRole('button',{name:'Consultar',exact:true}));
    await waitFor(() => expect(screen.getAllByRole('img',{name:'Desenho importado da peça'})).toHaveLength(2));
    expect(mocks.load).not.toHaveBeenCalled(); expect(mocks.drawings).toHaveBeenCalledOnce();
  });
  it('recovers drawing downloads explicitly after a failure', async () => {
    mocks.drawings.mockRejectedValueOnce(new Error('offline')).mockImplementation(async pieces => pieces.map(piece => ({piece,warnings:[],label:{DESENHO_VETOR:{width:64,height:32,rects:[[1,2,25,13]]}}})));
    mount(); await find(); await userEvent.click(await screen.findByRole('button',{name:'Tentar carregar desenhos novamente'}));
    expect(await screen.findByRole('img',{name:'Desenho importado da peça'})).toBeVisible(); expect(mocks.drawings).toHaveBeenCalledTimes(2);
  });
  it('reuses an imported drawing that is already cached for the selected piece', async () => {
    mount({ label: { DESENHO_VETOR: { width: 64, height: 32, rects: [[1, 2, 25, 13]] } } });
    await find();
    await waitFor(() => expect(screen.getByRole('article').querySelector('.lf-locate-thumbnail svg')).toHaveAttribute('viewBox', '0 0 64 32'));
    expect(mocks.load).toHaveBeenCalledOnce();
  });
  it('applies measurements explicitly selected from a photo with no barcode as a single bounded search', async () => {
    mocks.captureReference = { query: '', filters: {}, measureSearch: '500x150.75x150.75mm', origin: 'measure_photo' };
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'Buscar medidas por foto' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Usar código extraído para revisar' }));
    expect(await screen.findByRole('button', { name: /Ver detalhes de/ })).toBeVisible();
    expect(screen.getByText('Medidas consultadas: 500x150.75x150.75mm')).toBeVisible();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 500)); });
    expect(mocks.search).toHaveBeenCalledTimes(1);
    expect(mocks.search.mock.lastCall[0]).toMatchObject({ query: '', filters: { measure_search: '500x150.75x150.75mm' } });
  });
  it('shows editable measures immediately with the phone decimal keyboard and no request until submission', () => {
    mount();
    const group = screen.getByRole('group', { name: 'Medidas da peça (mm)' });
    for (const name of ['Comprimento (mm)', 'Largura (mm)', 'Espessura (mm)']) {
      expect(within(group).getByLabelText(name)).toBeVisible();
      expect(within(group).getByLabelText(name)).toHaveAttribute('inputmode', 'decimal');
      expect(within(group).getByLabelText(name)).toHaveAttribute('enterkeyhint', 'search');
    }
    expect(screen.getByRole('button', { name: /Outros filtros/ })).toHaveAttribute('aria-expanded', 'false');
    expect(mocks.search).not.toHaveBeenCalled();
  });
  it('searches only the typed measures with Enter and displays the corresponding piece, order and lot', async () => {
    mount();
    await userEvent.type(screen.getByLabelText('Comprimento (mm)'), '700');
    await userEvent.type(screen.getByLabelText('Largura (mm)'), '590');
    expect(mocks.search).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Espessura (mm)'), '15{Enter}');
    expect(await screen.findByRole('button', { name: 'Ver detalhes de LATERAL ESQUERDA' })).toBeVisible();
    expect(mocks.search).toHaveBeenCalledExactlyOnceWith({ query: '', filters: { length: 700, width: 590, thickness: 15 }, limit: 20, offset: 0, sectorId: mocks.sector.id }, expect.any(AbortSignal));
    expect(screen.getByText(/Medidas consultadas:/)).toHaveTextContent('Comprimento: 700 mm · Largura: 590 mm · Espessura: 15 mm');
    // One piece from an explicit search opens the standard piece modal; nothing is saved by itself.
    expect(await screen.findByRole('dialog', { name: 'Detalhes da peça' })).toHaveTextContent('Cliente: CLIENTE TESTE');
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith({ kind: 'piece', id, source: 'pcp' });
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it('accepts one short or decimal dimension without requiring a code or the other dimensions', async () => {
    mocks.search.mockResolvedValue(answer([]));
    mount();
    await userEvent.type(screen.getByLabelText('Largura (mm)'), '96,5');
    await userEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
    await screen.findByText(/Nenhuma peça corresponde/);
    expect(mocks.search.mock.calls[0][0]).toMatchObject({ query: '', filters: { width: 96.5 } });
    expect(screen.getByText(/Medidas consultadas:/)).toHaveTextContent('Largura: 96,5 mm');
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it('refreshes edited measures automatically and paginates the updated result', async () => {
    mocks.search.mockResolvedValue({ ...answer([row, { ...row, id: '00000000-0000-4000-8000-000000000002' }]), has_more: true });
    mount();
    await userEvent.type(screen.getByLabelText('Comprimento (mm)'), '700');
    await userEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
    await screen.findByText(/Medidas consultadas:/);
    await userEvent.clear(screen.getByLabelText('Comprimento (mm)'));
    await userEvent.type(screen.getByLabelText('Comprimento (mm)'), '800');
    await waitFor(() => expect(mocks.search).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/Medidas consultadas:/)).toHaveTextContent('Comprimento: 800 mm');
    await userEvent.click(screen.getByRole('button', { name: /Próxima/ }));
    await waitFor(() => expect(mocks.search).toHaveBeenCalledTimes(3));
    expect(mocks.search.mock.lastCall[0]).toMatchObject({ query: '', filters: { length: 800 }, offset: 20 });
  });
  it('rejects an invalid measure locally and keeps it editable without querying or altering production', async () => {
    mount();
    await userEvent.type(screen.getByLabelText('Comprimento (mm)'), '-5');
    await userEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
    expect(await screen.findByRole('alert')).toHaveTextContent('medidas positivas em milímetros');
    expect(screen.getByLabelText('Comprimento (mm)')).toHaveValue('-5');
    expect(mocks.search).not.toHaveBeenCalled(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it('shows the imported Item separately and never treats it as an absent A/B machining program', async () => {
    const item = { ...row, piece_code: 'FUN01.000232339', machining_code: 'FUN01.000232339', machining_side_a: null, machining_side_b: null };
    mocks.search.mockResolvedValue(answer([item, { ...item, id: '00000000-0000-4000-8000-000000000002' }]));
    mount(); await findMany();
    const [card] = screen.getAllByRole('article');
    expect(card).toHaveTextContent('Item FUN01.000232339');
    expect(card).not.toHaveTextContent(/Usinagem\s*[AB]\b/);
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it('does not search or activate a camera on load or typing; one explicit action sends a bounded search', async () => {
    mount(); expect(mocks.search).not.toHaveBeenCalled();
    await userEvent.type(input(), '0010012989'); expect(mocks.search).not.toHaveBeenCalled();
    expect(screen.queryByText('Usar código extraído para revisar')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
    expect(await screen.findByRole('button', { name: /Ver detalhes de/ })).toBeVisible();
    expect(mocks.search).toHaveBeenCalledWith({ query: '0010012989', filters: {}, limit: 20, offset: 0, sectorId: mocks.sector.id }, expect.any(AbortSignal));
    expect(mocks.load).toHaveBeenCalledOnce();
  });
  it('keeps ambiguity visible and never selects or prints a piece automatically', async () => {
    mocks.search.mockResolvedValue(answer([row, { ...row, id: '00000000-0000-4000-8000-000000000002', traceability_code: '0010012990' }]));
    mount(); await userEvent.type(input(), 'LATERAL'); await userEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
    expect(await screen.findByText(/Há mais de uma peça/)).toBeVisible(); expect(screen.getAllByRole('button', { name: /Ver detalhes de/ })).toHaveLength(2);
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it('uses all reviewed filters, including positive typed measures, only when submitting', async () => {
    mount(); await userEvent.click(screen.getByRole('button', { name: /Outros filtros/ }));
    await userEvent.type(screen.getByLabelText('Cliente'), 'CLIENTE TESTE');
    await userEvent.type(screen.getByLabelText('Lote'), '015783');
    await userEvent.type(screen.getByLabelText('Comprimento (mm)'), '700');
    await userEvent.type(screen.getByLabelText('Largura (mm)'), '590,5');
    expect(mocks.search).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
    expect(mocks.search.mock.calls[0][0].filters).toEqual({ customer: 'CLIENTE TESTE', lot: '015783', length: 700, width: 590.5 });
  });
  it('suggests existing orders and colors only after an existing lot is chosen, and keeps free typing', async () => {
    mocks.options.mockImplementation(async ({ kind, lot }) => kind === 'lot'
      ? { kind, requires_lot: false, has_more: false, options: [{ value: '16097', context: 'lote.csv' }] }
      : { kind, requires_lot: false, has_more: false, options: [{ value: kind === 'order' ? 'PED-1' : 'BRANCO', context: lot }] });
    const { container } = mount();
    await waitFor(() => expect(mocks.options).toHaveBeenCalledWith(expect.objectContaining({ kind: 'lot' }), expect.anything()));
    expect(container.querySelectorAll('#lf-locate-options-order option')).toHaveLength(0);
    await userEvent.type(screen.getByLabelText('Lote'), '16097');
    await waitFor(() => expect(container.querySelectorAll('#lf-locate-options-order option')).toHaveLength(1));
    await waitFor(() => expect(container.querySelectorAll('#lf-locate-options-color option')).toHaveLength(1));
    expect(mocks.options).toHaveBeenCalledWith(expect.objectContaining({ kind: 'order', lot: '16097' }), expect.anything());
    await userEvent.type(screen.getByLabelText('Cor'), 'cor livre');
    await userEvent.type(input(), 'LATERAL'); await userEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
    expect(mocks.search.mock.calls[0][0].filters).toMatchObject({ lot: '16097', color: 'cor livre' });
  });
  it('still searches by typed lot when the optional suggestions fail', async () => {
    mocks.options.mockRejectedValue(new Error('indisponível'));
    mount(); await userEvent.type(screen.getByLabelText('Lote'), '16097');
    await userEvent.type(screen.getByLabelText('Comprimento (mm)'), '700'); await userEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
    expect(mocks.search.mock.calls[0][0].filters).toEqual({ lot: '16097', length: 700 });
  });
  it('explicitly labels a candidate matched by swapped face axes without changing its registered dimensions', async () => {
    mocks.search.mockResolvedValue(answer([{ ...row, length: 590, width: 700, matched_measure_orientation: 'swapped_face' }]));
    mount(); await find('LATERAL');
    expect(screen.getByText(/Medidas encontradas com os eixos da face invertidos/)).toBeVisible();
    expect(screen.getByText('590 × 700 × 15 mm')).toBeVisible();
    expect(mocks.load).toHaveBeenCalledOnce();
  });
  it('opens the standard piece modal for the chosen piece and requires confirmation before saving the label', async () => {
    mocks.search.mockResolvedValue(answer([row, second]));
    mount(); const [first] = await findMany();
    expect(mocks.load).not.toHaveBeenCalled(); expect(screen.queryByRole('dialog', { name: 'Detalhes da peça' })).not.toBeInTheDocument();
    await userEvent.click(first);
    const dialog = await screen.findByRole('dialog', { name: 'Detalhes da peça' });
    expect(await within(dialog).findByRole('checkbox', { name: /Conferi pedido/ })).not.toBeChecked();
    expect(within(dialog).getByRole('button', { name: 'Salvar para imprimir no computador' })).toBeDisabled();
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith({ kind: 'piece', id, source: 'pcp' });
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it('closes the standard modal and lets the same piece be opened again', async () => {
    mocks.search.mockResolvedValue(answer([row, second]));
    mount(); const [first] = await findMany();
    await userEvent.click(first);
    await userEvent.click(await screen.findByRole('button', { name: 'Fechar detalhes' }));
    expect(screen.queryByRole('dialog', { name: 'Detalhes da peça' })).not.toBeInTheDocument();
    await userEvent.click(first);
    expect(await screen.findByRole('dialog', { name: 'Detalhes da peça' })).toBeVisible();
  });
  it('does not open the modal for searches refreshed while typing measures', async () => {
    mount();
    await userEvent.type(screen.getByLabelText('Comprimento (mm)'), '700');
    expect(await screen.findByRole('button', { name: 'Ver detalhes de LATERAL ESQUERDA' })).toBeVisible();
    expect(screen.queryByRole('dialog', { name: 'Detalhes da peça' })).not.toBeInTheDocument();
    expect(mocks.load).not.toHaveBeenCalled();
  });
  it('opens the unique candidate after explicitly choosing an extracted reference while preserving confirmation before labeling', async () => {
    mocks.search.mockResolvedValue({ ...answer([row]), match_kind: 'exact_identifier', exact_piece_id: id });
    mount(); await userEvent.click(screen.getByRole('button', { name: 'Ler etiqueta', exact: true }));
    await userEvent.click(await screen.findByRole('button', { name: 'Usar código extraído para revisar' }));
    expect(input()).toHaveValue('0010012989'); expect(mocks.search).toHaveBeenCalledOnce();
    expect(await screen.findByText(/Referências extraídas da etiqueta/)).toBeVisible();
    expect(await screen.findByRole('heading', { name: 'Resultados' })).toBeVisible();
    expect(screen.getByText(/Confira os dados desta leitura/)).toBeVisible();
    expect(await screen.findByRole('button', { name: 'Salvar para imprimir no computador' })).toBeDisabled();
    expect(screen.getByRole('dialog', { name: 'Detalhes da peça' })).toBeVisible();
  });
  it('aborts and discards results, selected pieces and capture sessions on sector generation changes', async () => {
    let resolve;
    mocks.search.mockImplementation(() => new Promise(done => { resolve = done; }));
    const page = mount(); await userEvent.type(input(), '0010012989'); await userEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
    const signal = mocks.search.mock.calls[0][1];
    await userEvent.click(screen.getByRole('button', { name: 'Ler etiqueta', exact: true })); await screen.findByText('Usar código extraído para revisar');
    mocks.sector = { ...mocks.sector, generation: 2, name: 'OUTRO SETOR' };
    page.rerender(<MemoryRouter><MobilePieceConsultation /></MemoryRouter>);
    expect(signal.aborted).toBe(true); expect(mocks.captureDispose).toHaveBeenCalledOnce();
    resolve({ ...answer([row]), sector_generation: 1 });
    await waitFor(() => expect(input()).toHaveValue(''));
    expect(screen.queryByText('LATERAL ESQUERDA')).not.toBeInTheDocument();
  });
  it('retains replacement label audit rules instead of printing through the generic original-piece flow', async () => {
    mocks.load.mockResolvedValue({ found: true, sector_id: mocks.sector.id, rows: [{ ...row, is_replacement: true }] });
    mount(); await userEvent.click(await find());
    expect(await screen.findByText(/Esta peça é uma reposição/)).toBeVisible();
    expect(screen.queryByRole('button', { name: /Imprimir etiqueta/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Salvar para imprimir no computador' })).not.toBeInTheDocument(); expect(mocks.save).not.toHaveBeenCalled();
  });
  it('saves only a confirmed authoritative original ID for the same account sector without generating a PDF', async () => {
    mount(); await userEvent.click(await find());
    const save = await screen.findByRole('button', { name: 'Salvar para imprimir no computador' });
    expect(save).toBeDisabled(); expect(mocks.save).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('checkbox', { name: /Conferi pedido/ })); await userEvent.click(save);
    expect(mocks.save).toHaveBeenCalledWith({ pieceId: id, sectorId: mocks.sector.id, recipientIds: [] }, expect.any(AbortSignal));
    expect(await screen.findByText(/Etiqueta salva na sua conta e neste setor/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Abrir etiquetas salvas' })).toHaveAttribute('href', '/etiquetas-salvas');
    expect(screen.getByRole('button', { name: 'Etiqueta salva para imprimir no computador' })).toBeDisabled();
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.recipients).not.toHaveBeenCalled();
  });
  it('cancels a stuck save promptly and sends no retry or success claim for an uncertain mutation', async () => {
    let resolve; mocks.save.mockImplementation(() => new Promise(done => { resolve = done; }));
    mount(); await userEvent.click(await find()); await userEvent.click(await screen.findByRole('checkbox', { name: /Conferi pedido/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Salvar para imprimir no computador' }));
    const signal = mocks.save.mock.calls[0][1]; await userEvent.click(await screen.findByRole('button', { name: 'Cancelar salvamento' }));
    expect(signal.aborted).toBe(true); expect(await screen.findByText(/Salvamento interrompido/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Salvar para imprimir no computador' })).toBeDisabled();
    resolve({ row: { piece_id: id }, sector_id: mocks.sector.id, sector_generation: 1 });
    expect(mocks.save).toHaveBeenCalledOnce(); expect(screen.queryByText(/Etiqueta salva na sua conta e neste setor/)).not.toBeInTheDocument();
  });

  it('keeps noisy OCR suggestions out of the initial search and allows explicit editable refinement', async () => {
    mocks.captureReference = { query: '0010012989', filters: {}, suggestedFilters: { customer: 'CL1ENTE COM ERRO', width: '590' }, origin: 'label_text' };
    mount(); await userEvent.click(screen.getByRole('button', { name: 'Ler etiqueta', exact: true }));
    await userEvent.click(await screen.findByRole('button', { name: 'Usar código extraído para revisar' }));
    await screen.findByRole('checkbox', { name: /Conferi pedido/ });
    expect(mocks.search.mock.calls[0][0].filters).toEqual({});
    expect(screen.getByLabelText('Cliente')).not.toBeVisible();
    await userEvent.click(screen.getByText('Refinar com outros dados extraídos'));
    await userEvent.click(screen.getByRole('button', { name: 'Cliente: CL1ENTE COM ERRO' }));
    expect(screen.getByLabelText('Cliente')).toHaveValue('CL1ENTE COM ERRO');
    expect(mocks.search).toHaveBeenCalledOnce();
    await userEvent.clear(screen.getByLabelText('Cliente')); await userEvent.type(screen.getByLabelText('Cliente'), 'CLIENTE TESTE');
    await userEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
    expect(mocks.search.mock.calls[1][0].filters).toEqual({ customer: 'CLIENTE TESTE' });
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it('releases a stalled search after a bounded deadline without retrying or displaying stale results', async () => {
    let resolve; mocks.search.mockImplementation(() => new Promise(done => { resolve = done; }));
    mount(); await userEvent.type(input(), '0010012989'); vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Consultar', exact: true }));
      await act(async () => {});
      const signal = mocks.search.mock.calls[0][1];
      await act(async () => { await vi.advanceTimersByTimeAsync(12001); });
      expect(screen.getByRole('alert')).toHaveTextContent('mais de 12 segundos');
      expect(signal.aborted).toBe(true); expect(mocks.search).toHaveBeenCalledOnce();
      expect(screen.getByRole('button', { name: 'Consultar', exact: true })).toBeEnabled();
      await act(async () => { resolve(answer([row])); });
      expect(screen.queryByRole('button', { name: /Ver detalhes de/ })).not.toBeInTheDocument();
      expect(mocks.load).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  it('loads eligible people only on expansion and shares the confirmed reference with the explicitly chosen accounts', async () => {
    mount(); await userEvent.click(await find()); await screen.findByRole('checkbox', { name: /Conferi pedido/ });
    expect(mocks.recipients).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /Compartilhar com outros usuários/ }));
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Pessoa autorizada A' })); await userEvent.click(screen.getByRole('checkbox', { name: 'Pessoa autorizada B' }));
    expect(screen.getByText(/Compartilhar não concede novas permissões/)).toBeVisible();
    await userEvent.click(screen.getByRole('checkbox', { name: /Conferi pedido/ })); await userEvent.click(screen.getByRole('button', { name: 'Salvar para imprimir no computador' }));
    expect(mocks.save).toHaveBeenCalledWith({ pieceId: id, sectorId: mocks.sector.id, recipientIds: ['00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000011'] }, expect.any(AbortSignal));
    expect(await screen.findByText(/Compartilhada também com 2 usuário\(s\) escolhido\(s\)/)).toBeVisible();
  });
});

