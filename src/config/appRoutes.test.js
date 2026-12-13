import { describe, expect, it } from 'vitest';
import {
  activeAppRoutes,
  canUserEditRoute,
  canUserViewRoute,
  getAvailableLandingPages,
  getDefaultLandingPage,
  getDefaultPermissions,
  getRouteAccess,
  isRouteOnStandby,
  pageAccessCatalog,
  routeAccessCatalog,
  hasUserPermission,
  STANDBY_PAGE_PATHS,
} from './appRoutes';
import { normalizePagePermissions } from '@/components/users/PageAccessMatrix';

describe('controle granular de acesso às páginas', () => {
  it.each(['operator','viewer','supervisor','quality_manager','manager'])('respeita negativas explícitas em todas as páginas e ações para %s', role => {
    for (const page of pageAccessCatalog) {
      if (page.adminOnly) continue;
      const user = { role, permissions: { view_dashboards: true, view_oee: false, view_traceability: true, view_reports: true, ai_operations: true, manage_automations: true,
        ...(page.editPermission ? { [page.editPermission]: true } : {}), [page.viewPermission]: false } };
      expect(canUserViewRoute(user,page.path),page.path).toBe(false);
      expect(canUserEditRoute(user,page.path),page.path).toBe(false);
      if (page.editPermission) {
        const readOnly = { role, permissions: { [page.viewPermission]: true, [page.editPermission]: false } };
        expect(canUserEditRoute(readOnly,page.path),page.path).toBe(false);
      }
    }
    for (const permission of ['manage_users','manage_operators','manage_quality','approve_replacements','manage_replacements','schedule_reports']) {
      expect(hasUserPermission({role,permissions:{[permission]:false}},permission),permission).toBe(false);
    }
  });

  it.each([['/quiosque','view_dashboards'],['/painel','view_dashboards'],['/analise-tendencia','view_reports'],['/analise-paradas','view_occurrences'],['/metas','view_cells'],['/celulas','view_cells'],['/backups','view_backups'],['/reposicao/posto','view_replacements']])('protege o caminho alternativo %s', (path,permission) => {
    expect(getRouteAccess(path).viewPermission).toBe(permission);
    expect(canUserViewRoute({role:'operator',permissions:{[permission]:false}},path)).toBe(false);
  });

  it('não libera páginas para usuário ausente ou inativo', () => {
    expect(canUserViewRoute(null,'/')).toBe(false);
    expect(canUserViewRoute({role:'admin',active:false},'/gamificacao')).toBe(false);
  });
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
    expect(canUserEditRoute(admin, "/capacidade-turno")).toBe(false);
    // O endereço antigo "Capacidade e cobertura" segue as regras da página Capacidade.
    expect(getRouteAccess("/capacidade-pessoas")).toMatchObject({ path: "/capacidade-turno", viewPermission: "view_people_capacity" });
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
        "/calendario-pessoas",
      ),
    ).toBe(true);
    expect(
      canUserEditRoute(
        { ...admin, permissions: { manage_people_configuration: true } },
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

  it('mantém o histórico de importações e o relatório manual disponíveis', () => {
    expect(STANDBY_PAGE_PATHS).toEqual(['/baixa-manual', '/embalagem', '/expedicao']);
    for (const path of ['/pcp/historico', '/relatorio-producao-manual']) {
      expect(isRouteOnStandby(path)).toBe(false);
      expect(activeAppRoutes.some(route => route.path === path)).toBe(true);
      expect(pageAccessCatalog.some(route => route.path === path)).toBe(true);
    }
    expect(isRouteOnStandby('/integracoes/promob/historico')).toBe(false);
  });

  it.each([['/embalagem', 'view_packaging'], ['/expedicao', 'view_shipping']])('oculta %s e seu alias mesmo com a permissão de consulta', (path, permission) => {
    const reader = { role: 'viewer', permissions: { [permission]: true } };
    for (const route of [path, `/rastreabilidade${path}`]) {
      expect(getRouteAccess(route).path).toBe(path);
      expect(isRouteOnStandby(route)).toBe(true);
      expect(canUserViewRoute(reader, route)).toBe(false);
      expect(canUserViewRoute({ role: 'admin' }, route)).toBe(false);
      expect(canUserEditRoute({ role: 'admin' }, route)).toBe(false);
      expect(getDefaultLandingPage({ role: 'admin', default_page: route })).toBe('/');
    }
    expect(activeAppRoutes.some(route => route.path === path)).toBe(false);
    expect(pageAccessCatalog.some(route => route.path === path)).toBe(false);
  });

  it('ativa as páginas do segundo bloco sem ampliar permissões de leitura ou escrita', () => {
    const pages = [
      ['/pcp/historico', 'view_pcp', 'manage_pcp'],
      ['/relatorio-producao-manual', 'view_daily_summary', 'send_reports'],
    ];
    for (const [path, view, edit] of pages) {
      expect(activeAppRoutes.find(route => route.path === path)?.showInSidebar).toBe(path !== '/pcp/historico');
      expect(pageAccessCatalog.some(route => route.path === path)).toBe(true);
      expect(isRouteOnStandby(path)).toBe(false);
      expect(canUserViewRoute({ role: 'viewer', permissions: { [view]: false, [edit]: true } }, path)).toBe(false);
      expect(canUserViewRoute({ role: 'viewer', permissions: { [view]: true, [edit]: false } }, path)).toBe(true);
      expect(canUserEditRoute({ role: 'viewer', permissions: { [view]: true, [edit]: false } }, path)).toBe(false);
    }
    expect(getRouteAccess('/integracoes/promob/historico').path).toBe('/pcp/historico');
    expect(getRouteAccess('/entrada-manual').path).toBe('/baixa-manual');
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

  it('mantém Configurações na Administração e reserva as alterações administrativas ao admin', () => {
    const route = activeAppRoutes.find((item) => item.path === '/configuracoes');
    expect(route).toMatchObject({ group: 'admin', label: 'Configurações', permission: 'adminOnly', showInSidebar: true });
    ['operator', 'viewer', 'manager', 'supervisor', 'quality_manager'].forEach((role) => {
      const user = { role, permissions: { manage_system_settings: true, view_integrity_logs:false } };
      expect(canUserViewRoute(user, '/configuracoes')).toBe(false);
      expect(canUserEditRoute(user, '/configuracoes')).toBe(false);
    });
    expect(canUserViewRoute({ role: 'admin' }, '/configuracoes')).toBe(true);
    expect(canUserEditRoute({ role: 'admin' }, '/configuracoes')).toBe(true);
  });
  it('preserva a leitura de integridade dentro das Configurações sem conceder acesso administrativo',()=>{
    for(const role of ['manager','supervisor','viewer']){
      const user={role,permissions:{view_integrity_logs:true,view_audit_logs:true,view_backups:true}};
      expect(canUserViewRoute(user,'/configuracoes')).toBe(true);
      expect(canUserViewRoute(user,'/logs-integridade')).toBe(true);
      expect(canUserViewRoute(user,'/logs-sistema')).toBe(false);
      expect(canUserViewRoute(user,'/downloads-backups')).toBe(false);
      expect(canUserEditRoute(user,'/configuracoes')).toBe(false);
    }
    expect(canUserViewRoute({role:'supervisor',active:false},'/configuracoes')).toBe(false);
  });
  it('reúne os três destinos nas abas de Configurações e preserva suas permissões',()=>{
    for(const path of ['/logs-sistema','/downloads-backups','/logs-integridade']){
      expect(activeAppRoutes.find(page=>page.path===path)).toMatchObject({showInSidebar:false,showInDashboardHub:false,settingsTab:expect.any(String)});
      expect(pageAccessCatalog.some(page=>page.path===path)).toBe(true);
    }
  });
});


describe('acesso ao dashboard MES', () => {
  it('herda a permissão da central MES no acesso direto', () => {
    expect(getRouteAccess('/alertas-mes/dashboard').path).toBe('/alertas-mes/dashboard');
    expect(activeAppRoutes.find(route => route.path === '/alertas-mes/dashboard')).toMatchObject({
      label: 'Dashboard MES', permission: 'view_mes_alerts', showInSidebar: false, showInDashboardHub: false,
    });
    expect(canUserViewRoute({ role: 'viewer', permissions: { view_mes_alerts: false } }, '/alertas-mes/dashboard')).toBe(false);
    expect(canUserViewRoute({ role: 'viewer', permissions: { view_mes_alerts: true } }, '/alertas-mes/dashboard')).toBe(true);
  });
});

it.each(['operator','viewer','supervisor','quality_manager','manager'])('keeps mobile and desktop consultation equally scoped for %s',role=>{
 for(const allowed of [false,true]){
  const legacy={view_traceability:allowed,manage_lot_integrity:false};
  const normalized=normalizePagePermissions(legacy,role);
  expect(normalized.view_order_consultation).toBe(allowed);
  for(const permissions of [legacy,normalized])for(const route of ['/consulta-pedidos','/consulta-mobile','/etiquetas-salvas'])expect(canUserViewRoute({role,permissions},route)).toBe(allowed);
 }
 expect(canUserViewRoute({role,permissions:{view_traceability:true,view_order_consultation:false}},'/consulta-mobile')).toBe(false);
});


describe('seções integradas e baixa manual retirada', () => {
  it('oferece o Controle Estatístico a quem tem acesso apenas ao OEE, sem liberar Qualidade', () => {
    const reader = { role: 'viewer', permissions: { view_oee: true, view_quality: false, manage_quality: true } };
    expect(canUserViewRoute(reader, '/qualidade/controle-estatistico')).toBe(true);
    expect(canUserEditRoute(reader, '/qualidade/controle-estatistico')).toBe(false);
    expect(canUserViewRoute(reader, '/qualidade/controle-estatistico/oee')).toBe(true);
    expect(canUserViewRoute(reader, '/qualidade')).toBe(false);
    expect(canUserViewRoute(reader, '/qualidade/nao-conformidades')).toBe(false);
    expect(canUserViewRoute({ role: 'viewer', permissions: { view_quality: true, view_oee: false } }, '/oee')).toBe(false);
  });

  it.each(['/baixa-manual', '/entrada-manual', '/lancamento-manual', '/pcp/manual'])('retira %s do acesso público do produto', path => {
    expect(isRouteOnStandby(path)).toBe(true);
    expect(canUserViewRoute({ role: 'admin' }, path)).toBe(false);
    expect(activeAppRoutes.some(route => route.path === path)).toBe(false);
  });
});

const permissions = new Set(Object.keys(getDefaultPermissions('operator')));
routeAccessCatalog.forEach((page) => {
  if (page.viewPermission) permissions.add(page.viewPermission);
});
const noPagePermissions = Object.fromEntries([...permissions].map((permission) => [permission, false]));
const operator = (allowed = {}, default_page) => ({
  role: 'operator',
  permissions: { ...noPagePermissions, ...allowed },
  default_page,
});

describe('post-login landing page', () => {
  it('opens the selected available page while keeping Painéis accessible', () => {
    const user = operator({ view_dashboards: true, view_order_consultation: true }, '/consulta-mobile');
    expect(getDefaultLandingPage(user)).toBe('/consulta-mobile');
    expect(canUserViewRoute(user, '/')).toBe(true);
  });

  it('opens the sole permitted page when the stored preference was revoked', () => {
    const user = operator({ view_reports: true }, '/consulta-mobile');
    expect(getAvailableLandingPages(user).map(({ path }) => path)).toEqual(['/relatorios']);
    expect(getDefaultLandingPage(user)).toBe('/relatorios');
  });

  it('keeps existing dashboard defaults and rejects unregistered preferences', () => {
    expect(getDefaultLandingPage({ role: 'admin' })).toBe('/');
    const user = operator({ view_reports: true }, '//external.invalid');
    expect(getDefaultLandingPage(user)).toBe('/relatorios');
    expect(getDefaultLandingPage(operator())).toBeNull();
  });
});
