import {describe,it,expect,vi} from 'vitest';
import {render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const action=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/telegramReports',()=>({telegramReportAction:action}));
vi.mock('@/hooks/useCells',()=>({useCells:()=>({activeCells:[{id:'cut',name:'Corte'},{id:'pack',name:'Embalagem'}]})}));
vi.mock('@/hooks/useReportContacts',()=>({useReportContacts:()=>({data:{contacts:[{id:'contact',name:'Synthetic contact',report_phone:'+551199998888',managed_cells:['Corte']}]}})}));
import Controls from './WhatsAppReportControls';
describe('WhatsApp channel without pretending that a mobile app is an API connection',()=>{
 it('states the missing business connection and previews only the recipient scope without sending',async()=>{
  action.mockResolvedValue({success:true,text:'PRODUÇÃO POSITIVA 12 chapas',hasProduction:true});
  const user=userEvent.setup();render(<Controls/>);
  expect(screen.getByText('Automação aguardando conexão empresarial')).toBeVisible();
  expect(screen.queryByRole('button',{name:'Ativar envio automático'})).toBeNull();
  await user.selectOptions(screen.getByLabelText('Contato do WhatsApp'),'contact');
  await user.click(screen.getByRole('button',{name:'Conferir relatório'}));
  await waitFor(()=>expect(action).toHaveBeenCalledOnce());
  expect(action).toHaveBeenCalledWith(expect.objectContaining({action:'preview_message',contactId:'contact',cells:['Corte']}));
  expect(await screen.findByText('PRODUÇÃO POSITIVA 12 chapas')).toBeVisible();
  expect(screen.getByRole('link',{name:'Abrir WhatsApp para conferir'})).toHaveAttribute('href',expect.stringContaining('https://wa.me/551199998888?text='));
 });
});
