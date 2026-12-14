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

const EMOJI = /\p{Extended_Pictographic}/u;

describe('SeparationForecastDialog', () => {
  it('mostra o próximo pedido a separar, as especiais e a visão por capa, sem emojis', async () => {
    const user = userEvent.setup();
    const onOpenLot = vi.fn();
    render(<SeparationForecastDialog clientLots={clientLots} specials={specials} generalLotCode="16002" onOpenLot={onOpenLot} />);
    await user.click(screen.getByRole('button', { name: /qual pedido sai primeiro/i }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Ordem prevista para a separação do lote 16002');
    expect(screen.getByText('Próximo a separar').closest('p').textContent).toContain('Pedido 147125');
    expect(dialog.textContent).not.toMatch(EMOJI);
    const list = screen.getByRole('list', { name: 'Pedidos na ordem prevista' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map(row => row.textContent.match(/Pedido (\d+)/)[1])).toEqual(['147125', '147126', '147124']);
    expect(within(rows[0]).getByLabelText('1º')).toBeInTheDocument();
    expect(rows[1].textContent).toContain('4 especiais · 4 pendentes');
    expect(rows[1].textContent).toContain('Sorrento 4');
    expect(rows[1].textContent).toContain('Peças normais prontas');

    await user.click(screen.getByRole('button', { name: 'Só peças normais' }));
    expect(screen.getByRole('button', { name: 'Só peças normais' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(screen.getByRole('list', { name: 'Pedidos na ordem prevista' })).getAllByRole('listitem')[1].textContent).toContain('Pronto para separar');

    await user.click(screen.getByRole('button', { name: 'Por capa (cliente)' }));
    const covers = within(screen.getByRole('list', { name: 'Capas na ordem prevista' })).getAllByRole('listitem');
    expect(covers[0].textContent).toContain('CLIENTE B');
    expect(covers[1].textContent).toContain('147126, 147124');

    await user.click(screen.getByRole('button', { name: 'Por pedido' }));
    await user.click(within(screen.getByRole('list', { name: 'Pedidos na ordem prevista' })).getAllByRole('button', { name: /abrir integridade/i })[0]);
    expect(onOpenLot).toHaveBeenCalledWith('l2');
  });

  it('por carga: pede as cargas e mostra primeiro a carga que fica completa antes', async () => {
    const user = userEvent.setup();
    const onRequestLoads = vi.fn();
    const { rerender } = render(<SeparationForecastDialog clientLots={clientLots} specials={specials} generalLotCode="16002"
      onRequestLoads={onRequestLoads} loadsByLot={null} loadsLoading />);
    await user.click(screen.getByRole('button', { name: /qual pedido sai primeiro/i }));
    await user.click(screen.getByRole('button', { name: 'Por carga' }));
    expect(onRequestLoads).toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toContain('Carregando as cargas');

    rerender(<SeparationForecastDialog clientLots={clientLots} specials={specials} generalLotCode="16002"
      onRequestLoads={onRequestLoads} loadsByLot={{ l1: '148320', l2: '148319', l3: '148320' }} />);
    const loads = within(screen.getByRole('list', { name: 'Cargas na ordem prevista' })).getAllByRole('listitem');
    expect(loads.map(row => row.textContent.match(/Carga (\d{6})/)[1])).toEqual(['148319', '148320']);
    expect(loads[0].textContent).toContain('Carga completa');
    expect(loads[1].textContent).toContain('2 pedidos: 147126, 147124');
    expect(loads[1].textContent).toContain('Depende do pedido 147124');
    expect(screen.getByText('Primeira carga completa').closest('p').textContent).toContain('Carga 148319');
    expect(screen.getByRole('dialog').textContent).not.toMatch(EMOJI);
  });

  it('por carga: avisa quando o lote não tem planilha de cargas e quando a leitura falha', async () => {
    const user = userEvent.setup();
    const onRetryLoads = vi.fn();
    const { rerender } = render(<SeparationForecastDialog clientLots={clientLots} loadsByLot={{}} />);
    await user.click(screen.getByRole('button', { name: /qual pedido sai primeiro/i }));
    await user.click(screen.getByRole('button', { name: 'Por carga' }));
    expect(screen.getByText(/não tem planilha de cargas/)).toBeInTheDocument();
    rerender(<SeparationForecastDialog clientLots={clientLots} loadsByLot={null} loadsError={new Error('x')} onRetryLoads={onRetryLoads} />);
    await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));
    expect(onRetryLoads).toHaveBeenCalled();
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
