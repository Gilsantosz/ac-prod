import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AppLayout from './AppLayout';
import ProtectedRoute from '@/components/ProtectedRoute';
import { pageAccessCatalog, routeGroups } from '@/config/appRoutes';
const state=vi.hoisted(()=>({user:null}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:state.user,isAuthenticated:true,authChecked:true,isLoadingAuth:false,checkUserAuth:vi.fn(),logout:vi.fn()})}));
vi.mock('@/components/sectors/SectorWorkspace',()=>({SectorSwitcher:()=>null}));
vi.mock('@/components/layout/NotificationCenter',()=>({default:()=>null}));
vi.mock('@/components/assistant/LeoAssistantChat',()=>({default:()=>null}));
function app(entry='/'){return render(<MemoryRouter initialEntries={[entry]}><Routes><Route element={<ProtectedRoute/>}><Route element={<AppLayout/>}><Route path="/" element={<p>Painel</p>}/><Route path="/consulta-pedidos" element={<p>Conteúdo da consulta</p>}/></Route></Route></Routes></MemoryRouter>);}
function expandGroup(group) {
 fireEvent.mouseEnter(screen.getByRole('complementary',{name:'Navegação principal'}));
 const button=screen.queryByRole('button',{name:routeGroups[group],exact:true});
 if(button?.getAttribute('aria-expanded')==='false')fireEvent.click(button);
}
beforeEach(()=>{vi.stubGlobal('matchMedia',vi.fn(()=>({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()})));});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe('consulta no menu e no acesso direto',()=>{
 it('oculta todas as páginas desmarcadas mesmo com Painéis e permissões legadas liberadas',()=>{
  const permissions=Object.fromEntries(pageAccessCatalog.flatMap(page=>[[page.viewPermission,false],...(page.editPermission?[[page.editPermission,false]]:[])]));permissions.view_dashboards=true;
  state.user={role:'operator',permissions};
  app();
  expect(screen.getByRole('link',{name:'Painéis',exact:true})).toBeInTheDocument();
  for(const page of pageAccessCatalog.filter(page=>page.path!=='/')) expect(screen.queryByRole('link',{name:page.label,exact:true}),page.path).toBeNull();
 });
 it.each(['/gamificacao','/oee','/resumo-diario','/ia-operacional','/pessoas-capacidade','/envio-relatorios'])('bloqueia menu e acesso direto a %s com negativa explícita',path=>{
  const permissions=Object.fromEntries(pageAccessCatalog.flatMap(page=>[[page.viewPermission,true],...(page.editPermission?[[page.editPermission,true]]:[])]));
  const page=pageAccessCatalog.find(page=>page.path===path);permissions[page.viewPermission]=false;
  state.user={role:'manager',permissions};
  const first=app();expandGroup(page.group);expect(screen.queryByRole('link',{name:page.label,exact:true})).toBeNull();first.unmount();
  render(<MemoryRouter initialEntries={[path]}><Routes><Route element={<ProtectedRoute/>}><Route element={<AppLayout/>}><Route path={path} element={<p>Conteúdo proibido</p>}/></Route></Route></Routes></MemoryRouter>);
  expect(screen.getByText('Acesso Restrito')).toBeInTheDocument();expect(screen.queryByText('Conteúdo proibido')).toBeNull();
 });
 it('oculta o menu e impede carregar a página com negativa explícita',()=>{
  state.user={role:'viewer',permissions:{view_dashboards:true,view_traceability:true,view_order_consultation:false}};
  const first=app();expandGroup('consultation');expect(screen.queryByRole('link',{name:'Consulta de Lotes e Pedidos'})).toBeNull();first.unmount();
  app('/consulta-pedidos');expect(screen.getByText('Acesso Restrito')).toBeInTheDocument();
  expect(screen.queryByText('Conteúdo da consulta')).toBeNull();expect(screen.getByText(/Permissão requerida: Visualizar Consulta de Lotes e Pedidos/)).toBeInTheDocument();
 });
 it('permite o menu e a rota com consulta liberada e Kanban bloqueado',()=>{
  state.user={role:'operator',permissions:{view_dashboards:true,view_traceability:false,view_order_consultation:true}};
  app('/consulta-pedidos');expect(screen.getByRole('link',{name:'Consulta de Lotes e Pedidos'})).toBeInTheDocument();
  expect(screen.queryByRole('link',{name:'Kanban'})).toBeNull();expect(screen.getByText('Conteúdo da consulta')).toBeInTheDocument();
 });
});
