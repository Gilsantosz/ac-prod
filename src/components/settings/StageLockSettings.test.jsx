import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/utils/renderWithProviders';
import StageLockSettings from './StageLockSettings';

const api = vi.hoisted(() => ({ list: vi.fn(), set: vi.fn() }));
vi.mock('@/lib/lotFlowModeService', () => ({ listLotFlowModes: api.list, setLotFlowMode: api.set }));
vi.mock('@/components/sectors/SectorWorkspace', () => ({ useSectorWorkspace: () => ({ context: { id: 'lsm' } }) }));
const lot = extra => ({ batch_id: 'b1', lot: '16250', pieces: 900, completed: 450, progress: 50, closed: false, kind: 'normal', mode: 'obrigatorio', default_mode: 'obrigatorio', imported_at: '2026-12-28T12:00:00Z', ...extra });
const page = lots => ({ total: lots.length, released: lots.filter(item => item.mode === 'livre').length, rework: 1, lots });

describe('Trava das etapas por lote', () => {
  beforeEach(() => {
    api.list.mockReset().mockResolvedValue(page([lot(), lot({ batch_id: 'b2', lot: '16100-AT1', kind: 'assistencia', original_lot: '16100', mode: 'livre', default_mode: 'livre' })]));
    api.set.mockReset().mockResolvedValue({ mode: 'livre' });
  });

  it('mostra o padrão de cada lote: comum obrigatório, assistência sem trava', async () => {
    renderWithProviders(<StageLockSettings />);
    const common = within(await screen.findByRole('group', { name: 'Coleta do lote 16250' }));
    expect(common.getByRole('button', { name: /Etapas obrigatórias/ })).toHaveAttribute('aria-pressed', 'true');
    const rework = within(screen.getByRole('group', { name: 'Coleta do lote 16100-AT1' }));
    expect(rework.getByRole('button', { name: /Sem trava/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Assistência do lote 16100')).toBeVisible();
  });

  it('só libera um lote com motivo e depois da confirmação', async () => {
    const user = userEvent.setup();
    renderWithProviders(<StageLockSettings />);
    await user.click(within(await screen.findByRole('group', { name: 'Coleta do lote 16250' })).getByRole('button', { name: /Sem trava/ }));
    const dialog = within(await screen.findByRole('dialog'));
    const confirm = dialog.getByRole('button', { name: 'Liberar o lote 16250' });
    expect(confirm).toBeDisabled();
    expect(api.set).not.toHaveBeenCalled();
    await user.type(dialog.getByRole('textbox'), 'Leitor do Bordo parado');
    await user.click(confirm);
    expect(api.set).toHaveBeenCalledExactlyOnceWith('b1', 'livre', 'Leitor do Bordo parado');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it('volta a exigir as etapas em um toque e mostra o erro do servidor sem mudar a escolha', async () => {
    const user = userEvent.setup();
    api.set.mockRejectedValue(new Error('Lote não encontrado neste setor.'));
    renderWithProviders(<StageLockSettings />);
    const rework = within(await screen.findByRole('group', { name: 'Coleta do lote 16100-AT1' }));
    await user.click(rework.getByRole('button', { name: /Etapas obrigatórias/ }));
    expect(api.set).toHaveBeenCalledWith('b2', 'obrigatorio', null);
    expect(rework.getByRole('button', { name: /Sem trava/ })).toHaveAttribute('aria-pressed', 'true');
  });
});
