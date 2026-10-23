import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const mocks = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock('@/lib/savedPieceLabelsService', () => ({ listSavedPieceLabelRecipients: mocks.list }));
vi.mock('@/lib/orderConsultationService', () => ({ loadOrderConsultationSelection: vi.fn() }));
import SavedLabelSharing from './SavedLabelSharing';
const sector = { id: '00000000-0000-4000-8000-000000000900', generation: 1 };
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const envelope = rows => ({ rows, has_more: false, sector_id: sector.id, sector_generation: 1 });
function Fixture() { const [ids, setIds] = useState([]); return <SavedLabelSharing sector={sector} selectedIds={ids} onChange={setIds} />; }
beforeEach(() => { mocks.list.mockReset().mockResolvedValue(envelope([{ id: id(1), name: 'Pessoa A' }, { id: id(2), name: 'Pessoa B' }])); });
describe('compartilhamento opcional da etiqueta', () => {
  it('does not enumerate users on mount, fetches a scoped bounded page only on expansion and preserves explicit choices when collapsed', async () => {
    render(<Fixture />); expect(mocks.list).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /Compartilhar com outros usuários/ })); await userEvent.click(await screen.findByRole('checkbox', { name: 'Pessoa A' }));
    expect(mocks.list).toHaveBeenCalledWith({ sectorId: sector.id, limit: 20, offset: 0 }, expect.any(AbortSignal));
    await userEvent.click(screen.getByRole('button', { name: /Compartilhar com outros usuários/ })); expect(screen.getByRole('button', { name: 'Remover Pessoa A do compartilhamento' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /Compartilhar com outros usuários/ })); expect(screen.getByRole('checkbox', { name: 'Pessoa A' })).toBeChecked(); expect(mocks.list).toHaveBeenCalledOnce();
    expect(screen.getByText(/Compartilhar não concede novas permissões/)).toBeVisible();
  });
  it('paginates without broad enumeration and retains selected recipients from a prior page', async () => {
    mocks.list.mockResolvedValueOnce({ ...envelope([{ id: id(1), name: 'Pessoa A' }]), has_more: true }).mockResolvedValueOnce(envelope([{ id: id(21), name: 'Pessoa da próxima página' }]));
    render(<Fixture />); await userEvent.click(screen.getByRole('button', { name: /Compartilhar com outros usuários/ })); await userEvent.click(await screen.findByRole('checkbox', { name: 'Pessoa A' }));
    await userEvent.click(screen.getByRole('button', { name: 'Próxima' })); await userEvent.click(await screen.findByRole('checkbox', { name: 'Pessoa da próxima página' }));
    expect(mocks.list.mock.calls[1][0].offset).toBe(20); expect(screen.getByRole('button', { name: 'Remover Pessoa A do compartilhamento' })).toBeVisible(); expect(screen.getByRole('button', { name: 'Remover Pessoa da próxima página do compartilhamento' })).toBeVisible();
  });
  it('aborts directory loading on unmount and never renders a late response', async () => {
    let resolve; mocks.list.mockImplementation(() => new Promise(done => { resolve = done; })); const view = render(<Fixture />);
    await userEvent.click(screen.getByRole('button', { name: /Compartilhar com outros usuários/ })); await waitFor(() => expect(mocks.list).toHaveBeenCalledOnce()); const signal = mocks.list.mock.calls[0][1]; view.unmount(); expect(signal.aborted).toBe(true);
    await act(async () => resolve(envelope([{ id: id(1), name: 'Late user' }]))); expect(screen.queryByText('Late user')).not.toBeInTheDocument();
  });
  it('settles a stuck directory after five seconds without retrying or changing recipients', async () => {
    mocks.list.mockImplementation(() => new Promise(() => {})); vi.useFakeTimers();
    try {
      const change = vi.fn(); render(<SavedLabelSharing sector={sector} selectedIds={[]} onChange={change} />);
      fireEvent.click(screen.getByRole('button', { name: /Compartilhar com outros usuários/ })); await act(async () => {}); const signal = mocks.list.mock.calls[0][1]; await act(async () => vi.advanceTimersByTimeAsync(5000));
      expect(screen.getByRole('alert')).toHaveTextContent('mais de 5 segundos'); expect(signal.aborted).toBe(true); expect(mocks.list).toHaveBeenCalledOnce(); expect(change).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
});
