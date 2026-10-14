import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const { read } = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@/lib/collectionService', () => ({ getPieceTraceability: read }));
vi.mock('@/lib/pieceFormat', () => ({ formatPieceOrientingHeader: piece => piece.piece_uid }));
vi.mock('../PieceProductionFlow', () => ({ default: () => <div>Fluxo</div> }));
vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }) => open ? <div>{children}</div> : null,
  DialogContent: ({ children }) => <div>{children}</div>,
  DialogHeader: ({ children }) => <div>{children}</div>,
  DialogFooter: ({ children }) => <div>{children}</div>,
  DialogTitle: ({ children }) => <h2>{children}</h2>,
  DialogDescription: ({ children }) => <p>{children}</p>,
}));
import CollectionPieceTraceabilityDrawer from '../CollectionPieceTraceabilityDrawer';

beforeEach(() => { read.mockReset(); });
describe('traceability drawer selection lifetime', () => {
  it('does not read while closed and cannot overwrite a newer piece with a late response from the old selection', async () => {
    const pending = [];
    read.mockImplementation((code, { signal }) => new Promise(resolve => pending.push({ code, signal, resolve })));
    const { rerender, unmount } = render(<CollectionPieceTraceabilityDrawer open={false} pieceCode="A" />);
    expect(read).not.toHaveBeenCalled();
    rerender(<CollectionPieceTraceabilityDrawer open pieceCode="A" />);
    await waitFor(() => expect(pending).toHaveLength(1));
    rerender(<CollectionPieceTraceabilityDrawer open pieceCode="B" />);
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[0].signal.aborted).toBe(true);
    const data = name => ({ piece: { piece_uid: name, piece_name: 'Peça ' + name, status: 'approved' }, readings: [], route: [] });
    await act(async () => pending[1].resolve(data('B')));
    expect(screen.getByText('Peça B')).toBeInTheDocument();
    await act(async () => pending[0].resolve(data('A')));
    expect(screen.queryByText('Peça A')).not.toBeInTheDocument();
    expect(screen.getByText('Peça B')).toBeInTheDocument();
    rerender(<CollectionPieceTraceabilityDrawer open={false} pieceCode="C" />);
    expect(pending[1].signal.aborted).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
    unmount();
  });
});
