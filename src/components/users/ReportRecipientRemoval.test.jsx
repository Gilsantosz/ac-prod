import { describe,it,expect,vi } from 'vitest';
import {render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Removal from './ReportRecipientRemoval';
vi.mock('sonner',()=>({toast:{success:vi.fn()}}));
describe('recipient removal without deleting the system account',()=>{
 it('requires confirmation and Cancel performs no write',async()=>{
  const user=userEvent.setup(),action=vi.fn();render(<Removal recipient={{id:'person',name:'Synthetic Person'}} action={action}/>);
  await user.click(screen.getByRole('button',{name:'Excluir contato Synthetic Person'}));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('histórico de entregas e a conta do LeoFlow serão preservados');
  await user.click(screen.getByRole('button',{name:'Cancelar'}));expect(action).not.toHaveBeenCalled();
 });
 it.each(['contact','profile'])('removes only the chosen %s after a confirmed response',async kind=>{
  const user=userEvent.setup(),onRemoved=vi.fn(),action=vi.fn(async(_body,after)=>after({success:true}));
  render(<Removal recipient={{id:'chosen',name:'Synthetic Person',kind}} action={action} onRemoved={onRemoved}/>);
  await user.click(screen.getByRole('button',{name:'Excluir contato Synthetic Person'}));
  await user.click(screen.getByRole('button',{name:'Confirmar exclusão do contato'}));
  expect(action).toHaveBeenCalledWith({action:'delete_contact',confirmed:true,...(kind==='contact'?{contactId:'chosen'}:{profileId:'chosen'})},expect.any(Function));
  await waitFor(()=>expect(onRemoved).toHaveBeenCalledOnce());
 });
});
