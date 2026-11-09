import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import SeparationForecastDialog from '../SeparationForecastDialog';
import LotSpecialPiecesCard from '../LotSpecialPiecesCard';

const stage = (code, label, order, remaining, minutes) => ({ stage_code: code, stage_label: label, stage_order: order, remaining_pieces: remaining, estimated_remaining_minutes: minutes });
const clientLots = [
  { lot_id: 'l1', lot_code: '147124', customer_name: 'CLIENTE A', total_pieces: 80, progress_percent: 90, stages: [stage('cut', 'Corte', 1, 6, 30)] },
  { lot_id: 'l2', lot_code: '147125', customer_name: 'CLIENTE B', total_pieces: 79, progress_percent: 100, ready_for_separation: true, stages: [stage('cut', 'Corte', 1, 0, 0)] },
  { lot_id: 'l3', lot_code: '147126', customer_name: 'CLIENTE A', total_pieces: 50, progress_percent: 96, stages: [stage('cut', 'Corte', 1, 0, 0)] },
];
const specials = { version: 1, lots: {
  l1: { special_quantity: 3, special_pending_quantity: 1, replacement_special_pending_quantity: 0, normal_pending_quantity: 5, categories: { joinery: { quantity: 3, pending: 1 }, regua: { quantity: 3, pending: 1 } } },
  l2: { special_quantity: 0, special_pending_quantity: 0, replacement_special_pending_quantity: 0, normal_pending_quantity: 0, categories: {} },
  l3: { special_quantity: 4, special_pending_quantity: 4, replacement_special_pending_quantity: 0, normal_pending_quantity: 0, categories: { joinery: { quantity: 4, pending: 4 }, sorrento: { quantity: 4, pending: 4 } } },
} };

describe('SeparationForecastDialog', () => {
  it('mostra o próximo pedido a separar, as especiais e a visão por capa', async () => {
    const user = userEvent.setup();
    const onOpenLot = vi.fn();
    render(<SeparationForecastDialog clientLots={clientLots} specials={specials} generalLotCode="16002" onOpenLot={onOpenLot} />);
    await user.click(screen.getByRole('button', { name: /qual pedido sai primeiro/i }));
    expect(screen.getByText(/Próximo a separar: pedido 147125/)).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Pedidos na ordem prevista' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map(row => row.textContent.match(/Pedido (\d+)/)[1])).toEqual(['147125', '147126', '147124']);
    expect(rows[1].textContent).toContain('4 especiais · 4 pendentes');
    expect(rows[1].textContent).toContain('Sorrento 4');
    expect(rows[1].textContent).toContain('Peças normais prontas');

    await user.click(screen.getByRole('button', { name: 'Só peças normais' }));
    expect(within(screen.getByRole('list', { name: 'Pedidos na ordem prevista' })).getAllByRole('listitem')[1].textContent).toContain('Pronto para separar');

    await user.click(screen.getByRole('button', { name: 'Por capa (cliente)' }));
    const covers = within(screen.getByRole('list', { name: 'Capas na ordem prevista' })).getAllByRole('listitem');
    expect(covers[0].textContent).toContain('CLIENTE B');
    expect(covers[1].textContent).toContain('147126, 147124');

    await user.click(screen.getByRole('button', { name: 'Por pedido' }));
    await user.click(within(screen.getByRole('list', { name: 'Pedidos na ordem prevista' })).getAllByRole('button', { name: /abrir integridade/i })[0]);
    expect(onOpenLot).toHaveBeenCalledWith('l2');
  });
});

describe('LotSpecialPiecesCard', () => {
  it('descreve quantidades por tipo e pendências', () => {
    render(<LotSpecialPiecesCard special={specials.lots.l3} />);
    expect(screen.getByLabelText('Peças especiais do pedido').textContent).toContain('4 no pedido');
    expect(screen.getByText('Sorrento')).toBeInTheDocument();
    expect(screen.getByText(/podem ser separado|pode ser separado/)).toBeInTheDocument();
  });
  it('pedido sem especiais', () => {
    render(<LotSpecialPiecesCard special={{ special_quantity: 0 }} />);
    expect(screen.getByText(/não tem peças especiais/)).toBeInTheDocument();
  });
});
