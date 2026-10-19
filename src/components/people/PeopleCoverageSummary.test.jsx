import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
const mocks=vi.hoisted(()=>({ user:{id:'u1',active:true,role:'user',permissions:{view_people_capacity:true}}, scope:{id:'s1'}, query:vi.fn() }));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:mocks.user})}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>mocks.scope}));
vi.mock('@/hooks/usePeopleWorkspace',()=>({usePeopleWorkspace:mocks.query}));
import PeopleCoverageSummary from './PeopleCoverageSummary';
beforeEach(()=>{mocks.user={id:'u1',active:true,role:'user',permissions:{view_people_capacity:true}};mocks.scope={id:'s1'};});
describe('botão discreto de cobertura',()=>{
  it('mantém setor, período, células e turnos sem carregar capacidade em segundo plano',()=>{
    render(<MemoryRouter><PeopleCoverageSummary from="2026-10-01" to="2026-10-18" cells={['Corte','Bordo']} shifts={['1º Turno']} /></MemoryRouter>);
    const link=screen.getByRole('link',{name:'Cobertura de pessoas'});
    const url=new URL(link.href);
    expect(url.pathname).toBe('/capacidade-pessoas');
    expect(url.searchParams.get('sector')).toBe('s1');
    expect(url.searchParams.get('from')).toBe('2026-10-01');
    expect(url.searchParams.getAll('cell')).toEqual(['Corte','Bordo']);
    expect(url.searchParams.getAll('shift')).toEqual(['1º Turno']);
    expect(mocks.query).not.toHaveBeenCalled();
    expect(screen.queryByText(/Base incompleta|Consultando escalas/)).toBeNull();
  });
  it('respeita a permissão de acesso da pessoa',()=>{
    mocks.user={...mocks.user,role:'operator',permissions:{view_people_capacity:false}};
    render(<MemoryRouter><PeopleCoverageSummary /></MemoryRouter>);
    expect(screen.queryByRole('link')).toBeNull();
  });
  it('preserva o vínculo do operador ao abrir o painel de pessoas',()=>{
    render(<MemoryRouter><PeopleCoverageSummary operatorId="op1" /></MemoryRouter>);
    const url=new URL(screen.getByRole('link').href);
    expect(url.pathname).toBe('/pessoas-capacidade');expect(url.searchParams.get('operator')).toBe('op1');
  });
});
