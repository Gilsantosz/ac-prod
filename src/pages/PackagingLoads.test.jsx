import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/utils/renderWithProviders';
import PackagingLoads from './PackagingLoads';

const api = vi.hoisted(() => ({ lots: vi.fn(), loads: vi.fn(), report: vi.fn(), complete: vi.fn(), reopen: vi.fn(), pdf: vi.fn(), packed: vi.fn(), packedPdf: vi.fn() }));
vi.mock('@/lib/packagingLoadService', async importOriginal => ({ ...await importOriginal(), listLoadLots: api.lots, getBatchLoads: api.loads, getLoadReport: api.report, getPackedReport: api.packed, completeLoad: api.complete, reopenLoad: api.reopen }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/exportPackagingLoad', () => ({ exportPackagingLoadPdf: api.pdf }));
vi.mock('@/lib/exportPackagingPacked', () => ({ exportPackagingPackedPdf: api.packedPdf }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'lsm', name: 'LSM' } }) }));

const load = extra => ({ load_code: '9000101', orders: 2, customers: 2, pieces: 10, packed: 7, produced: 0, loaded: 0, ready: 7, area_m2: 4.2, trips: [], ...extra });
const detail = (loads, extra = {}) => ({ batch_id: 'b1', lot: '90001', can_complete: true, can_reopen: true, loads, ...extra });
const open = () => renderWithProviders(<PackagingLoads />, { initialEntries: ['/carregamento?lote=b1'] });
beforeEach(() => {
  api.lots.mockReset().mockResolvedValue([{ batch_id: 'b1', lot: '90001', pieces: 10, loads: 2, loads_completed: 0, kind: 'normal' }]);
  api.loads.mockReset().mockResolvedValue(detail([load(), load({ load_code: '9000102', packed: 0, ready: 0 })]));
  api.report.mockReset().mockResolvedValue({ status: 'previa' });
  api.complete.mockReset().mockResolvedValue({ status: 'parcial', totals: { loaded: 7 } });
  api.reopen.mockReset().mockResolvedValue({}); api.pdf.mockReset().mockResolvedValue({});
  api.packed.mockReset().mockResolvedValue({ lot: '90001' }); api.packedPdf.mockReset().mockResolvedValue({ pieces: 7 });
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
    await waitFor(() => expect(api.pdf).toHaveBeenCalledTimes(1));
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
});
