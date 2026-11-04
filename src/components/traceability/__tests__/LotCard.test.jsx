import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import LotCard from '@/components/traceability/LotCard';
import { renderWithProviders } from '@/test/utils/renderWithProviders';

const routeProgress = [
  { id: 'cut', step_name: 'cut', total: 30, collected: 0, pending: 30 },
  { id: 'edge', step_name: 'edge', total: 30, collected: 0, pending: 30 },
  { id: 'drill', step_name: 'drill', total: 30, collected: 0, pending: 30 },
  { id: 'cnc', step_name: 'cnc', total: 30, collected: 0, pending: 30 },
  { id: 'joinery', step_name: 'joinery', total: 2, collected: 1, pending: 1 },
];

function renderCard(overrides = {}, canReadOrderDetails = false) {
  return renderWithProviders(
    <LotCard
      lot={{
        id: 'lot-1',
        lot_code: '143357',
        current_stage: 'cut',
        current_step: 'cut',
        current_cell: 'Corte',
        status: 'in_progress',
        production_orders: { customer_name: 'Cliente Teste' },
        traceability_progress: { total: 30, completed: 0, pending: 30, percent: 0.82 },
        route_progress: routeProgress,
        ...overrides,
      }}
      canReadOrderDetails={canReadOrderDetails}
      onAdvance={vi.fn()}
      onBlock={vi.fn()}
      onUnblock={vi.fn()}
    />
  );
}

describe('LotCard', () => {
  it('comunica a base real do percentual e não adianta a etapa sem coleta', () => {
    renderCard();

    expect(screen.getByText('Etapa atual real: Corte')).toBeInTheDocument();
    expect(screen.getByText('Base: 1/122 operações confirmadas')).toBeInTheDocument();
    expect(screen.getByText('CONCLUSÕES POR ETAPA')).toBeInTheDocument();
    expect(screen.queryByText('COLETAS POR ETAPA')).not.toBeInTheDocument();
    expect(screen.getAllByText('0/30')).toHaveLength(4);
    expect(screen.getByText('0 peças finalizadas')).toBeInTheDocument();
  });

  it('permite abrir as etapas ocultas para explicar o percentual', async () => {
    const user = userEvent.setup();
    renderCard();

    expect(screen.queryByText('Marcenaria')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ver mais 1 etapa' }));
    expect(screen.getByText('Marcenaria')).toBeInTheDocument();
    expect(screen.getByText('1/2')).toBeInTheDocument();
  });

  it('opens the same individual order detail with its batch and preserves leading zeroes without preloading piece codes', () => {
    renderCard({ lot_code: '00146389', pcp_order_load_code: '00424614', pcp_import_batch_id: 'batch-real', pcp_import_batch: { id: 'batch-real', general_lot_code: '0015921' } }, true);
    const href = new URL(screen.getByRole('link', { name: 'Detalhes do pedido' }).getAttribute('href'), 'https://leoflow.net');
    expect(href.pathname).toBe('/integridade-lote');
    expect(screen.getByText('00424614')).toBeInTheDocument();
    expect(href.searchParams.get('batchId')).toBe('batch-real');
    expect(href.searchParams.get('generalLot')).toBe('0015921');
    expect(href.searchParams.get('clientLot')).toBe('00146389');
    expect(screen.queryByText('Código de rastreio')).not.toBeInTheDocument();
  });

  it('does not offer order details without permission or guess a missing batch identity', () => {
    const { unmount } = renderCard({ pcp_import_batch_id: 'batch-real' }, false);
    expect(screen.queryByRole('link', { name: 'Detalhes do pedido' })).not.toBeInTheDocument();
    unmount();
    renderCard({}, true);
    expect(screen.queryByRole('link', { name: 'Detalhes do pedido' })).not.toBeInTheDocument();
  });
});
