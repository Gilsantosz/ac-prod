import { lazy, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, Link, Outlet, useNavigate } from 'react-router-dom';
import RoutePageBoundary from './RoutePageBoundary';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function Shell() {
  const [value,setValue] = useState('');
  return <><nav><Link to="/slow">Abrir página lenta</Link><Link to="/fast">Abrir outra página</Link></nav>
    <input aria-label="Controle do menu" value={value} onChange={e=>setValue(e.target.value)} /><Outlet /></>;
}
function renderRoutes(content) {
  return render(<MemoryRouter initialEntries={['/slow']}><Routes><Route element={<Shell />}>
    <Route path="/slow" element={<RoutePageBoundary>{content}</RoutePageBoundary>} />
    <Route path="/fast" element={<RoutePageBoundary><h1>Outra página pronta</h1></RoutePageBoundary>} />
  </Route></Routes></MemoryRouter>);
}
describe('carregamento das páginas sem bloquear a navegação', () => {
  it('mantém menu e controles ativos e permite sair de um módulo ainda pendente', async () => {
    let finish;
    const Pending = lazy(() => new Promise(resolve => { finish=resolve; }));
    renderRoutes(<Pending />);
    expect(screen.getByRole('status')).toHaveTextContent('Carregando página');
    const user=userEvent.setup();
    await user.type(screen.getByLabelText('Controle do menu'),'operacional');
    await user.click(screen.getByRole('link',{name:'Abrir outra página'}));
    expect(await screen.findByRole('heading',{name:'Outra página pronta'})).toBeInTheDocument();
    expect(screen.getByLabelText('Controle do menu')).toHaveValue('operacional');
    await act(async()=>finish({default:()=> <h1>Resultado tardio da página anterior</h1>}));
    expect(screen.queryByText('Resultado tardio da página anterior')).not.toBeInTheDocument();
  });
  it('retém o estado da página quando somente os parâmetros da consulta mudam', async () => {
    function FilterPage() {
      const navigate=useNavigate(); const [value,setValue]=useState('');
      return <><input aria-label="Peças selecionadas" value={value} onChange={e=>setValue(e.target.value)} />
        <button onClick={()=>navigate('/slow?filter=regua')}>Alterar filtro</button></>;
    }
    renderRoutes(<FilterPage />); const user=userEvent.setup();
    await user.type(screen.getByLabelText('Peças selecionadas'),'10093116');
    await user.click(screen.getByRole('button',{name:'Alterar filtro'}));
    expect(screen.getByLabelText('Peças selecionadas')).toHaveValue('10093116');
  });
  it('isola uma falha de módulo e mantém o menu utilizável para abrir outra página', async () => {
    vi.spyOn(console,'error').mockImplementation(()=>{});
    const Failed=lazy(()=>Promise.reject(new Error('Failed to fetch dynamically imported module')));
    renderRoutes(<Failed />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar esta página');
    expect(screen.getByRole('button',{name:'Recarregar página'})).toBeEnabled();
    await userEvent.setup().click(screen.getByRole('link',{name:'Abrir outra página'}));
    expect(await screen.findByRole('heading',{name:'Outra página pronta'})).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
