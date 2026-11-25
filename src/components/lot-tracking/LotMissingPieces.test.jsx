import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LotMissingPieces, { describeMissingPiece } from './LotMissingPieces';

afterEach(cleanup);

const route = ['Corte', 'Borda', 'Marcenaria'];
const pieces = [
  { id: 'done', traceability_code: '100', piece_name: 'Concluída', status: 'completed', current_stage: 'joinery', route_steps: route, completed_steps: route },
  { id: 'next', traceability_code: '101', piece_name: 'Lateral', status: 'in_progress', current_stage: 'edge', route_steps: route, completed_steps: ['Corte'] },
  { id: 'rej', traceability_code: '102', piece_name: 'Porta', status: 'rejected', current_stage: 'edge', route_steps: route, completed_steps: ['Corte'] },
  { id: 'blk', traceability_code: '103', piece_name: 'Fundo', status: 'in_progress', is_blocked: true, block_reason: 'Fora de fluxo', current_stage: 'cut', route_steps: route, completed_steps: [] },
  { id: 'gone', traceability_code: '104', piece_name: 'Substituída', status: 'replaced', route_steps: route, completed_steps: [] },
];

describe('peças faltantes do pedido', () => {
  it('classifica a peça pela etapa em que falta, foi reprovada ou bloqueada', () => {
    expect(describeMissingPiece(pieces[0])).toBeNull();
    expect(describeMissingPiece(pieces[4])).toBeNull();
    expect(describeMissingPiece(pieces[1])).toMatchObject({ kind: 'pending', nextStep: 'edge', issueStep: null });
    expect(describeMissingPiece(pieces[2])).toMatchObject({ kind: 'rejected', issueStep: 'edge' });
    expect(describeMissingPiece(pieces[3])).toMatchObject({ kind: 'blocked', issueStep: 'cut' });
  });

  it('lista somente as faltantes, filtra por situação e abre o detalhe da peça', async () => {
    const onOpenPiece = vi.fn();
    render(<LotMissingPieces pieces={pieces} onOpenPiece={onOpenPiece} />);
    expect(screen.getByRole('heading', { name: 'Peças faltantes (3)' })).toBeInTheDocument();
    expect(screen.getByText('Falta Borda')).toBeInTheDocument();
    expect(screen.getByText('Reprovada em Borda')).toBeInTheDocument();
    expect(screen.getByText('Bloqueada em Corte')).toBeInTheDocument();
    expect(screen.queryByText('100')).not.toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('group', { name: 'Filtrar por situação' })).getByRole('button', { name: /Reprovada/ }));
    expect(screen.queryByText('Falta Borda')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Ver detalhes da peça 102' }));
    expect(onOpenPiece).toHaveBeenCalledWith('rej');
  });

  it('sem permissão de consulta mostra a lista sem abrir detalhes', () => {
    render(<LotMissingPieces pieces={pieces} />);
    expect(screen.queryByRole('button', { name: /Ver detalhes da peça/ })).not.toBeInTheDocument();
    expect(screen.getByText('Falta Borda')).toBeInTheDocument();
  });
});
