import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PackagingPage from './PackagingPage';
import ShippingPage from './ShippingPage';
import { scanPieceToVolume, createVolume, closeVolume } from '@/lib/packingService';
import { createCoverVolume } from '@/lib/customerCoverService';
import { releaseShipment, scanShipmentItem } from '@/lib/shipmentService';

const fixture = vi.hoisted(() => ({
  cover: { id: 'cover-1', cover_code: 'CP-1001', customer_name_exact: 'Cliente Teste', status: 'packed', total_lots: 1, general_lot_code: '1001' },
  volume: { id: 'volume-1', volume_code: 'CP-1001-V001', status: 'open' },
  shipment: { id: 'shipment-1', shipment_code: 'EXP-1001', status: 'pending', carrier: 'Transporte', driver: 'Motorista', vehicle: 'ABC1D23' },
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useInfiniteQuery: ({ queryKey }) => ({ data: { pages: queryKey[0].includes('covers') ? [[fixture.cover]] : [[]] }, isLoading: false, error: null, refetch: vi.fn(), fetchNextPage: vi.fn(), hasNextPage: false, isFetchingNextPage: false }),
  useQuery: ({ queryKey, initialData, enabled }) => {
    const values = {
      'cover-details': { ...fixture.cover, lots: [] },
      'packing-progress': { volumes: [fixture.volume], percent: 50, totalExpected: 2, totalPacked: 1, totalMissing: 1 },
      'packing-volume-items': [],
      'checklist-pieces': [{ id: 'piece-1', piece_uid: null, piece_name: null, status: 'planned' }],
      'mes-packaging-real-kpis': { closedVolumes: 0, pendingPieces: 0 },
      shipments: [fixture.shipment],
      'shipment-progress': { total: 1, scanned: 1, percent: 100, items: [{ id: 'item-1', status: 'scanned', packing_volumes: { volume_code: fixture.volume.volume_code } }] },
    };
    return { data: enabled === false ? initialData : values[queryKey[0]], isLoading: false, error: null, refetch: vi.fn() };
  },
}));
vi.mock('@/lib/packingService', () => ({ createVolume: vi.fn(), scanPieceToVolume: vi.fn(), removePieceFromVolume: vi.fn(), closeVolume: vi.fn(), reopenVolumeWithPermission: vi.fn(), getVolumeItems: vi.fn(), getPackingProgress: vi.fn() }));
vi.mock('@/lib/shipmentService', () => ({ createShipmentChecklist: vi.fn(), scanShipmentItem: vi.fn(), validateShipmentCompleteness: vi.fn(), releaseShipment: vi.fn(), getShipmentProgress: vi.fn() }));
vi.mock('@/lib/customerCoverService', () => ({ createCoverVolume: vi.fn(), getCustomerCoverDetails: vi.fn() }));
vi.mock('@/lib/volumeLabelPrinter', () => ({ printVolumeLabel: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from: vi.fn(), rpc: vi.fn() } }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'sector-test' }) }));

afterEach(cleanup);

describe('consulta das operações Promob', () => {
  it('abre capa e mantém toda a gravação de embalagem desabilitada por padrão', async () => {
    render(<PackagingPage />);
    expect(screen.getByRole('button', { name: 'Novo volume' })).toBeDisabled();
    const cover = screen.getByRole('button', { name: 'Abrir capa CP-1001 · Cliente Teste', exact: true });
    fireEvent.click(cover);
    await waitFor(() => expect(cover).toHaveAttribute('aria-pressed', 'true'));
    await waitFor(() => expect(screen.getByText('CP-1001-V001', { exact: true })).toBeVisible());
    expect(screen.getByLabelText('Bipar peça no volume aberto', { exact: true })).toBeDisabled();
    const close = screen.getByRole('button', { name: 'Fechar', exact: true });
    expect(close).toBeDisabled();
    fireEvent.click(close);
    expect(screen.queryByRole('button', { name: 'Criar Volume' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Novo volume' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Novo volume' }));
    const form = document.querySelector('form');
    if (form) fireEvent.submit(form);
    expect(createVolume).not.toHaveBeenCalled();
    expect(createCoverVolume).not.toHaveBeenCalled();
    expect(closeVolume).not.toHaveBeenCalled();
    expect(scanPieceToVolume).not.toHaveBeenCalled();
    expect(screen.getByText('Sem descrição')).toBeVisible();
  });

  it('mostra transporte e bloqueia liberação mesmo com checklist completo no modo consulta', async () => {
    render(<ShippingPage readOnly />);
    fireEvent.click(screen.getByRole('button', { name: /Cliente Teste/ }));
    await waitFor(() => expect(screen.getByDisplayValue('Motorista')).toBeVisible());
    const releaseButtons = screen.getAllByRole('button', { name: /liberar.*carga/i });
    releaseButtons.forEach(button => { expect(button).toBeDisabled(); fireEvent.click(button); });
    const form = document.querySelector('form');
    if (form) fireEvent.submit(form);
    expect(releaseShipment).not.toHaveBeenCalled();
    expect(scanShipmentItem).not.toHaveBeenCalled();
  });
});
