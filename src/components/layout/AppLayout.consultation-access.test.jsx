import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import AppLayout from './AppLayout';
import ProtectedRoute from '@/components/ProtectedRoute';
const state=vi.hoisted(()=>({user:null}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:state.user,isAuthenticated:true,authChecked:true,isLoadingAuth:false,checkUserAuth:vi.fn(),logout:vi.fn()})}));
vi.mock('@/components/sectors/SectorWorkspace',()=>({SectorSwitcher:()=>null}));
vi.mock('@/components/layout/NotificationCenter',()=>({default:()=>null}));
vi.mock('@/components/assistant/LeoAssistantChat',()=>({default:()=>null}));
function app(entry='/'){return render(<MemoryRouter initialEntries={[entry]}><Routes><Route element={<ProtectedRoute/>}><Route element={<AppLayout/>}><Route path="/" element={<p>Painel</p>}/><Route path="/consulta-pedidos" element={<p>Conteúdo da consulta</p>}/></Route></Route></Routes></MemoryRouter>);}
beforeEach(()=>{vi.stubGlobal('matchMedia',vi.fn(()=>({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()})));});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
describe('consulta no menu e no acesso direto',()=>{
 it('oculta o menu e impede carregar a página com negativa explícita',()=>{
  state.user={role:'viewer',permissions:{view_dashboards:true,view_traceability:true,view_order_consultation:false}};
  const first=app();expect(screen.queryByRole('link',{name:'Consulta de Lotes e Pedidos'})).toBeNull();first.unmount();
  app('/consulta-pedidos');expect(screen.getByText('Acesso Restrito')).toBeInTheDocument();
  expect(screen.queryByText('Conteúdo da consulta')).toBeNull();expect(screen.getByText(/Permissão requerida: Visualizar Consulta de Lotes e Pedidos/)).toBeInTheDocument();
 });
 it('permite o menu e a rota com consulta liberada e Kanban bloqueado',()=>{
  state.user={role:'operator',permissions:{view_dashboards:true,view_traceability:false,view_order_consultation:true}};
  app('/consulta-pedidos');expect(screen.getByRole('link',{name:'Consulta de Lotes e Pedidos'})).toBeInTheDocument();
  expect(screen.queryByRole('link',{name:'Kanban'})).toBeNull();expect(screen.getByText('Conteúdo da consulta')).toBeInTheDocument();
 });
});
