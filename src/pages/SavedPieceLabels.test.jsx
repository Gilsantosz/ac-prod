import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
const mocks = vi.hoisted(() => ({ list: vi.fn(), remove: vi.fn(), prepare: vi.fn(), print: vi.fn(), sector: { id: '00000000-0000-4000-8000-000000000900', generation: 1, name: 'LSM' } }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: mocks.sector, switching: false }) }));
vi.mock('@/lib/savedPieceLabelsService', () => ({ listSavedPieceLabels: mocks.list, removeSavedPieceLabel: mocks.remove }));
vi.mock('@/lib/orderConsultationService', () => ({ loadOrderConsultationSelection: vi.fn() }));
vi.mock('@/lib/savedPieceLabelSelection', async importOriginal => ({ ...(await importOriginal()), loadSavedPieceLabelSelection: mocks.prepare }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: mocks.print }));
import SavedPieceLabels from './SavedPieceLabels';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rows = [1, 2].map(n => ({ id: id(n + 100), piece_id: id(n), saved_at: '2026-10-23T12:00:00Z', piece_name: `LATERAL ${n}`, traceability_code: `00100${n}`, order_number: `14336${n}`, general_lot_code: '15783', customer_name: 'CLIENTE TESTE' }));
const answer = (visible = rows) => ({ rows: visible, has_more: false, sector_id: mocks.sector.id, sector_generation: mocks.sector.generation });
const mount = () => render(<MemoryRouter><SavedPieceLabels /></MemoryRouter>);
beforeEach(() => {
  mocks.sector = { id: id(900), generation: 1, name: 'LSM' };
  mocks.list.mockReset().mockImplementation(async () => answer()); mocks.remove.mockReset().mockResolvedValue({ removed_count: 1 });
  mocks.prepare.mockReset().mockImplementation(async ids => ({ found: true, sector_id: mocks.sector.id, rows: ids.map(pieceId => ({ id: pieceId, piece_name: `DADOS ATUAIS ${pieceId.slice(-1)}`, traceability_code: '0010000', order_number: 'PEDIDO ATUAL', customer_name: 'CLIENTE ATUAL', length: 700, width: 590, thickness: 15, material: 'MDF', color: 'CINZA', is_replacement: false })) }));
  mocks.print.mockReset().mockResolvedValue({ warnings: [] });
});
describe('fila pessoal de etiquetas salvas', () => {
  it('reads one bounded personal sector page on entry and never generates or removes anything automatically', async () => {
    mount(); expect(await screen.findByText('LATERAL 1')).toBeVisible();
    expect(mocks.list).toHaveBeenCalledWith({ sectorId: id(900), offset: 0, limit: 20 }, expect.any(AbortSignal));
    expect(mocks.prepare).not.toHaveBeenCalled(); expect(mocks.print).not.toHaveBeenCalled(); expect(mocks.remove).not.toHaveBeenCalled();
    expect(screen.getByText(/mesma conta e no mesmo setor/)).toBeVisible();
  });
  it('reloads all selected IDs, shows current data and requires confirmation before shared sequential PDF generation', async () => {
    mount(); await screen.findByText('LATERAL 1');
    for (const checkbox of screen.getAllByRole('checkbox')) await userEvent.click(checkbox);
    await userEvent.click(screen.getByRole('button', { name: 'Conferir seleção para gerar PDF' }));
    expect(await screen.findByText('DADOS ATUAIS 1')).toBeVisible(); expect(screen.getAllByText(/CLIENTE ATUAL/)).toHaveLength(2);
    expect(mocks.prepare).toHaveBeenCalledWith([id(1), id(2)], mocks.sector, expect.any(AbortSignal));
    const download = screen.getByRole('button', { name: 'Baixar PDF sequencial' }); expect(download).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: /Conferi as peças/ })); await userEvent.click(download);
    expect(mocks.print).toHaveBeenCalledWith(expect.objectContaining({ snapshot: expect.objectContaining({ rows: expect.arrayContaining([expect.objectContaining({ piece_name: 'DADOS ATUAIS 1' })]) }), sector: mocks.sector }), { start: 1, end: 2, print: false });
    expect(await screen.findByText(/2 etiqueta\(s\) em PDF gerado para baixar/)).toBeVisible();
    expect(mocks.remove).not.toHaveBeenCalled(); expect(screen.getByText('LATERAL 1')).toBeVisible();
  });
  it('opens the existing print flow only on an explicit click and never claims physical printing', async () => {
    mount(); await screen.findByText('LATERAL 1'); await userEvent.click(screen.getAllByRole('checkbox')[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Conferir seleção para gerar PDF' }));
    await userEvent.click(await screen.findByRole('checkbox', { name: /Conferi as peças/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiquetas', exact: true }));
    expect(mocks.print.mock.calls[0][1]).toEqual({ start: 1, end: 1, print: true });
    expect(await screen.findByText(/A lista foi mantida; a impressão física não foi confirmada/)).toBeVisible();
    expect(mocks.remove).not.toHaveBeenCalled();
  });
  it('blocks all PDF actions when one saved piece fails fresh authorization', async () => {
    mocks.prepare.mockRejectedValue(new Error('Acesso revogado para uma das peças.'));
    mount(); await screen.findByText('LATERAL 1'); await userEvent.click(screen.getAllByRole('checkbox')[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Conferir seleção para gerar PDF' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Acesso revogado'); expect(screen.queryByRole('button', { name: 'Imprimir etiquetas', exact: true })).not.toBeInTheDocument(); expect(mocks.print).not.toHaveBeenCalled();
  });
  it('removes only the explicit piece reference from this account/sector and reloads the list', async () => {
    mocks.list.mockResolvedValueOnce(answer()).mockResolvedValueOnce(answer([rows[1]]));
    mount(); await screen.findByText('LATERAL 1'); await userEvent.click(screen.getByRole('button', { name: 'Remover etiqueta 001001 da minha lista' }));
    expect(mocks.remove).toHaveBeenCalledWith({ pieceId: id(1), sectorId: id(900) }, expect.any(AbortSignal));
    await waitFor(() => expect(screen.queryByText('LATERAL 1')).not.toBeInTheDocument()); expect(screen.getByText('LATERAL 2')).toBeVisible();
    expect(mocks.print).not.toHaveBeenCalled();
  });
  it('identifies a shared label and removes only this recipient reference without an owner or another account argument', async () => {
    const shared = { ...rows[0], is_owner: false, is_shared: true, shared_by: { id: id(77), name: 'Responsável da marcenaria' }, shared_by_name: 'Responsável da marcenaria' };
    mocks.list.mockResolvedValueOnce(answer([shared])).mockResolvedValueOnce(answer([]));
    mount(); expect(await screen.findByText('Responsável da marcenaria')).toBeVisible();
    expect(screen.getByText(/Compartilhar não concede permissões adicionais/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Remover etiqueta 001001 da minha lista' }));
    expect(mocks.remove).toHaveBeenCalledWith({ pieceId: id(1), sectorId: id(900) }, expect.any(AbortSignal));
    expect(await screen.findByText(/As listas das outras pessoas/)).toBeVisible(); expect(mocks.print).not.toHaveBeenCalled();
  });
  it('rejects stale responses and aborts active list loading when the sector generation changes', async () => {
    let resolve; mocks.list.mockImplementationOnce(() => new Promise(done => { resolve = done; })).mockImplementation(async () => answer([]));
    const page = mount(); await waitFor(() => expect(mocks.list).toHaveBeenCalledOnce()); const signal = mocks.list.mock.calls[0][1];
    mocks.sector = { ...mocks.sector, generation: 2 }; page.rerender(<MemoryRouter><SavedPieceLabels /></MemoryRouter>);
    expect(signal.aborted).toBe(true); await act(async () => resolve({ ...answer(), sector_generation: 1 }));
    expect(await screen.findByText(/Nenhuma etiqueta salva nesta página/)).toBeVisible(); expect(screen.queryByText('LATERAL 1')).not.toBeInTheDocument();
  });
  it('clears prepared data when selection changes so another piece cannot reuse the prior confirmation', async () => {
    mount(); await screen.findByText('LATERAL 1'); await userEvent.click(screen.getAllByRole('checkbox')[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Conferir seleção para gerar PDF' })); await screen.findByText('DADOS ATUAIS 1');
    await userEvent.click(screen.getAllByRole('checkbox')[1]); expect(screen.queryByRole('region', { name: 'Conferência dos dados atuais' })).not.toBeInTheDocument();
    expect(mocks.print).not.toHaveBeenCalled();
  });
  it('expires prepared data instead of printing an old confirmed snapshot', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      mount(); await screen.findByText('LATERAL 1'); await userEvent.click(screen.getAllByRole('checkbox')[0]);
      await userEvent.click(screen.getByRole('button', { name: 'Conferir seleção para gerar PDF' })); await userEvent.click(await screen.findByRole('checkbox', { name: /Conferi as peças/ }));
      clock.mockReturnValue(62000); await userEvent.click(screen.getByRole('button', { name: 'Imprimir etiquetas', exact: true }));
      expect(await screen.findByRole('alert')).toHaveTextContent('conferência expirou'); expect(mocks.print).not.toHaveBeenCalled();
    } finally { clock.mockRestore(); }
  });
  it('settles an unavailable list after five seconds without looping or retrying the request', async () => {
    mocks.list.mockImplementation(() => new Promise(() => {})); vi.useFakeTimers();
    try {
      mount(); await act(async () => {}); const signal = mocks.list.mock.calls[0][1];
      await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(screen.getByRole('alert')).toHaveTextContent('mais de 5 segundos'); expect(signal.aborted).toBe(true); expect(mocks.list).toHaveBeenCalledOnce();
      expect(screen.getByRole('button', { name: 'Atualizar lista' })).toBeEnabled();
    } finally { vi.useRealTimers(); }
  });
  it('does not claim or repeat a removal whose server result is uncertain after ten seconds', async () => {
    mocks.remove.mockImplementation(() => new Promise(() => {})); mount(); await screen.findByText('LATERAL 1'); vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Remover etiqueta 001001 da minha lista' })); await act(async () => {});
      const signal = mocks.remove.mock.calls[0][1]; await act(async () => vi.advanceTimersByTimeAsync(10000));
      expect(screen.getByRole('alert')).toHaveTextContent('Atualize a lista antes de tentar novamente'); expect(signal.aborted).toBe(true);
      expect(mocks.remove).toHaveBeenCalledOnce(); expect(mocks.list).toHaveBeenCalledOnce(); expect(screen.getByText('LATERAL 1')).toBeVisible();
    } finally { vi.useRealTimers(); }
  });
  it('cancels a pending preparation and never accepts its late result as permission to generate', async () => {
    let resolve; mocks.prepare.mockImplementation(() => new Promise(done => { resolve = done; }));
    mount(); await screen.findByText('LATERAL 1'); await userEvent.click(screen.getAllByRole('checkbox')[0]); await userEvent.click(screen.getByRole('button', { name: 'Conferir seleção para gerar PDF' }));
    const signal = mocks.prepare.mock.calls[0][2]; await userEvent.click(screen.getByRole('button', { name: 'Cancelar operação' }));
    expect(signal.aborted).toBe(true); expect(await screen.findByText(/Operação interrompida/)).toBeVisible();
    await act(async () => resolve({ found: true, sector_id: mocks.sector.id, rows: [{ id: id(1), piece_name: 'LATE PIECE' }] }));
    expect(screen.queryByText('LATE PIECE')).not.toBeInTheDocument(); expect(mocks.print).not.toHaveBeenCalled();
  });
});
