import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import OrderConsultation from './OrderConsultation';

const mocks = vi.hoisted(() => ({ workspace: { context: null }, search: vi.fn(), load: vi.fn() }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => mocks.workspace }));
vi.mock('@/lib/orderConsultationService', () => ({ searchOrderConsultation: mocks.search, loadOrderConsultation: mocks.load }));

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
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><OrderConsultation /></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => {
  mocks.workspace.context = { id: sectorId, generation: 1, name: 'LSM' };
  mocks.search.mockResolvedValue({ sector_id: sectorId, has_more: false, options: [
    { kind: 'order', id: orderId, code: '001234', label: 'Pedido', context: 'Pedido de teste' },
  ] });
  mocks.load.mockResolvedValue(snapshot());
});

describe('Consulta de Lotes e Pedidos', () => {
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
    expect(screen.getByRole('button', { name: /Peças do pedido \/ lote/ })).toHaveTextContent('3');
    await user.selectOptions(screen.getByLabelText('Composição'), 'replacement');
    expect(screen.getByText('00000004')).toBeInTheDocument();
    expect(screen.queryByText('00000002')).not.toBeInTheDocument();
  });

  it('opens piece details and keeps leading zeroes in the traceability link', async () => {
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    await user.click(await screen.findByRole('button', { name: 'Ver detalhes da peça 00000001' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Painel Tamburato')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Abrir na Rastreabilidade' })).toHaveAttribute('href', '/rastreabilidade?tab=search&q=00000001');
  });

  it('shows the read failure without displaying composition totals', async () => {
    mocks.load.mockRejectedValue(new Error('Não foi possível atualizar a consulta.'));
    renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível atualizar a consulta.');
    expect(screen.queryByRole('button', { name: /Peças do pedido \/ lote/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tentar novamente' })).toBeEnabled();
  });

  it('shows manual Gallardo pieces and filters panels with only one oversize side', async () => {
    mocks.load.mockResolvedValue({ ...snapshot(), rows: decorateConsultationPieces([
      piece(1, { piece_name: 'PAINEL GALLARDO ZERO 6MM', length: 576, width: 706, manual_joinery: true, manual_joinery_reason: 'Baixa manual na Marcenaria' }),
      piece(2, { piece_name: 'PAINEL GALLARDO ZERO 15MM', length: 576, width: 706, requires_joinery: true }),
      piece(3, { piece_name: 'Painel comprido', length: 2400, width: 800 }),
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
    expect(screen.getByText('00000003')).toBeInTheDocument();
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

  it('filters each new product card and preserves the joinery exceptions and shared visual icons', async () => {
    const names = ['PAINEL GALLARDO', 'PORTA MARANELLO', 'RÉGUA BATENTE', 'PAILEO', 'PAINEL EDI', 'Mão amiga', 'Painel grande'];
    mocks.load.mockResolvedValue({ ...snapshot(), rows: decorateConsultationPieces(names.map((piece_name, i) => piece(i + 1, { piece_name, length: i === 6 ? 2400 : 500 }))) });
    const user = userEvent.setup(); renderPage(`/consulta-pedidos?kind=order&id=${orderId}`);
    await screen.findByRole('button', { name: 'Gallardo 1' });
    for (const [index, label] of ['Gallardo', 'Maranelo', 'Réguas', 'Paileo', 'Painel Edi'].entries()) {
      const card = screen.getByRole('button', { name: `${label} 1` });
      expect(card.querySelector('svg')).toBeInTheDocument();
      await user.click(card);
      expect(card).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText(String(index + 1).padStart(8, '0'))).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /Peças do pedido \/ lote/ })).toHaveTextContent('7');
      expect(screen.getByText('1 peças · 1 registros no filtro')).toBeInTheDocument();
    }
    await user.click(screen.getByRole('button', { name: 'Marcenaria especial 5' }));
    expect(screen.getByText('00000001')).toBeInTheDocument();
    expect(screen.queryByText('00000006')).not.toBeInTheDocument();
    expect(screen.queryByText('00000007')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Mão amiga 1' }));
    expect(screen.getByText('00000006')).toBeInTheDocument();
    expect(screen.queryByText('00000001')).not.toBeInTheDocument();
  });
});
