import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LotLoadsSummary from './LotLoadsSummary';
import { summarizeLotLoads } from '@/lib/consultationLotLoads.mjs';

const batch = '00000000-0000-4000-8000-000000000001';
const row = (code, extra = {}) => ({ batch_id: batch, load_code: code, order_count: 1, completed_orders: 1,
  piece_count: 104, pending_pieces: 0, closed: true, ...extra });
const summaryOf = rows => summarizeLotLoads(rows, [batch])[batch];
const lot16042 = summaryOf([
  row('424727', { order_count: 8, completed_orders: 8, piece_count: 604 }), row('424728'),
  row('424726', { completed_orders: 0, piece_count: 136, pending_pieces: 4, closed: false }),
  row('424735', { completed_orders: 0, piece_count: 271, pending_pieces: 2, closed: false }),
]);
const originalMatchMedia = window.matchMedia;
afterEach(() => { window.matchMedia = originalMatchMedia; });

describe('LotLoadsSummary', () => {
  it('shows the closed count on the card and opens the closed loads first', async () => {
    const user = userEvent.setup();
    render(<LotLoadsSummary lotCode="16042" summary={lot16042} onOpenLoad={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: 'Cargas do lote 16042: 2 de 4 cargas fechadas. Ver cargas' });
    expect(trigger).toHaveTextContent('2/4 cargas fechadas');
    expect(trigger).toHaveAttribute('data-state', 'some');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('2 de 4 cargas fechadas')).toBeVisible();
    expect(screen.getByText(/6 peças faltantes nas 2 em aberto/)).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Fechadas 2' })).toHaveAttribute('aria-selected', 'true');
    const closed = screen.getByRole('tabpanel', { name: 'Cargas fechadas' });
    expect(within(closed).getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual([
      'Abrir carga 424727: 8 pedidos · 604 peças concluídas', 'Abrir carga 424728: 1 pedido · 104 peças concluídas',
    ]);
  });

  it('lists what still holds each open load and opens the load consultation on click', async () => {
    const user = userEvent.setup();
    const onOpenLoad = vi.fn();
    render(<LotLoadsSummary lotCode="16042" summary={lot16042} onOpenLoad={onOpenLoad} />);
    await user.click(screen.getByRole('button', { name: /Cargas do lote 16042/ }));
    await user.click(screen.getByRole('tab', { name: 'Em aberto 2' }));
    const open = screen.getByRole('tabpanel', { name: 'Cargas em aberto' });
    expect(within(open).getByText('0 de 1 pedido concluído · 4 peças faltantes')).toBeVisible();
    await user.click(within(open).getByRole('button', { name: /Abrir carga 424735/ }));
    expect(onOpenLoad).toHaveBeenCalledWith('424735');
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
  });

  it('starts on Em aberto when nothing closed and marks a fully closed lot', async () => {
    const user = userEvent.setup();
    const none = summaryOf([row('1', { completed_orders: 0, pending_pieces: 9, closed: false })]);
    const { rerender } = render(<LotLoadsSummary lotCode="16081" summary={none} />);
    const trigger = screen.getByRole('button', { name: /Cargas do lote 16081/ });
    expect(trigger).toHaveTextContent('0/1 carga fechada');
    expect(trigger).toHaveAttribute('data-state', 'none');
    await user.click(trigger);
    expect(screen.getByRole('tab', { name: 'Em aberto 1' })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: 'Fechadas 0' }));
    expect(screen.getByText('Nenhuma carga fechada ainda.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Fechar cargas do lote' }));
    rerender(<LotLoadsSummary lotCode="16030" summary={summaryOf([row('A'), row('B')])} />);
    expect(screen.getByRole('button', { name: 'Cargas do lote 16030: Todas as 2 cargas estão fechadas. Ver cargas' })).toHaveAttribute('data-state', 'all');
  });

  it('renders nothing for a lot without a load workbook', () => {
    const { container } = render(<LotLoadsSummary lotCode="16065" summary={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('opens a bottom sheet on phones', async () => {
    window.matchMedia = vi.fn(query => ({ matches: query.includes('max-width: 767px'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
    const user = userEvent.setup();
    render(<LotLoadsSummary lotCode="16042" summary={lot16042} onOpenLoad={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: /Cargas do lote 16042/ }));
    const sheet = screen.getByRole('dialog', { name: 'Cargas do lote 16042' });
    expect(sheet).toHaveClass('lot-loads-sheet');
    expect(within(sheet).getByRole('tab', { name: 'Fechadas 2' })).toHaveAttribute('aria-selected', 'true');
  });
});
