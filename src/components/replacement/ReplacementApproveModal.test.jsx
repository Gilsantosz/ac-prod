import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const approveReplacement = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ loading: vi.fn(() => 'toast-1'), success: vi.fn(), error: vi.fn() }));

vi.mock('@/lib/replacementApprovalService', () => ({ approveReplacement }));
vi.mock('sonner', () => ({ toast }));

import ReplacementApproveModal from '@/components/replacement/ReplacementApproveModal';

const order = {
  id: 'replacement-order-1',
  replacement_code: 'REP-20261220-0001',
  status: 'requested',
  original_piece: { piece_uid: '09950020', piece_name: 'LATERAL DIREITA' },
};

describe('ReplacementApproveModal', () => {
  beforeEach(() => {
    approveReplacement.mockReset();
    Object.values(toast).forEach(fn => fn.mockClear());
  });

  it('pede confirmação antes de aprovar e não grava nada ao abrir', async () => {
    render(<ReplacementApproveModal open order={order} onOpenChange={vi.fn()} />);

    expect(await screen.findByRole('alertdialog', { name: 'Aprovar a reposição REP-20261220-0001?' })).toBeInTheDocument();
    expect(screen.getByText(/LATERAL DIREITA/)).toBeInTheDocument();
    expect(approveReplacement).not.toHaveBeenCalled();
  });

  it('"Voltar" fecha sem aprovar', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<ReplacementApproveModal open order={order} onOpenChange={onOpenChange} />);

    await user.click(await screen.findByRole('button', { name: 'Voltar' }));

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(approveReplacement).not.toHaveBeenCalled();
  });

  it('aprova uma única vez ao confirmar, avisa o posto e fecha', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onApproved = vi.fn();
    approveReplacement.mockResolvedValue({ success: true, next_step_label: 'Corte' });
    render(<ReplacementApproveModal open order={order} onOpenChange={onOpenChange} onApproved={onApproved} />);

    await user.click(await screen.findByRole('button', { name: 'Aprovar reposição' }));

    await waitFor(() => expect(onApproved).toHaveBeenCalledTimes(1));
    expect(approveReplacement).toHaveBeenCalledTimes(1);
    expect(approveReplacement).toHaveBeenCalledWith('replacement-order-1');
    expect(toast.success).toHaveBeenCalledWith('Reposição aprovada. A peça está disponível no posto de Corte.', { id: 'toast-1' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('mostra o motivo quando o banco recusa a aprovação', async () => {
    const user = userEvent.setup();
    const onApproved = vi.fn();
    approveReplacement.mockRejectedValue(new Error('Seu usuário não tem permissão para aprovar reposições.'));
    render(<ReplacementApproveModal open order={order} onOpenChange={vi.fn()} onApproved={onApproved} />);

    await user.click(await screen.findByRole('button', { name: 'Aprovar reposição' }));

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Seu usuário não tem permissão para aprovar reposições.', { id: 'toast-1' }));
    expect(onApproved).not.toHaveBeenCalled();
  });
});
