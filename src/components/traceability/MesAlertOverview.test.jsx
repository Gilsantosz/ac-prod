import React from 'react';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MesAlertOverview from './MesAlertOverview';
afterEach(cleanup);
const summary = [
  { _count: 50, metadata: { type: 'stuck_pieces_group', general_lot_code: '15587', piece_count: 2115 } },
  { _count: 90, metadata: { type: 'stuck_pieces_group', general_lot_code: '15855', piece_count: 2676 } },
  { _count: 344, metadata: { type: 'collection_error' } },
];
describe('MES quantities and navigation', () => {
  it('distingue peças e ocorrências do resumo completo e abre o lote escolhido', () => {
    const onLot = vi.fn(), onRetentions = vi.fn();
    render(<MesAlertOverview summary={summary} ready onLot={onLot} onRetentions={onRetentions} />);
    expect(screen.getByText('484')).toBeVisible();
    expect(screen.getByText('4.791')).toBeVisible();
    expect(screen.getByText(/140 grupos de retenção/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Lote 15587/ }));
    expect(onLot).toHaveBeenCalledWith('15587');
    fireEvent.click(screen.getByRole('button', { name: /Peças retidas em alertas ativos/ }));
    expect(onRetentions).toHaveBeenCalledOnce();
  });
  it('não anuncia zero nem quantidades antigas quando o resumo não foi confirmado', () => {
    render(<MesAlertOverview summary={summary} ready={false} />);
    expect(screen.queryByText('4.791')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Lote 15587/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button')).toBeDisabled();
  });
});
