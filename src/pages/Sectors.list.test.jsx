import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Sectors from './Sectors';

const state = vi.hoisted(() => ({ admin: true, options: vi.fn(), sectors: [] }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'admin', active: true, role: 'admin' } }) }));
vi.mock('@/hooks/useSectors', () => ({ useSectors: () => ({
  sectors: state.sectors,
  isAdmin: state.admin, accessStatus: { enforced: true },
}) }));
vi.mock('@/lib/sectorService', () => ({ getSectorOptions: state.options, saveSector: vi.fn(), activateSectorAccess: vi.fn() }));
vi.mock('@/components/sectors/UnassignedSectorImports', () => ({ default: () => null }));
beforeEach(() => { state.admin = true; state.sectors = [{ id: 'lsm', name: 'LSM', active: true, cells: [{ id: 'cut', name: 'Corte' }, { id: 'adm', name: 'ADM' }], operators: [{ id: 'one' }], profile_ids: ['admin'] }]; state.options.mockReset().mockResolvedValue({ cells: [], operators: [], profiles: [] }); });
const page = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Sectors /></QueryClientProvider>);

it('shows the same sector and associations in list and card views, keeping edit available', async () => {
  const user = userEvent.setup(); page();
  expect(screen.getByRole('button', { name: 'Cards', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await user.click(screen.getByRole('button', { name: 'Lista', exact: true }));
  const list = screen.getByRole('region', { name: 'Lista de setores' });
  expect(within(list).getByText('LSM')).toBeInTheDocument();
  expect(within(list).getByText('Corte, ADM')).toBeInTheDocument();
  await user.click(within(list).getByRole('button', { name: 'Editar setor LSM' }));
  expect(screen.getByRole('dialog')).toHaveTextContent('Editar setor');
  expect(state.options).toHaveBeenCalledTimes(1);
});

it('keeps the server authorization requirement for both views', () => {
  state.admin = false; page();
  expect(screen.getByRole('alert')).toHaveTextContent('Somente administradores');
  expect(screen.queryByRole('button', { name: 'Lista', exact: true })).not.toBeInTheDocument();
  expect(state.options).not.toHaveBeenCalled();
});


it('filters real sector associations consistently in cards and list without changing access', async () => {
  state.sectors.push({ id: 'inactive', name: 'Arquivo', description: 'Equipe anterior', active: false, cells: [{ id: 'old', name: 'Marcenaria' }] });
  const user = userEvent.setup(); page();
  await user.type(screen.getByRole('textbox', { name: 'Buscar setores' }), 'Marcenaria');
  expect(screen.getByRole('button', { name: 'Editar setor Arquivo' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Editar setor LSM' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Lista', exact: true }));
  expect(screen.getByRole('region', { name: 'Lista de setores' })).toHaveTextContent('Arquivo');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Situação dos setores' }), 'active');
  expect(screen.getByText(/Nenhum setor corresponde/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Limpar filtros' }));
  expect(screen.getByRole('region', { name: 'Lista de setores' })).toHaveTextContent('LSM');
  expect(screen.getByRole('region', { name: 'Lista de setores' })).toHaveTextContent('Arquivo');
  expect(state.options).not.toHaveBeenCalled();
});

it('keeps the control card visible after enforcement, with activation disabled', () => {
  page();
  expect(screen.getByRole('heading', { name: 'Controle por setor', exact: true })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Controle por setor ativo', exact: true })).toBeDisabled();
});
