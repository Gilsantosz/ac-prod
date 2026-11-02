import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import SectorSelectionScreen from './SectorSelectionScreen';
vi.mock('@/components/ui/LeoLogo', () => ({ default: () => <span>LEO</span> }));
function setup(extra = {}) {
  const state = { loading: false, switching: false, sectors: [{ id: 'cs', name: 'CS', cells: [{ id: 'a', name: 'Separação', active: true }, { id: 'b', name: 'Embalagem', active: false }] }, { id: 'lsm', name: 'LSM', cells: [] }], changeSector: vi.fn().mockResolvedValue(), retry: vi.fn().mockResolvedValue(), ...extra };
  render(<MemoryRouter><SectorSelectionScreen state={state} canConfigure /></MemoryRouter>);
  return state;
}
describe('sector selection', () => {
  it('uses stable sector colors and only counts enabled cells', () => {
    setup();
    const cs = screen.getByRole('button', { name: 'Entrar no setor CS' });
    expect(cs).toHaveAttribute('data-sector-tone', 'blue');
    expect(cs).toHaveTextContent('1 célula');
    expect(cs).not.toHaveTextContent('Embalagem');
    expect(screen.getByRole('button', { name: 'Entrar no setor LSM' })).toHaveAttribute('data-sector-tone', 'green');
  });
  it('restores selection after failed authorization and shows the error', async () => {
    const state = setup({ changeSector: vi.fn().mockRejectedValue(new Error('Acesso ao setor não confirmado')) });
    const button = screen.getByRole('button', { name: 'Entrar no setor CS' });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Acesso ao setor não confirmado'));
    expect(button).toBeEnabled();
    expect(state.changeSector).toHaveBeenCalledWith('cs');
  });
});
