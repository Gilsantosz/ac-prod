import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, it, expect } from 'vitest';
import PageAccessMatrix, { normalizePagePermissions } from './PageAccessMatrix';
import { canUserViewRoute, canUserEditRoute, getRouteAccess } from '@/config/appRoutes';
import { getRoleDefaultPermissions, SYSTEM_ROLE_OPTIONS } from '@/lib/roleProfiles';
afterEach(cleanup);
describe('permissão própria da Consulta de Lotes e Pedidos', () => {
  it.each(SYSTEM_ROLE_OPTIONS)('inclui a consulta nos padrões de $value, sem permissão de escrita', ({value:role}) => {
    const permissions = getRoleDefaultPermissions(role);
    expect(permissions.view_order_consultation).toBe(true);
    expect(canUserViewRoute({role,permissions}, '/consulta-pedidos')).toBe(true);
    expect(canUserEditRoute({role,permissions}, '/consulta-pedidos')).toBe(false);
    expect(getRouteAccess('/consulta-pedidos').viewPermission).toBe('view_order_consultation');
  });
  it.each(['operator','viewer','supervisor','quality_manager','manager'])('respeita negativa explícita para %s mesmo com Kanban liberado', role => {
    const user = {role,permissions:{...getRoleDefaultPermissions(role),view_traceability:true,view_order_consultation:false}};
    expect(canUserViewRoute(user,'/consulta-pedidos')).toBe(false);
    expect(canUserViewRoute(user,'/rastreabilidade')).toBe(true);
  });
  it('mantém as escolhas legadas e permite consulta sem Kanban', () => {
    for (const allowed of [false,true]) {
      const permissions={view_traceability:allowed};
      expect(normalizePagePermissions(permissions,'viewer').view_order_consultation).toBe(allowed);
      expect(canUserViewRoute({role:'viewer',permissions},'/consulta-pedidos')).toBe(allowed);
    }
    expect(canUserViewRoute({role:'operator',permissions:{view_traceability:false,view_order_consultation:true}},'/consulta-pedidos')).toBe(true);
  });
  it('altera a consulta sem alterar a escolha de Kanban no formulário', () => {
    function Form(){const [p,setP]=useState(getRoleDefaultPermissions('viewer'));return <><PageAccessMatrix role="viewer" permissions={p} onChange={setP}/><output data-testid="value">{JSON.stringify(p)}</output></>;}
    render(<Form/>);
    fireEvent.click(screen.getByRole('button',{name:'Visualizar Consulta de Lotes e Pedidos'}));
    expect(screen.getByRole('button',{name:'Visualizar Consulta de Lotes e Pedidos'})).toHaveAttribute('aria-pressed','false');
    expect(JSON.parse(screen.getByTestId('value').textContent)).toMatchObject({view_traceability:true,view_order_consultation:false});
  });
});
