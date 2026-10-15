import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
const sectors = vi.hoisted(() => [
 {id:'lsm',name:'LSM',active:true,cells:[{id:'cell-lsm',name:'Corte LSM',active:true}]},
 {id:'cs',name:'CS',active:true,cells:[{id:'cell-cs',name:'Corte CS',active:true}]},
]);
vi.mock('@/hooks/useCells',()=>({useCells:()=>({activeCells:sectors[0].cells})}));
vi.mock('@/lib/sectorService',()=>({getSectors:async()=>sectors,getSectorAccessStatus:async()=>({can_manage:true})}));
import CreateUserModal from './CreateUserModal';
afterEach(cleanup);
describe('account sector creation',()=>{
 it('selects cells from the authorized sector, not the current workstation sector',async()=>{
  const invite=vi.fn().mockResolvedValue({id:'new-profile'});
  render(<CreateUserModal open creator={{role:'admin'}} onOpenChange={vi.fn()} saving={false} onInvite={invite}/>);
  await screen.findByLabelText('CS');
  fireEvent.click(screen.getByLabelText('CS'));
  await screen.findByRole('button',{name:'Corte CS'});
  expect(screen.queryByRole('button',{name:'Corte LSM'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Corte CS'}));
  fireEvent.change(screen.getByLabelText('Nome completo'),{target:{value:'Operador teste'}});
  fireEvent.change(screen.getByLabelText('E-mail de acesso'),{target:{value:'fixture@example.test'}});
  fireEvent.change(screen.getByLabelText('Senha de acesso'),{target:{value:'SyntheticTest123!'}});
  fireEvent.change(screen.getByLabelText('Celular de contato / Telegram (opcional)'),{target:{value:'(11) 96666-6666'}});
  const consultationAccess = screen.getByRole('button', {name:'Visualizar Consulta de Lotes e Pedidos'});
  expect(consultationAccess).toHaveAttribute('aria-pressed','true');
  fireEvent.click(consultationAccess);
  fireEvent.click(screen.getByRole('button',{name:'Cadastrar usuário'}));
  await waitFor(()=>expect(invite).toHaveBeenCalledTimes(1));
  expect(invite.mock.calls[0][5]).toBe('Corte CS');
  expect(invite.mock.calls[0][4]).toMatchObject({view_order_consultation:false,view_traceability:true});
  expect(invite.mock.calls[0][6]).toEqual(['Corte CS']);
  expect(invite.mock.calls[0][7].sector_ids).toEqual(['cs']);
  expect(invite.mock.calls[0][7].report_phone).toBe('+5511966666666');
 });
 it('removes a selected cell when its sector is removed',async()=>{
  const alert=vi.spyOn(window,'alert').mockImplementation(()=>{});
  const invite=vi.fn();
  render(<CreateUserModal open creator={{role:'admin'}} onOpenChange={vi.fn()} saving={false} onInvite={invite}/>);
  fireEvent.click(await screen.findByLabelText('CS'));
  fireEvent.click(await screen.findByRole('button',{name:'Corte CS'}));
  fireEvent.click(screen.getByLabelText('CS'));
  fireEvent.click(screen.getByLabelText('LSM'));
  expect(screen.queryByRole('button',{name:'Corte CS'})).toBeNull();
  fireEvent.change(screen.getByLabelText('Nome completo'),{target:{value:'Operador teste'}});
  fireEvent.change(screen.getByLabelText('E-mail de acesso'),{target:{value:'fixture@example.test'}});
  fireEvent.change(screen.getByLabelText('Senha de acesso'),{target:{value:'SyntheticTest123!'}});
  fireEvent.click(screen.getByRole('button',{name:'Cadastrar usuário'}));
  expect(alert).toHaveBeenCalledWith('Selecione pelo menos uma célula autorizada para o operador.');
  expect(invite).not.toHaveBeenCalled(); alert.mockRestore();
 });
});
