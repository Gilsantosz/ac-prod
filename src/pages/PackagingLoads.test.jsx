import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/utils/renderWithProviders';
import PackagingLoads from './PackagingLoads';

const api = vi.hoisted(() => ({ lots: vi.fn(), loads: vi.fn(), report: vi.fn(), complete: vi.fn(), reopen: vi.fn(), pdf: vi.fn(), packed: vi.fn(), packedPdf: vi.fn(), download: vi.fn(), current: vi.fn(), images: vi.fn() }));
vi.mock('@/lib/packagingLoadService', async importOriginal => ({ ...await importOriginal(), listLoadLots: api.lots, getBatchLoads: api.loads, getLoadReport: api.report, getPackedReport: api.packed, completeLoad: api.complete, reopenLoad: api.reopen }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/exportPackagingLoad', () => ({ packagingLoadFile: api.pdf }));
vi.mock('@/lib/exportPackagingPacked', () => ({ packagingPackedFile: api.packedPdf }));
vi.mock('@/lib/pdfPageImages', () => ({ pdfPageImages: api.images }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'lsm', name: 'LSM' } }) }));

const load = extra => ({ load_code: '9000101', orders: 2, customers: 2, pieces: 10, packed: 7, produced: 0, loaded: 0, ready: 7, area_m2: 4.2, trips: [], ...extra });
const detail = (loads, extra = {}) => ({ batch_id: 'b1', lot: '90001', can_complete: true, can_reopen: true, loads, ...extra });
const made = (name, pieces = 7) => ({ file: new File(['%PDF-'], `${name}.pdf`, { type: 'application/pdf' }), title: `Título ${name}`, pieces, assertCurrent: api.current, download: api.download });
const device = (share, accepts = ({ files }) => files[0].type === 'application/pdf') => { Object.assign(navigator, { share, canShare: accepts }); };
const refuse = (name, message) => Object.assign(new Error(message), { name });
const open = () => renderWithProviders(<PackagingLoads />, { initialEntries: ['/carregamento?lote=b1'] });
beforeEach(() => {
  vi.restoreAllMocks();
  api.lots.mockReset().mockResolvedValue([{ batch_id: 'b1', lot: '90001', pieces: 10, loads: 2, loads_completed: 0, kind: 'normal' }]);
  api.loads.mockReset().mockResolvedValue(detail([load(), load({ load_code: '9000102', packed: 0, ready: 0 })]));
  api.report.mockReset().mockResolvedValue({ status: 'previa' });
  api.complete.mockReset().mockResolvedValue({ status: 'parcial', totals: { loaded: 7 } });
  api.reopen.mockReset().mockResolvedValue({}); api.pdf.mockReset().mockResolvedValue(made('carregamento')); api.download.mockReset(); api.current.mockReset();
  api.packed.mockReset().mockResolvedValue({ lot: '90001' }); api.packedPdf.mockReset().mockResolvedValue(made('embalagem'));
  api.images.mockReset().mockResolvedValue({ pages: 0, images: [] });
  delete navigator.share; delete navigator.canShare; delete navigator.userActivation;
});

describe('Carregamento das cargas embaladas', () => {
  it('conclui em parte só com confirmação e gera o PDF em seguida', async () => {
    const user = userEvent.setup(); open();
    const card = within(await screen.findByRole('article', { name: 'Carga 9000101' }));
    await user.click(card.getByRole('button', { name: 'Concluir carregamento' }));
    const dialog = within(await screen.findByRole('dialog'));
    const confirm = dialog.getByRole('button', { name: 'Concluir e gerar PDF' });
    expect(confirm).toBeDisabled();
    await user.click(dialog.getByRole('checkbox', { name: /Carregar em parte, com 3 peças faltando/ }));
    await user.type(dialog.getByLabelText('Placa'), 'ABC1D23');
    await user.type(dialog.getByLabelText('Peso total (kg)'), '380,5');
    await user.click(confirm);
    await waitFor(() => expect(api.download).toHaveBeenCalledTimes(1));
    expect(api.complete).toHaveBeenCalledExactlyOnceWith({ batchId: 'b1', loadCode: '9000101', payload: expect.objectContaining({ plate: 'ABC1D23', weight_kg: '380.5', allow_partial: true, include_unpacked: false }) });
    expect(api.pdf.mock.calls[0][0]).toMatchObject({ status: 'parcial' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('não repete a conclusão quando só o PDF falha', async () => {
    const user = userEvent.setup(); api.pdf.mockRejectedValue(new Error('sem memória'));
    api.loads.mockResolvedValue(detail([load({ packed: 10, ready: 10 })])); open();
    await user.click(await screen.findByRole('button', { name: 'Concluir carregamento' }));
    await user.click(screen.getByRole('button', { name: 'Concluir e gerar PDF' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.complete).toHaveBeenCalledTimes(1);
  });

  it('mostra a recusa do servidor dentro da confirmação e mantém o que foi digitado', async () => {
    const user = userEvent.setup(); api.complete.mockRejectedValue(new Error('Esta carga foi concluída por outra pessoa.'));
    api.loads.mockResolvedValue(detail([load({ packed: 10, ready: 10 })])); open();
    await user.click(await screen.findByRole('button', { name: 'Concluir carregamento' }));
    await user.type(screen.getByLabelText('Motorista'), 'Motorista Um');
    await user.click(screen.getByRole('button', { name: 'Concluir e gerar PDF' }));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent('concluída por outra pessoa');
    expect(screen.getByLabelText('Motorista')).toHaveValue('Motorista Um');
    expect(api.pdf).not.toHaveBeenCalled();
  });

  it('reimprime a viagem gravada e só reabre com motivo', async () => {
    const user = userEvent.setup();
    api.loads.mockResolvedValue(detail([load({ packed: 10, loaded: 10, ready: 0, trips: [{ id: 's1', trip: 1, status: 'concluido', completed_at: '2026-12-29T18:00:00Z', completed_by: 'Conferente', loaded: 10, missing: 0 }] })])); open();
    expect(await screen.findByText('Carregamento concluído')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Concluir carregamento' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Relatório de carregamento' }));
    expect(api.report).toHaveBeenCalledWith({ batchId: 'b1', loadCode: null, shipmentId: 's1' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reabrir' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Reabrir' }));
    const confirm = screen.getByRole('button', { name: 'Reabrir carregamento' });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText('Motivo'), 'Caminhão trocado');
    await user.click(confirm);
    await waitFor(() => expect(api.reopen).toHaveBeenCalledWith('s1', 'Caminhão trocado'));
  });

  it('quem só consulta vê a carga e a prévia, sem os botões de concluir e reabrir', async () => {
    const user = userEvent.setup(); api.loads.mockResolvedValue(detail([load()], { can_complete: false, can_reopen: false })); open();
    await user.click(await screen.findByRole('button', { name: 'Prévia do carregamento' }));
    expect(api.report).toHaveBeenCalledWith({ batchId: 'b1', loadCode: '9000101', shipmentId: null });
    expect(screen.queryByRole('button', { name: 'Concluir carregamento' })).toBeNull();
  });

  it('tira o relatório do que foi embalado por carga e do lote inteiro, sem mexer no carregamento', async () => {
    const user = userEvent.setup(); open();
    const card = within(await screen.findByRole('article', { name: 'Carga 9000101' }));
    await user.click(card.getByRole('button', { name: 'Relatório de embalagem' }));
    await waitFor(() => expect(api.packedPdf).toHaveBeenCalledTimes(1));
    expect(api.packed).toHaveBeenLastCalledWith({ batchId: 'b1', loadCode: '9000101', wholeLot: false });
    const whole = screen.getByRole('button', { name: 'Relatório de embalagem do lote' });
    await waitFor(() => expect(whole).toBeEnabled());
    await user.click(whole);
    await waitFor(() => expect(api.packedPdf).toHaveBeenCalledTimes(2));
    expect(api.packed).toHaveBeenLastCalledWith({ batchId: 'b1', loadCode: null, wholeLot: true });
    expect(within(screen.getByRole('article', { name: 'Carga 9000102' })).getByRole('button', { name: 'Relatório de embalagem' })).toBeDisabled();
    expect(api.complete).not.toHaveBeenCalled(); expect(api.pdf).not.toHaveBeenCalled();
  });

  it('continua disponível depois que a carga saiu e para quem só consulta', async () => {
    const user = userEvent.setup();
    api.loads.mockResolvedValue(detail([load({ packed: 10, loaded: 10, ready: 0, trips: [{ id: 's1', trip: 1, status: 'concluido', loaded: 10, missing: 0 }] })], { can_complete: false, can_reopen: false })); open();
    await user.click(await screen.findByRole('button', { name: 'Relatório de embalagem' }));
    await waitFor(() => expect(api.packedPdf).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Relatório de embalagem do lote' })).toBeNull();
  });

  it('compartilha embalagem e carregamento direto no aplicativo, sem baixar', async () => {
    const user = userEvent.setup(), share = vi.fn().mockResolvedValue(undefined);
    api.loads.mockResolvedValue(detail([load({ loaded: 4, ready: 3, trips: [{ id: 's1', trip: 1, status: 'concluido', loaded: 4, missing: 6 }] }), load({ load_code: '9000102' })])); open(); device(share);
    const card = within(await screen.findByRole('article', { name: 'Carga 9000101' }));
    await user.click(card.getByRole('button', { name: 'Compartilhar relatório de embalagem' }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0][0]).toMatchObject({ title: 'Título embalagem', files: [expect.objectContaining({ name: 'embalagem.pdf', type: 'application/pdf' })] });
    await waitFor(() => expect(card.getByRole('button', { name: 'Compartilhar relatório de carregamento' })).toBeEnabled());
    await user.click(card.getByRole('button', { name: 'Compartilhar relatório de carregamento' }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
    expect(api.report).toHaveBeenCalledWith({ batchId: 'b1', loadCode: null, shipmentId: 's1' });
    await user.click(screen.getByRole('button', { name: 'Compartilhar relatório de embalagem do lote' }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(3));
    expect(api.packed).toHaveBeenLastCalledWith({ batchId: 'b1', loadCode: null, wholeLot: true });
    expect(api.download).not.toHaveBeenCalled(); expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('pede um novo toque se o PDF demorou e não insiste se a pessoa desistir', async () => {
    const user = userEvent.setup(), share = vi.fn().mockRejectedValueOnce(refuse('AbortError', 'Share canceled')); open(); device(share);
    navigator.userActivation = { isActive: false };
    await user.click(within(await screen.findByRole('article', { name: 'Carga 9000101' })).getByRole('button', { name: 'Compartilhar relatório de embalagem' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Relatório pronto para enviar' }));
    expect(dialog.getByText('embalagem.pdf')).toBeVisible(); expect(share).not.toHaveBeenCalled(); expect(api.images).not.toHaveBeenCalled();
    navigator.userActivation = { isActive: true };
    await user.click(dialog.getByRole('button', { name: 'Compartilhar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(share).toHaveBeenCalledTimes(1); expect(api.packedPdf).toHaveBeenCalledTimes(1); expect(api.download).not.toHaveBeenCalled();
  });

  it('quando o Samsung Internet recusa o PDF, envia em imagens ou abre no Chrome', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 10; K) SamsungBrowser/31.0 Chrome/146.0.0.0 Mobile Safari/537.36');
    const user = userEvent.setup(), images = [1, 2].map(page => new File(['x'], `embalagem-pagina-${page}.jpg`, { type: 'image/jpeg' }));
    const share = vi.fn().mockRejectedValueOnce(refuse('NotAllowedError', 'Permission denied')).mockResolvedValueOnce(undefined); open(); device(share, () => true);
    api.images.mockResolvedValue({ pages: 2, images });
    await user.click(within(await screen.findByRole('article', { name: 'Carga 9000101' })).getByRole('button', { name: 'Compartilhar relatório de embalagem' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'O Samsung Internet não envia PDF' }));
    expect(dialog.getByRole('alert')).toHaveTextContent('NotAllowedError: Permission denied · Samsung Internet 31');
    expect(dialog.getByRole('link', { name: 'Abrir no Chrome' })).toHaveAttribute('href', expect.stringMatching(/^intent:.*package=com\.android\.chrome;end$/));
    await user.click(await dialog.findByRole('button', { name: 'Enviar em 2 imagens' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(share).toHaveBeenLastCalledWith({ files: images, title: 'Título embalagem' }); expect(api.download).not.toHaveBeenCalled();
  });

  it('não envia relatório pela metade nem insiste nas imagens que o aparelho recusou', async () => {
    const user = userEvent.setup(), share = vi.fn().mockRejectedValue(refuse('NotAllowedError', 'Permission denied')); open(); device(share, () => true);
    api.images.mockResolvedValueOnce({ pages: 24, images: [] });
    const button = within(await screen.findByRole('article', { name: 'Carga 9000101' })).getByRole('button', { name: 'Compartilhar relatório de embalagem' });
    await user.click(button);
    let dialog = within(await screen.findByRole('dialog', { name: 'O aparelho recusou o PDF' }));
    expect(await dialog.findByText(/São 24 páginas, e o celular envia até 10 imagens/)).toBeVisible();
    expect(dialog.queryByRole('button', { name: /Enviar em/ })).toBeNull(); expect(dialog.queryByRole('link')).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Close' }));
    api.images.mockResolvedValueOnce({ pages: 1, images: [new File(['x'], 'embalagem.jpg', { type: 'image/jpeg' })] });
    await user.click(button);
    dialog = within(await screen.findByRole('dialog', { name: 'O aparelho recusou o PDF' }));
    await user.click(await dialog.findByRole('button', { name: 'Enviar em imagem' }));
    expect(await dialog.findByText(/envio em imagens também não está disponível/)).toBeVisible();
    expect(dialog.queryByRole('button', { name: /Enviar em/ })).toBeNull(); expect(dialog.getByRole('button', { name: 'Baixar PDF' })).toBeVisible();
  });

  it('explica e só baixa se a pessoa quiser quando o navegador não envia arquivos', async () => {
    const user = userEvent.setup(); open();
    await user.click(within(await screen.findByRole('article', { name: 'Carga 9000101' })).getByRole('button', { name: 'Compartilhar relatório de embalagem' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Este navegador não envia arquivos' }));
    expect(api.download).not.toHaveBeenCalled(); expect(dialog.queryByRole('button', { name: 'Compartilhar' })).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Baixar PDF' }));
    expect(api.download).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('libera os botões mesmo que o aparelho nunca responda e recusa o arquivo se o setor mudou', async () => {
    const user = userEvent.setup(), share = vi.fn(() => new Promise(() => {})); open(); device(share);
    const button = within(await screen.findByRole('article', { name: 'Carga 9000101' })).getByRole('button', { name: 'Compartilhar relatório de embalagem' });
    await user.click(button);
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(button).toBeEnabled());
    api.current.mockImplementation(() => { throw new Error('O setor mudou.'); });
    await user.click(button);
    await waitFor(() => expect(api.current).toHaveBeenCalledTimes(2));
    expect(share).toHaveBeenCalledTimes(1);
  });
});
