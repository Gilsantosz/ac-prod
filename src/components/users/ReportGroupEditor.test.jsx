import { describe,it,expect,vi,beforeEach } from 'vitest';
import { render,screen,waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import ReportGroupEditor from './ReportGroupEditor';
const action=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/telegramReports',()=>({telegramReportAction:action}));
vi.mock('sonner',()=>({toast:{success:vi.fn()}}));
const data={tokenVersion:1,destinations:[],recipients:[{id:'a',name:'Márcia',report_phone:'+5511999999999',email:'a@example.invalid',report_delivery_enabled:true},{id:'b',name:'João',report_phone:'+5511888888888',email:'b@example.invalid',report_delivery_enabled:true},{id:'email-only',name:'Contato sem telefone',email:'email-only@example.invalid',report_delivery_enabled:true}]};
function setup(props={}) {const saved=vi.fn();render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><ReportGroupEditor data={data} onSaved={saved} onCancel={vi.fn()} {...props}/></QueryClientProvider>);return {user:userEvent.setup(),saved};}
describe('bulk group creation',()=>{
  beforeEach(()=>{action.mockReset();});
  it('preserves selections across a phone search and saves each member once',async()=>{
    action.mockResolvedValue({success:true,group:{id:'new-group'}});
    const {user,saved}=setup();
    await user.type(screen.getByLabelText('Nome do grupo'),'Equipe');
    await user.click(screen.getByRole('button',{name:'Selecionar resultados'}));
    await user.type(screen.getByLabelText('Buscar contatos do grupo'),'99999');
    await user.click(screen.getByRole('button',{name:'Selecionar resultados'}));
    expect(screen.getByText('2 contato(s) selecionado(s)')).toBeInTheDocument();
    await user.click(screen.getByRole('button',{name:'Criar grupo',exact:true}));
    await waitFor(()=>expect(saved).toHaveBeenCalledWith({id:'new-group'}));
    expect(action).toHaveBeenCalledWith({action:'save_group',id:undefined,name:'Equipe',description:'',members:[{profile_id:'a'},{profile_id:'b'}]});
  });
  it('keeps the draft and selected members after a failed save',async()=>{
    action.mockRejectedValue(new Error('Falha ao salvar.'));
    const {user,saved}=setup();
    await user.type(screen.getByLabelText('Nome do grupo'),'Equipe');
    await user.click(screen.getByRole('checkbox',{name:'Incluir Márcia no grupo'}));
    await user.click(screen.getByRole('button',{name:'Criar grupo',exact:true}));
    expect(screen.getByRole('alert')).toHaveTextContent('Falha ao salvar.');

    expect(screen.getByLabelText('Nome do grupo')).toHaveValue('Equipe');
    expect(screen.getByRole('checkbox',{name:'Incluir Márcia no grupo'})).toBeChecked();
    expect(saved).not.toHaveBeenCalled();
  });
  it('adds a pasted list without inventing contacts or duplicating selected members',async()=>{
    action.mockResolvedValue({success:true,group:{id:'new-group'}});
    const {user}=setup();
    await user.type(screen.getByLabelText('Nome do grupo'),'Equipe');
    await user.click(screen.getByText('Adicionar lista de celulares',{exact:true}));
    await user.type(screen.getByLabelText('Lista de celulares do grupo'),'11999999999;11999999999;11888888888;11777777777');
    expect(screen.getByText(/Não cadastrados neste setor/)).toBeInTheDocument();
    await user.click(screen.getByRole('button',{name:'Adicionar contatos encontrados'}));
    expect(screen.getByText('2 contato(s) selecionado(s)')).toBeInTheDocument();
    await user.click(screen.getByRole('button',{name:'Criar grupo',exact:true}));
    await waitFor(()=>expect(action).toHaveBeenCalledWith(expect.objectContaining({members:[{profile_id:'a'},{profile_id:'b'}]})));
  });
  it('requires an explicit removal before replacing an unavailable member',async()=>{
    const {user}=setup({group:{id:'existing',name:'Equipe',description:'Descrição preservada'},members:[{id:'ma',profile_id:'a'},{id:'old',profile_id:'revoked',recipient_name_snapshot:'Conta revogada'}]});
    expect(screen.getByRole('button',{name:'Salvar grupo'})).toBeDisabled();
    await user.click(screen.getByRole('button',{name:'Remover do grupo'}));
    expect(screen.getByRole('button',{name:'Salvar grupo'})).toBeEnabled();
    expect(action).not.toHaveBeenCalled();
  });
});
