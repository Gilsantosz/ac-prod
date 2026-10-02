import React from 'react';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
vi.mock('@/hooks/useCells', () => ({ useCells: () => ({ activeCells: [{ id: 'cs-cell', name: 'Corte CS' }] }) }));
vi.mock('./ResetPasswordDialog', () => ({ default: () => null }));
import UserList from './UserList';
const profile = { id: 'synthetic-account', name: 'Pessoa sintética', email: 'synthetic@example.invalid', role: 'operator', managed_cells: ['Corte LSM', 'Corte CS'], access_scope: { cells: ['Corte LSM', 'Corte CS'], machines: ['existing-machine'] }, permissions: {} };
beforeEach(() => sectorRuntime.activate({ id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', name: 'CS', active: true, cells: [{ id: 'cs-cell', name: 'Corte CS' }] }));
afterEach(() => { cleanup(); sectorRuntime.reset(); });
function show(user = profile, onUpdate = vi.fn()) { return render(<UserList users={[user]} currentUser={{ role: 'admin' }} currentUserId="synthetic-admin" onUpdate={onUpdate} />); }
it('hides other-sector badges and retains hidden assignments when editing a name', async () => {
  const save = vi.fn().mockResolvedValue(); show(profile, save);
  expect(screen.getByText('Corte CS', { exact: true })).toBeVisible();
  expect(screen.queryByText('Corte LSM', { exact: true })).toBeNull();
  fireEvent.click(screen.getByTitle('Editar colaborador'));
  fireEvent.change(screen.getByDisplayValue('Pessoa sintética'), { target: { value: 'Nome alterado' } });
  fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  const payload = save.mock.calls[0][1];
  expect(payload.managed_cells).toEqual(['Corte LSM', 'Corte CS']);
  expect(payload.access_scope.cells).toEqual(['Corte LSM', 'Corte CS']);
  expect(payload.access_scope.machines).toEqual(['existing-machine']);
});
it('does not show foreign cells when the authorized account has no local cells', () => {
  show({ ...profile, managed_cells: ['Corte LSM'] });
  expect(screen.getByText('Sem células vinculadas neste setor')).toBeVisible();
  expect(screen.queryByText('Corte LSM', { exact: true })).toBeNull();
});
it('identifies administrators as global instead of claiming sector membership', () => {
  show({ ...profile, role: 'admin' });
  expect(screen.getByText('Administrador global')).toBeVisible();
});
