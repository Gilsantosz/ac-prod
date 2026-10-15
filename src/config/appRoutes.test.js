import { describe, expect, it } from 'vitest';
import {
  activeAppRoutes,
  canUserEditRoute,
  canUserViewRoute,
  getRouteAccess,
  isRouteOnStandby,
  pageAccessCatalog,
} from './appRoutes';
import { normalizePagePermissions } from '@/components/users/PageAccessMatrix';

describe('controle granular de acesso às páginas', () => {
  it.each(['operator', 'viewer', 'supervisor', 'quality_manager', 'manager', 'admin'])('inclui a consulta como página própria no nível %s', role => {
    const access = getRouteAccess('/consulta-pedidos');
    expect(access).toMatchObject({ permission: 'view_order_consultation', viewPermission: 'view_order_consultation', legacyViewPermission: 'view_traceability' });
    expect(pageAccessCatalog).toContainEqual(access);
    const permissions = normalizePagePermissions({}, role);
    expect(permissions.view_order_consultation).toBe(true);
    expect(canUserViewRoute({ role, permissions }, '/consulta-pedidos')).toBe(true);
    expect(canUserEditRoute({ role, permissions }, '/consulta-pedidos')).toBe(false);
  });

  it.each(['operator', 'viewer', 'supervisor', 'quality_manager', 'manager'])('controla consulta e Kanban independentemente para %s', role => {
    const user = { role, permissions: { view_order_consultation: true, view_traceability: false } };
    expect(canUserViewRoute(user, '/consulta-pedidos')).toBe(true);
    expect(canUserViewRoute(user, '/rastreabilidade')).toBe(false);
    const inverse = { role, permissions: { view_order_consultation: false, view_traceability: true } };
    expect(canUserViewRoute(inverse, '/consulta-pedidos')).toBe(false);
    expect(canUserViewRoute(inverse, '/rastreabilidade')).toBe(true);
    expect(normalizePagePermissions(inverse.permissions, role).view_order_consultation).toBe(false);
  });

  it.each([true, false])('preserva o acesso legado %s ao visualizar e salvar um usuário existente', allowed => {
    const user = { role: 'viewer', permissions: { view_traceability: allowed } };
    expect(canUserViewRoute(user, '/consulta-pedidos')).toBe(allowed);
    expect(normalizePagePermissions(user.permissions, user.role).view_order_consultation).toBe(allowed);
  });

  it("não concede finalidade de RH a administradores e preserva autorização explícita por finalidade", () => {
    const admin = { role: "admin", permissions: {} };
    expect(canUserViewRoute(admin, "/pessoas-capacidade")).toBe(true);
    expect(canUserEditRoute(admin, "/pessoas-capacidade")).toBe(false);
    expect(canUserEditRoute(admin, "/capacidade-pessoas")).toBe(false);
    const permissions = normalizePagePermissions({}, "admin");
    expect(permissions.manage_hr_records).not.toBe(true);
    expect(permissions.approve_vacations).not.toBe(true);
    expect(
      canUserEditRoute(
        { ...admin, permissions: { manage_hr_records: true } },
        "/ferias",
      ),
    ).toBe(true);
    expect(
      canUserEditRoute(
        { ...admin, permissions: { manage_people_schedules: true } },
        "/capacidade-pessoas",
      ),
    ).toBe(true);
  });

  it('permite visualizar sem editar quando somente a permissão de consulta está ativa', () => {
    const user = {
      role: 'viewer',
      permissions: {
        view_quality: true,
        manage_quality: false,
      },
    };

    expect(canUserViewRoute(user, '/qualidade')).toBe(true);
    expect(canUserEditRoute(user, '/qualidade')).toBe(false);
  });

  it('mantém as páginas em standby fora da navegação e bloqueia acessos diretos e aliases', () => {
    const standbyPaths = ['/baixa-manual', '/embalagem', '/expedicao'];
    const admin = { role: 'admin', permissions: {} };

    standbyPaths.forEach((path) => {
      expect(isRouteOnStandby(path)).toBe(true);
      expect(canUserViewRoute(admin, path)).toBe(false);
      expect(canUserEditRoute(admin, path)).toBe(false);
      expect(activeAppRoutes.some((route) => route.path === path)).toBe(false);
      expect(pageAccessCatalog.some((route) => route.path === path)).toBe(false);
    });

    expect(isRouteOnStandby('/entrada-manual')).toBe(true);
    expect(isRouteOnStandby('/rastreabilidade/embalagem')).toBe(true);
    expect(isRouteOnStandby('/rastreabilidade/expedicao')).toBe(true);
  });

  it('preserva compatibilidade com a permissão operacional antiga', () => {
    const user = {
      role: 'operator',
      permissions: {
        traceability_collect: true,
      },
    };

    expect(canUserViewRoute(user, '/coleta')).toBe(true);
    expect(canUserEditRoute(user, '/coleta')).toBe(true);
  });

  it('reconhece aliases e subpáginas usando a rota protegida principal', () => {
    expect(getRouteAccess('/coleta-codigo-rfid').path).toBe('/coleta');
    expect(getRouteAccess('/pcp/configuracoes').path).toBe('/pcp');
  });

  it('habilitar edição também habilita visualização da página', () => {
    const permissions = normalizePagePermissions({
      view_users: false,
      manage_users: true,
    }, 'manager');

    expect(permissions.manage_users).toBe(true);
    expect(permissions.view_users).toBe(true);
  });

  it('mantém páginas administrativas restritas a administradores', () => {
    const manager = {
      role: 'manager',
      permissions: {
        view_audit_logs: true,
      },
    };

    expect(canUserViewRoute(manager, '/logs-sistema')).toBe(false);
    expect(canUserViewRoute({ role: 'admin', permissions: {} }, '/logs-sistema')).toBe(true);
  });

  it('mantém Configurações no submenu Administração e exige admin mesmo com permissão explícita', () => {
    const route = activeAppRoutes.find((item) => item.path === '/configuracoes');
    expect(route).toMatchObject({ group: 'admin', label: 'Configurações', permission: 'adminOnly', showInSidebar: true });
    ['operator', 'viewer', 'manager', 'supervisor', 'quality_manager'].forEach((role) => {
      const user = { role, permissions: { manage_system_settings: true } };
      expect(canUserViewRoute(user, '/configuracoes')).toBe(false);
      expect(canUserEditRoute(user, '/configuracoes')).toBe(false);
    });
    expect(canUserViewRoute({ role: 'admin' }, '/configuracoes')).toBe(true);
    expect(canUserEditRoute({ role: 'admin' }, '/configuracoes')).toBe(true);
  });
});


describe('acesso ao dashboard MES', () => {
  it('herda a permissão da central MES no acesso direto', () => {
    expect(getRouteAccess('/alertas-mes/dashboard').path).toBe('/alertas-mes');
    expect(canUserViewRoute({ role: 'viewer', permissions: { view_mes_alerts: false } }, '/alertas-mes/dashboard')).toBe(false);
    expect(canUserViewRoute({ role: 'viewer', permissions: { view_mes_alerts: true } }, '/alertas-mes/dashboard')).toBe(true);
  });
});
