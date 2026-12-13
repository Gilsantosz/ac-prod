import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getAvailableLandingPages, getDefaultLandingPage, pageAccessCatalog, resolveLandingPath } from '@/config/appRoutes';
import { getRoleDefaultPermissions } from '@/lib/roleProfiles';
import { normalizeDefaultLandingPage } from '../../../supabase/functions/_shared/defaultLandingPage.mjs';
import CreateUserModal from './CreateUserModal';
import { normalizePagePermissions } from './PageAccessMatrix';
import UserList from './UserList';

vi.mock('@/hooks/useCells', () => ({
  useCells: () => ({ activeCells: [{ id: 'cell-1', name: 'Corte', active: true }] }),
}));

vi.mock('./PeopleTeamScopeFields', () => ({ default: () => null }));

const PAGE_LABEL = 'Página inicial após o login';
const currentUser = { id: 'admin-1', role: 'admin' };
const operator = {
  id: 'operator-1', email: 'operador@example.test', name: 'Operador de teste',
  role: 'operator', managed_cells: ['Corte'], permissions: getRoleDefaultPermissions('operator'),
  access_scope: { default_page: '/', machines: ['Posto 1'] },
};

describe('Página inicial da conta', () => {
  it('persiste a página escolhida no cadastro por gestor delegado', async () => {
    const onInvite = vi.fn().mockResolvedValue({ id: 'operator-2' });
    render(<CreateUserModal open onOpenChange={vi.fn()} onInvite={onInvite}
      creator={{ role: 'manager', managed_cells: ['Corte'] }} />);

    const dialog = within(screen.getByRole('dialog'));
    const picker = dialog.getByLabelText(PAGE_LABEL);
    expect(within(picker).queryByRole('option', { name: /^(Embalagem|Expedição)$/ })).toBeNull();
    fireEvent.change(picker, { target: { value: '/coleta' } });
    fireEvent.change(dialog.getByLabelText('Nome completo'), { target: { value: 'Operador Linha A' } });
    fireEvent.change(dialog.getByLabelText('E-mail de acesso'), { target: { value: 'operador@example.test' } });
    fireEvent.change(dialog.getByLabelText('Senha de acesso'), { target: { value: 'teste-123456!' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Corte' }));
    fireEvent.click(dialog.getByRole('button', { name: 'Cadastrar usuário' }));

    await waitFor(() => expect(onInvite).toHaveBeenCalledOnce());
    const [, role, , , permissions, , , settings] = onInvite.mock.calls[0];
    expect(settings.access_scope.default_page).toBe('/coleta');
    expect(normalizeDefaultLandingPage(settings.access_scope.default_page, role, permissions)).toBe('/coleta');
  });

  it('remove a preferência se a visualização escolhida for retirada na edição', async () => {
    const onUpdate = vi.fn().mockResolvedValue(operator);
    render(<UserList users={[operator]} currentUser={currentUser} currentUserId={currentUser.id} onUpdate={onUpdate} />);
    fireEvent.click(screen.getByRole('button', { name: 'Editar', exact: true }));

    const picker = screen.getByLabelText(PAGE_LABEL);
    expect(picker).toHaveValue('/');
    fireEvent.click(screen.getByRole('button', { name: 'Visualizar Painéis', exact: true }));
    expect(picker).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));

    await waitFor(() => expect(onUpdate).toHaveBeenCalledOnce());
    expect(onUpdate).toHaveBeenCalledWith(operator.id, expect.objectContaining({
      access_scope: expect.objectContaining({ default_page: null, machines: ['Posto 1'] }),
      permissions: expect.objectContaining({ view_dashboards: false }),
    }));
  });

  it('mantém as opções do cadastro compatíveis com os caminhos aceitos no servidor', () => {
    const verify = (role, permissions) => {
      const availablePaths = getAvailableLandingPages({ role, permissions }).map(({ path }) => path);
      const persistedPaths = pageAccessCatalog
        .filter(({ path }) => normalizeDefaultLandingPage(path, role, permissions) === path)
        .map(({ path }) => path);
      expect(persistedPaths).toEqual(availablePaths);
    };

    for (const role of ['operator', 'viewer', 'supervisor', 'quality_manager', 'manager', 'admin']) {
      verify(role, normalizePagePermissions(getRoleDefaultPermissions(role), role));
    }

    const visibilityPermissions = [...new Set(pageAccessCatalog.map(({ viewPermission }) => viewPermission))];
    const denied = Object.fromEntries(visibilityPermissions.map((permission) => [permission, false]));
    for (const permission of visibilityPermissions) {
      verify('operator', { ...denied, [permission]: true });
    }

    expect(normalizeDefaultLandingPage(undefined, 'operator', {})).toBeNull();
    expect(normalizeDefaultLandingPage('/embalagem', 'admin', {})).toBeNull();
    expect(normalizeDefaultLandingPage('/expedicao', 'admin', {})).toBeNull();
    expect(normalizeDefaultLandingPage('//example.test', 'admin', {})).toBeNull();
    expect(normalizeDefaultLandingPage('/coleta', 'operator', { view_collection: false })).toBeNull();
  });

  it('quem salvou a antiga Capacidade e cobertura como página inicial vê a página Capacidade', () => {
    const user = { role: 'viewer', permissions: { view_people_capacity: true }, default_page: '/capacidade-pessoas' };
    expect(getAvailableLandingPages(user).map(({ path }) => path)).toContain('/capacidade-turno');
    expect(getAvailableLandingPages(user).map(({ path }) => path)).not.toContain('/capacidade-pessoas');
    expect(getDefaultLandingPage(user)).toBe('/capacidade-turno');
    expect(resolveLandingPath('/capacidade-pessoas')).toBe('/capacidade-turno');
    // o servidor grava o endereço novo mesmo quando recebe o antigo
    expect(normalizeDefaultLandingPage('/capacidade-pessoas', 'viewer', { view_people_capacity: true })).toBe('/capacidade-turno');
    expect(normalizeDefaultLandingPage('/capacidade-pessoas', 'viewer', { view_people_capacity: false })).toBeNull();
    expect(resolveLandingPath('/coleta')).toBe('/coleta');
    expect(resolveLandingPath(undefined)).toBeNull();
  });

  it('a edição do usuário mostra a página Capacidade no lugar da antiga salva', () => {
    const legacy = { ...operator, permissions: { ...operator.permissions, view_people_capacity: true }, access_scope: { ...operator.access_scope, default_page: '/capacidade-pessoas' } };
    render(<UserList users={[legacy]} currentUser={currentUser} currentUserId={currentUser.id} onUpdate={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Editar', exact: true }));
    expect(screen.getByLabelText(PAGE_LABEL)).toHaveValue('/capacidade-turno');
  });
});
