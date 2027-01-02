import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const mocks = vi.hoisted(() => ({ getCollectionHistory: vi.fn(), getCollectionHistoryCount: vi.fn(), subscribeToCollectionHistory: vi.fn(), unsubscribeFromCollectionHistory: vi.fn() }));
vi.mock('@/lib/collectionService', () => mocks);

import CollectionRecentReadsPanel from '../CollectionRecentReadsPanel';

const reading = (n, status = 'approved', createdAt = new Date()) => ({ id: `r${n}`, event_id: `r${n}`, piece_id: `p${n}`, traceability_code: `5802417${n}`, event_status: status,
  reading_status: status, created_at: createdAt.toISOString(), piece_name: `Peça ${n}`, pcp_batch_name: '26072640', order_number: '143352', operator_name: 'Ana', machine_name: 'Nanxing 1' });
const setup = props => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
  <CollectionRecentReadsPanel detailed cellId="c1" cellName="Usinagem" shift="1º Turno" realtimeEnabled={false} periodicReconciliationEnabled={false} onSelectPiece={vi.fn()} {...props} />
</QueryClientProvider>);

describe('histórico completo do Modo Foco', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCollectionHistory.mockResolvedValue([reading(1), reading(2, 'rejected', new Date(Date.now() - 24 * 3600_000))]);
    mocks.getCollectionHistoryCount.mockResolvedValue(2);
  });
  afterEach(cleanup);

  it('separa por dia, mostra lote, pedido, operador e máquina, e abre o detalhamento pelo código', async () => {
    const onOpenPiece = vi.fn();
    setup({ onOpenPiece });
    const code = await screen.findByRole('button', { name: 'Abrir detalhes da peça 58024171' });
    expect(screen.getByText('Mostrando 2 de 2 leituras')).toBeInTheDocument();
    expect(screen.getByText(/^Hoje ·/)).toBeInTheDocument();
    expect(screen.getByText(/^Ontem ·/)).toBeInTheDocument();
    const row = code.closest('tr');
    expect(row).toHaveTextContent('26072640'); expect(row).toHaveTextContent('Pedido 143352');
    expect(row).toHaveTextContent('Ana'); expect(row).toHaveTextContent('Nanxing 1');
    expect(within(row).getByText('Aprovada')).toBeInTheDocument();
    fireEvent.click(code);
    expect(onOpenPiece).toHaveBeenCalledWith('p1');
  });

  it('filtra pela situação em um toque', async () => {
    setup();
    await screen.findByText('Mostrando 2 de 2 leituras');
    fireEvent.click(screen.getByRole('button', { name: 'Reprovadas' }));
    await waitFor(() => expect(mocks.getCollectionHistory.mock.calls.at(-1)[0]).toMatchObject({ status: 'rejected' }));
    expect(screen.getByRole('button', { name: 'Reprovadas' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('sem leituras, explica e oferece ampliar o período', async () => {
    mocks.getCollectionHistory.mockResolvedValue([]); mocks.getCollectionHistoryCount.mockResolvedValue(0);
    setup();
    fireEvent.click(await screen.findByRole('button', { name: 'Ver últimos 7 dias' }));
    await waitFor(() => expect(screen.getByLabelText('Período das leituras')).toHaveValue('7days'));
  });
});
