import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import OrderConsultation from './OrderConsultation';
const mocks = vi.hoisted(() => ({ workspace: { context: null }, load: vi.fn(), request: vi.fn(), capability: vi.fn() }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => mocks.workspace }));
vi.mock('@/lib/orderConsultationService', () => ({ searchOrderConsultation: vi.fn(), loadOrderConsultation: mocks.load, listOngoingConsultationLots: async () => ({ options: [], has_more: false }) }));
vi.mock('@/lib/exportOrderConsultation', () => ({ exportOrderConsultationPdf: vi.fn() }));
vi.mock('@/lib/exportPieceLabels', () => ({ exportPieceLabels: vi.fn() }));
vi.mock('@/lib/consultationReplacementService', () => ({ canRequestConsultationReplacements: mocks.capability, requestConsultationReplacements: mocks.request, MAX_CONSULTATION_REPLACEMENTS: 200 }));
vi.mock('@/components/consultation/ExternalPackagingPanel', () => ({ default: () => null }));
vi.mock('@/components/consultation/PieceDrawingPreview', () => ({ default: () => <div>Desenho da peça</div> }));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sector = { id: id(900), generation: 1, name: 'LSM' };
const piece = n => ({ id: id(n), traceability_code: String(n).padStart(8, '0'), piece_name: 'Lateral', length: 500, width: 300, thickness: 18, quantity: 1, is_active: true, route_steps: ['cut', 'edge', 'packaging'], completed_steps: [], status: 'planned', order_number: '001234' });
const snapshot = () => ({ found: true, sector_id: sector.id, as_of: '2026-10-20T00:00:00Z', target: { kind: 'order', id: id(100), code: '001234' }, rows: decorateConsultationPieces(Array.from({ length: 61 }, (_, i) => piece(i + 1))) });
function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/consulta-pedidos?kind=order&id=${id(100)}`]}><OrderConsultation /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  mocks.workspace.context = sector;
  mocks.load.mockReset().mockResolvedValue(snapshot());
  mocks.capability.mockReset().mockResolvedValue(true);
  mocks.request.mockReset().mockResolvedValue({ success: true, requested_count: 2, existing_count: 0 });
});
describe('reposição na Consulta de Lotes e Pedidos', () => {
  it('sends selected physical pieces across pages in a single request and refreshes the saved state', async () => {
    const user = userEvent.setup(); renderPage();
    await screen.findByRole('button', { name: 'Enviar seleção para reposição' });
    await user.click(screen.getByLabelText('Selecionar peça 00000001'));
    await user.click(screen.getByRole('button', { name: 'Próxima' }));
    await user.click(screen.getByLabelText('Selecionar peça 00000051'));
    await user.click(screen.getByRole('button', { name: 'Enviar seleção para reposição' }));
    const modal = within(screen.getByRole('dialog'));
    expect(modal.getByText(/2 peça\(s\) selecionada/)).toBeInTheDocument();
    await user.click(modal.getByRole('button', { name: 'Confirmar envio para reposição' }));
    expect(mocks.request).toHaveBeenCalledWith({ sector, kind: 'order', targetId: id(100), pieceIds: [id(1), id(51)], reason: 'Peça faltante identificada na consulta' });
    expect(await screen.findByText(/2 reposição\(ões\) solicitada/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar seleção para reposição' })).toBeDisabled();
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2));
  });
  it('offers an individual request directly in piece details', async () => {
    const user = userEvent.setup(); renderPage();
    await user.click(await screen.findByRole('button', { name: 'Ver detalhes da peça 00000003' }));
    await user.click(await screen.findByRole('button', { name: 'Enviar peça para reposição' }));
    const modal = within(screen.getByRole('dialog'));
    await user.clear(modal.getByLabelText('Motivo da reposição')); await user.type(modal.getByLabelText('Motivo da reposição'), 'Peça danificada');
    await user.click(modal.getByRole('button', { name: 'Confirmar envio para reposição' }));
    expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({ pieceIds: [id(3)], reason: 'Peça danificada' }));
  });
  it('keeps an unsuccessful selection and reason available for correction', async () => {
    mocks.request.mockRejectedValue(new Error('Há uma conciliação em processamento.'));
    const user = userEvent.setup(); renderPage();
    await screen.findByRole('button', { name: 'Enviar seleção para reposição' });
    await user.click(screen.getByLabelText('Selecionar peça 00000002'));
    await user.click(screen.getByRole('button', { name: 'Enviar seleção para reposição' }));
    await user.click(screen.getByRole('button', { name: 'Confirmar envio para reposição' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('conciliação em processamento');
    expect(screen.getByRole('button', { name: 'Confirmar envio para reposição' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Voltar', exact: true }));
    expect(screen.getByLabelText('Selecionar peça 00000002')).toBeChecked();
  });
  it('prevents repeated sends while the transaction is pending', async () => {
    let settle; mocks.request.mockImplementation(() => new Promise(resolve => { settle = resolve; }));
    const user = userEvent.setup(); renderPage();
    await screen.findByRole('button', { name: 'Enviar seleção para reposição' });
    await user.click(screen.getByLabelText('Selecionar peça 00000001'));
    await user.click(screen.getByRole('button', { name: 'Enviar seleção para reposição' }));
    const button = screen.getByRole('button', { name: 'Confirmar envio para reposição' });
    await user.dblClick(button); expect(button).toBeDisabled(); expect(mocks.request).toHaveBeenCalledOnce();
    settle({ requested_count: 0, existing_count: 1 });
    expect(await screen.findByText(/1 já estava/)).toBeInTheDocument();
  });
  it('preserves consultation and printing for profiles without request permission', async () => {
    mocks.capability.mockResolvedValue(false); renderPage();
    expect(await screen.findByRole('heading', { name: 'Pedido 001234' })).toBeInTheDocument();
    await waitFor(() => expect(mocks.capability).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Enviar seleção para reposição' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Baixar PDF', exact: true })).toBeEnabled();
  });
  it('also accepts a selected replacement piece while retaining audited replacement labels', async () => {
    const data = snapshot(); data.rows.push(...decorateConsultationPieces([{ ...piece(62), is_replacement: true }]));
    mocks.load.mockResolvedValue(data);
    const user = userEvent.setup(); renderPage();
    await screen.findByRole('button', { name: 'Enviar seleção para reposição' });
    await user.selectOptions(screen.getByLabelText('Composição'), 'replacement');
    await user.click(screen.getByLabelText('Selecionar peça 00000062'));
    await user.click(screen.getByRole('button', { name: 'Enviar seleção para reposição' }));
    await user.click(screen.getByRole('button', { name: 'Confirmar envio para reposição' }));
    expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({ pieceIds: [id(62)] }));
  });
});
