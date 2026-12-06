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
  for (const localCell of screen.getAllByText('Corte CS', { exact: true })) expect(localCell).toBeVisible();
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
  fireEvent.click(screen.getByRole('tab', { name: 'Escopo setor', exact: true }));
  expect(screen.getByText('Sem células vinculadas neste setor.', { exact: true })).toBeVisible();
  expect(screen.queryByText('Corte LSM', { exact: true })).toBeNull();
});
it('identifies administrators as global instead of claiming sector membership', () => {
  show({ ...profile, role: 'admin' });
  expect(screen.getByRole('cell', { name: 'Todas as células', exact: true })).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Escopo setor', exact: true }));
  expect(screen.getByText('Administrador com acesso global.', { exact: true })).toBeVisible();
});
it('preserves a legacy consultation denial when saving an existing user', async () => {
  const save = vi.fn().mockResolvedValue();
  show({ ...profile, permissions: { view_traceability: false, manage_lot_integrity: false } }, save);
  fireEvent.click(screen.getByTitle('Editar colaborador'));
  expect(screen.getByRole('button', { name: 'Visualizar Consulta de Lotes e Pedidos' })).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0][1].permissions).toMatchObject({ view_order_consultation: false, view_traceability: false });
});
it('saves consultation access independently of Kanban for an existing user', async () => {
  const save = vi.fn().mockResolvedValue();
  show({ ...profile, permissions: { view_traceability: false, manage_lot_integrity: false, view_order_consultation: false } }, save);
  fireEvent.click(screen.getByTitle('Editar colaborador'));
  fireEvent.click(screen.getByRole('button', { name: 'Visualizar Consulta de Lotes e Pedidos' }));
  expect(screen.queryByRole('button', { name: 'Editar Consulta de Lotes e Pedidos' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Salvar alterações' }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0][1].permissions).toMatchObject({ view_order_consultation: true, view_traceability: false });
});
it('loads the saved phone and normalizes an edited Brazilian number', async () => {
  const save = vi.fn().mockResolvedValue(); show({...profile, report_phone:'+5511999999999'},save);
  fireEvent.click(screen.getByTitle('Editar colaborador'));
  const phone=screen.getByLabelText('Celular de contato / Telegram (opcional)');
  expect(phone).toHaveValue('+5511999999999');
  fireEvent.change(phone,{target:{value:'(11) 96666-6666'}});
  fireEvent.click(screen.getByRole('button',{name:'Salvar alterações'}));
  await waitFor(()=>expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0][1].report_phone).toBe('+5511966666666');
});
it('allows adding or removing a phone without enabling report delivery', async () => {
  const save=vi.fn().mockResolvedValue(); show({...profile,report_phone:'+5511999999999',report_delivery_enabled:false},save);
  fireEvent.click(screen.getByTitle('Editar colaborador'));
  fireEvent.change(screen.getByLabelText('Celular de contato / Telegram (opcional)'),{target:{value:''}});
  fireEvent.click(screen.getByRole('button',{name:'Salvar alterações'}));
  await waitFor(()=>expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0][1]).toMatchObject({report_phone:null,report_delivery_enabled:false});
});
it('rejects an invalid phone before submitting profile changes', () => {
  const save=vi.fn();show(profile,save);
  fireEvent.click(screen.getByTitle('Editar colaborador'));
  fireEvent.change(screen.getByLabelText('Celular de contato / Telegram (opcional)'),{target:{value:'123abc'}});
  fireEvent.click(screen.getByRole('button',{name:'Salvar alterações'}));
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('celular válido');
});
it('waits for the server and keeps the edited phone when saving fails', async () => {
  let reject; const save=vi.fn(()=>new Promise((_resolve,r)=>{reject=r;})); show(profile,save);
  fireEvent.click(screen.getByTitle('Editar colaborador'));
  fireEvent.change(screen.getByLabelText('Celular de contato / Telegram (opcional)'),{target:{value:'11966666666'}});
  fireEvent.click(screen.getByRole('button',{name:'Salvar alterações'}));
  expect(screen.getByRole('button',{name:'Salvando…'})).toBeDisabled();
  reject(new Error('Este celular já está cadastrado.'));
  await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent('já está cadastrado'));
  expect(screen.getByLabelText('Celular de contato / Telegram (opcional)')).toHaveValue('11966666666');
  expect(screen.getByRole('button',{name:'Salvar alterações'})).toBeEnabled();
});

it('selects one account and protects the active draft until cancellation', () => {
  const other = { ...profile, id: 'second-account', name: 'Segunda pessoa', email: 'second@example.invalid' };
  const onEditingChange = vi.fn();
  render(<UserList users={[profile, other]} currentUser={{ role: 'admin' }} currentUserId="synthetic-admin" onUpdate={vi.fn()} onEditingChange={onEditingChange} />);
  const otherAccount = screen.getByRole('button', { name: /Segunda pessoa second@example.invalid/ });
  fireEvent.click(otherAccount);
  expect(otherAccount).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('region', { name: 'Matriz de permissões em consulta' })).toBeVisible();
  fireEvent.click(screen.getByTitle('Editar colaborador'));
  fireEvent.change(screen.getByDisplayValue('Segunda pessoa'), { target: { value: 'Rascunho local' } });
  expect(screen.getByText('Pessoa sintética', { exact: true }).closest('button')).toBeDisabled();
  expect(onEditingChange).toHaveBeenLastCalledWith(true);
  expect(screen.getByLabelText('Filtrar contas por papel')).toBeDisabled();
  expect(screen.getByLabelText('Filtrar contas por situação')).toBeDisabled();
  expect(screen.getByLabelText('Filtrar contas por célula')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar', exact: true }));
  expect(screen.queryByDisplayValue('Rascunho local')).not.toBeInTheDocument();
  expect(onEditingChange).toHaveBeenLastCalledWith(false);
  expect(screen.getByRole('button', { name: /Pessoa sintética synthetic@example.invalid/ })).toBeEnabled();
});
it('shows a labeled delete-account button at the top for admins, never for their own account', () => {
  const remove = vi.fn();
  const view = render(<UserList users={[profile]} currentUser={{ role: 'admin' }} currentUserId="synthetic-admin" onDelete={remove} />);
  fireEvent.click(screen.getByRole('button', { name: 'Excluir conta' }));
  expect(remove).toHaveBeenCalledWith('synthetic-account');
  view.unmount();
  render(<UserList users={[profile]} currentUser={{ role: 'admin' }} currentUserId="synthetic-account" onDelete={remove} />);
  expect(screen.queryByRole('button', { name: 'Excluir conta' })).toBeNull();
  cleanup();
  render(<UserList users={[profile]} currentUser={{ role: 'manager' }} currentUserId="synthetic-admin" onDelete={remove} />);
  expect(screen.queryByRole('button', { name: 'Excluir conta' })).toBeNull();
});
