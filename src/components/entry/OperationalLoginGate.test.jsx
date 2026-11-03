import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import OperationalLoginGate from './OperationalLoginGate';

const auth=vi.hoisted(()=>({session:null}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:{name:'Conta de teste'}})}));
vi.mock('@/hooks/useOperatorSession',()=>({useOperatorSession:()=>({isLoggedIn:Boolean(auth.session),session:auth.session,login:vi.fn()})}));
afterEach(cleanup);
describe('Identificação do Apontamento MES',()=>{
  it.each([null,{purpose:'replacement'}])('não monta o posto sem sessão da finalidade de produção',session=>{
    auth.session=session;
    const Protected=vi.fn(()=> <span>Dados operacionais</span>);
    render(<OperationalLoginGate pageTitle="Apontamento MES" eyebrow="Produção" requireConfirmedPurpose><Protected/></OperationalLoginGate>);
    expect(Protected).not.toHaveBeenCalled();
    expect(screen.getByRole('heading',{name:'Apontamento MES'})).toBeVisible();
    expect(screen.getByRole('button',{name:'Entrar na Produção'})).toBeDisabled();
  });
  it('abre o posto somente depois da identificação apropriada',()=>{
    auth.session={purpose:'production'};
    render(<OperationalLoginGate requireConfirmedPurpose><span>Dados operacionais</span></OperationalLoginGate>);
    expect(screen.getByText('Dados operacionais')).toBeVisible();
    expect(screen.queryByLabelText('Matrícula')).not.toBeInTheDocument();
  });
});
