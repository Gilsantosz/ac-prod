import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OrderPieceIdentifiers from '../OrderPieceIdentifiers';

const piece = (number, overrides = {}) => ({ id: `piece-${number}`, piece_name: `Peça ${number}`, traceability_code: `00000${number}`, piece_code: `ITEM-N-${number}`, machining_code: `MOD.000${number}`, ...overrides });
afterEach(cleanup);

describe('identificadores individuais no detalhe do pedido', () => {
  it('keeps matching traceability and machining codes on each piece, including repeated machining programs', () => {
    render(<OrderPieceIdentifiers pieces={[piece(1, { piece_code: 'ITEM-N-1', machining_code: 'MOD.0001' }), piece(2, { piece_code: 'ITEM-N-2', machining_code: 'MOD.0001' }), piece(3, { pcp_item: { product_code: 'WRONG-N' }, machining_code: 'PROGRAM3', machining_side_a: 'PROGRAM3', machining_side_b: null })]} />);
    const rows = screen.getAllByRole('row');
    expect(within(rows[1]).getByText('Peça 1')).toBeInTheDocument();
    expect(within(rows[1]).getByText('000001')).toBeInTheDocument();
    expect(within(rows[1]).getByText('MOD.0001')).toBeInTheDocument();
    expect(within(rows[1]).queryByText('000002')).not.toBeInTheDocument();
    expect(within(rows[2]).getByText('000002')).toBeInTheDocument();
    expect(within(rows[2]).getByText('MOD.0001')).toBeInTheDocument();
    expect(within(rows[3]).getByText('A: PROGRAM3')).toBeInTheDocument();
    expect(within(rows[3]).getByText('000003')).toBeInTheDocument();
  });

  it('does not invent missing codes from internal IDs or another piece', () => {
    render(<OrderPieceIdentifiers pieces={[piece(1, { id: 'INTERNAL-UUID', piece_uid: 'UID-ONLY', piece_code: null, traceability_code: null, machining_code: null }), piece(2)]} />);
    const first = screen.getAllByRole('row')[1];
    expect(within(first).getAllByText('Não informado')).toHaveLength(2);
    expect(first).not.toHaveTextContent('INTERNAL-UUID');
    expect(first).not.toHaveTextContent('UID-ONLY');
    expect(first).not.toHaveTextContent('MOD.0002');
    expect(first).not.toHaveTextContent('000002');
  });

  it('shows three pieces initially, pages expanded results, and returns to the first three when collapsed', async () => {
    const user = userEvent.setup();
    render(<OrderPieceIdentifiers pieces={Array.from({ length: 51 }, (_, index) => piece(index + 1))} />);
    const expand = screen.getByRole('button', { name: 'Ver mais peças' });
    expect(expand).toHaveAttribute('aria-expanded', 'false');
    expect(document.getElementById(expand.getAttribute('aria-controls'))).toContainElement(screen.getByRole('table'));
    expect(screen.getAllByRole('row')).toHaveLength(4);
    expect(screen.queryByText('Peça 4')).not.toBeInTheDocument();
    expect(screen.getByText('Exibindo 1–3 de 51 peças cadastradas')).toBeInTheDocument();
    await user.click(expand);
    expect(screen.getAllByRole('row')).toHaveLength(26);
    await user.click(screen.getByRole('button', { name: 'Próximas peças' }));
    expect(screen.getByText('Peça 26')).toBeInTheDocument();
    expect(screen.queryByText('Peça 1')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Próximas peças' }));
    expect(screen.getByText('Peça 51')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Próximas peças' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Recolher peças' }));
    expect(screen.getByText('Peça 1')).toBeInTheDocument();
    expect(screen.queryByText('Peça 51')).not.toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(4);
  });

  it('hides stale piece codes after a failed refresh and offers a controlled retry', () => {
    const retry = vi.fn();
    render(<OrderPieceIdentifiers pieces={[piece(1)]} error={new Error('Pedido sem acesso neste setor.')} onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Pedido sem acesso neste setor.');
    expect(screen.queryByText('000001')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar carregar peças novamente' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('reports loading or an empty authorized result without asserting codes exist', () => {
    const { rerender } = render(<OrderPieceIdentifiers loading />);
    expect(screen.getByRole('status')).toHaveTextContent('Carregando códigos das peças do pedido');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    rerender(<OrderPieceIdentifiers pieces={[]} />);
    expect(screen.getByText('Nenhuma peça disponível neste pedido.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ver mais peças' })).not.toBeInTheDocument();
  });
});
