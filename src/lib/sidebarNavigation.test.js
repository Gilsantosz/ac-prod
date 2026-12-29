import { describe, expect, it, vi } from 'vitest';
import { activeAppRoutes, canUserViewRoute, getRouteAccess } from '@/config/appRoutes';
import {
  activeSidebarPath, buildSidebarGroups, parseSidebarPreferences, readSidebarPreferences,
  sidebarPreferenceKey, writeSidebarPreferences,
} from './sidebarNavigation.mjs';

const admin = { id: 'admin-1', role: 'admin', permissions: {} };
const pages = {
  operation: ['/', '/coleta', '/entrada', '/rastreabilidade', '/pcp', '/marcenaria', '/carregamento', '/alertas-mes', '/reposicao', '/reposicao/posto'],
  consultation: ['/consulta-pedidos', '/consulta-mobile', '/etiquetas-salvas', '/integridade-lote'],
  management: ['/central-turno', '/resumo-diario', '/relatorio-producao-manual', '/relatorios', '/ocorrencias', '/qualidade', '/ia-operacional', '/relatorio-operacional', '/gamificacao'],
  people: ['/pessoas-capacidade', '/pessoas-analise', '/operadores', '/ferias', '/calendario-pessoas', '/ausencias', '/capacidade-turno'],
  admin: ['/setores', '/usuarios', '/envio-relatorios', '/configuracoes'],
};
const allItems = groups => groups.flatMap(group => group.items);

describe('organização e busca do menu lateral', () => {
  it('apresenta as páginas autorizadas nos cinco grupos e na ordem de uso aprovada', () => {
    const groups = buildSidebarGroups(admin);
    expect(groups.map(group => group.label)).toEqual(['Operação', 'Consultas', 'Gestão', 'Pessoas e capacidade', 'Administração']);
    expect(Object.fromEntries(groups.map(group => [group.key, group.items.map(item => item.path)]))).toEqual(pages);
    expect(new Set(allItems(groups).map(item => item.path)).size).toBe(allItems(groups).length);
    expect(allItems(groups).map(item => item.path).sort()).toEqual(activeAppRoutes.filter(item => item.showInSidebar).map(item => item.path).sort());
    expect(groups.find(group => group.key === 'consultation').items.map(item => item.sidebarLabel)).toEqual([
      'Lotes e pedidos', 'Consulta pelo celular', 'Etiquetas salvas', 'Integridade do lote',
    ]);
    expect(groups.find(group => group.key === 'people').items.find(item => item.path === '/capacidade-turno').sidebarLabel).toBe('Capacidade e metas');
    expect(groups.find(group => group.key === 'management').items[0].sidebarLabel).toBe('Central do turno');
  });

  it('pesquisa sem acentos e combina palavras, rótulos completos, grupos e aliases', () => {
    expect(allItems(buildSidebarGroups(admin, 'celulas maquinas metas')).map(item => item.path)).toEqual(['/capacidade-turno']);
    expect(allItems(buildSidebarGroups(admin, 'CONSULTAS')).map(item => item.path)).toEqual(pages.consultation);
    expect(allItems(buildSidebarGroups(admin, 'consulta lotes pedidos')).map(item => item.path)).toEqual(['/consulta-pedidos']);
    expect(allItems(buildSidebarGroups(admin, '/coleta-rastreabilidade')).map(item => item.path)).toContain('/coleta');
    expect(buildSidebarGroups(admin, 'nenhuma pagina com este nome')).toEqual([]);
    expect(buildSidebarGroups(admin, '  ')).toEqual(buildSidebarGroups(admin));
  });

  it('células e metas fica dentro da Capacidade; quem só tem a permissão de células continua com a página própria', () => {
    const cellsOnly = { id: 'c1', role: 'viewer', permissions: { view_cells: true, view_people_capacity: false, view_dashboards: false } };
    const both = { id: 'c2', role: 'viewer', permissions: { view_cells: true, view_people_capacity: true } };
    const paths = user => allItems(buildSidebarGroups(user)).map(item => item.path);
    expect(paths(cellsOnly)).toContain('/celulas-metas');
    expect(paths(cellsOnly)).not.toContain('/capacidade-turno');
    expect(paths(both)).toContain('/capacidade-turno');
    expect(paths(both)).not.toContain('/celulas-metas');
    expect(activeSidebarPath('/celulas-metas')).toBe('/capacidade-turno');
  });

  it('aplica a autorização antes de pesquisar e nunca revela uma página negada', () => {
    const user = { id: 'operator-1', role: 'operator', permissions: {
      view_traceability: true, view_order_consultation: false, view_operators: false,
      view_people_capacity: false, view_mes_alerts: false, view_integrity_logs: false,
    } };
    for (const query of ['', 'consulta', 'celular', 'etiquetas', 'operadores', 'pessoas', 'alertas']) {
      const items = allItems(buildSidebarGroups(user, query));
      expect(items.every(item => canUserViewRoute(user, item.path))).toBe(true);
      expect(items.some(item => ['/consulta-pedidos', '/consulta-mobile', '/etiquetas-salvas', '/operadores', '/pessoas-capacidade', '/alertas-mes'].includes(item.path))).toBe(false);
    }
    expect(buildSidebarGroups(null)).toEqual([]);
    expect(buildSidebarGroups({ ...admin, active: false })).toEqual([]);
  });

  it('mantém o histórico dentro do PCP e seus links diretos sem criar um segundo item no menu', () => {
    const reader = { role: 'viewer', permissions: { view_pcp: true, manage_pcp: false } };
    const paths = allItems(buildSidebarGroups(reader)).map(item => item.path);
    expect(paths).toContain('/pcp');
    expect(paths).not.toContain('/pcp/historico');
    expect(allItems(buildSidebarGroups(admin, 'histórico de importações'))).toEqual([]);
    for (const path of ['/pcp/historico', '/integracoes/promob/historico']) {
      expect(canUserViewRoute(reader, path)).toBe(true);
      expect(canUserViewRoute({ ...reader, permissions: { view_pcp: false } }, path)).toBe(false);
      expect(getRouteAccess(path).path).toBe('/pcp/historico');
      expect(activeSidebarPath(path)).toBe('/pcp');
    }
  });

  it('mostra o Controle Estatístico somente dentro da Qualidade, sem duplicá-lo no menu Gestão', () => {
    const management = buildSidebarGroups(admin).find(group => group.key === 'management');
    expect(management.items.map(item => item.path)).not.toContain('/qualidade/controle-estatistico');
    expect(allItems(buildSidebarGroups(admin, 'controle estatistico')).map(item => item.path)).toEqual([]);
    expect(allItems(buildSidebarGroups(admin)).some(item => item.sidebarSlot)).toBe(false);
  });

  it('mantém um caminho no menu para quem consulta apenas o OEE, no lugar da Qualidade', () => {
    const reader = { id: 'oee-reader', role: 'viewer', permissions: { view_oee: true, view_quality: false } };
    const management = buildSidebarGroups(reader).find(group => group.key === 'management');
    const fallback = management.items.find(item => item.sidebarSlot === '/qualidade');
    expect(fallback).toMatchObject({ path: '/qualidade/controle-estatistico', label: 'Controle Estatístico' });
    expect(management.items.some(item => item.path === '/qualidade')).toBe(false);
    expect(activeSidebarPath('/qualidade/controle-estatistico/oee')).toBe(fallback.sidebarSlot);
    const blocked = { id: 'none', role: 'viewer', permissions: { view_oee: false, view_quality: false } };
    expect(allItems(buildSidebarGroups(blocked)).some(item => item.path.startsWith('/qualidade'))).toBe(false);
  });

  it('move Operadores para Pessoas sem exigir a permissão de pessoas ou concedê-la', () => {
    const user = { id: 'operator-view', role: 'operator', permissions: { view_operators: true, view_people_capacity: false } };
    const people = buildSidebarGroups(user).find(group => group.key === 'people');
    expect(people.items.map(item => item.path)).toEqual(['/operadores']);
    expect(people.items[0].viewPermission || people.items[0].permission).not.toBe('view_people_capacity');
  });

  it('preserva o acesso restrito ao hub de Configurações para quem consulta integridade', () => {
    const user = { id: 'audit-view', role: 'operator', permissions: {
      view_integrity_logs: true, manage_system_settings: false, view_cells: false,
      view_users: false, schedule_reports: false,
    } };
    const group = buildSidebarGroups(user, 'administracao').find(item => item.key === 'admin');
    expect(group.items.map(item => item.path)).toEqual(['/configuracoes']);
    expect(allItems(buildSidebarGroups(user)).some(item => ['/logs-sistema', '/downloads-backups'].includes(item.path))).toBe(false);
    expect(allItems(buildSidebarGroups(user)).some(item => item.path === '/logs-integridade')).toBe(false);
  });
});

describe('página selecionada e subrotas do menu', () => {
  it.each([
    ['/', '/'], ['/painel', '/'], ['/pcp/importar', '/pcp'], ['/pcp/ordens', '/pcp'],
    ['/integracoes/promob', '/pcp'], ['/rotas-produtivas', '/pcp'],
    ['/rastreabilidade/marcenaria', '/marcenaria'], ['/rastreabilidade/alertas', '/alertas-mes'],
    ['/alertas-mes/dashboard', '/alertas-mes'], ['/reposicao/posto', '/reposicao/posto'],
    ['/oee', '/qualidade'], ['/qualidade/controle-estatistico/oee', '/qualidade'],
    ['/qualidade/controle-estatistico', '/qualidade'], ['/qualidade/nao-conformidades', '/qualidade'],
    ['/acompanhamento-lotes', '/integridade-lote'],
    ['/pcp/historico', '/pcp'], ['/integracoes/promob/historico', '/pcp'],
    ['/relatorio-producao-manual', '/relatorio-producao-manual'], ['/entrada-manual', null],
    ['/coleta-rastreabilidade', '/coleta'], ['/logs-sistema', '/configuracoes'],
    ['/logs-integridade', '/configuracoes'], ['/downloads-backups', '/configuracoes'],
    ['/automacoes', '/configuracoes'], ['/configuracoes?tab=system-logs', '/configuracoes'],
    ['/consulta-pedidos/', '/consulta-pedidos'], ['/rota-inexistente', null],
    ['/embalagem', null], ['/expedicao', null],
    ['/rastreabilidade/embalagem', null], ['/rastreabilidade/expedicao', null],
  ])('destaca %s em %s sem confundir o prefixo da página inicial', (path, expected) => {
    expect(activeSidebarPath(path)).toBe(expected);
  });
});

describe('preferências locais dos grupos por usuário', () => {
  it('aceita apenas os cinco identificadores e valores booleanos', () => {
    expect(parseSidebarPreferences(JSON.stringify({ operation: true, consultation: false, people: 'true', admin: 1,
      management: null, query: 'nome particular', permissions: { admin: true }, unknown: true }))).toEqual({ operation: true, consultation: false });
    expect(parseSidebarPreferences({ people: true, admin: false, operation: false })).toEqual({ people: true, admin: false, operation: false });
    for (const value of [null, undefined, 'not json', '[]', 'true', 'null', 22]) expect(parseSidebarPreferences(value)).toEqual({});
  });

  it('separa as preferências de contas diferentes e não guarda busca ou permissões', () => {
    const values = new Map();
    const storage = { getItem: vi.fn(key => values.get(key) ?? null), setItem: vi.fn((key, value) => values.set(key, value)) };
    expect(sidebarPreferenceKey('user-a')).not.toBe(sidebarPreferenceKey('user-b'));
    expect(writeSidebarPreferences('user-a', { operation: true, people: false, search: 'férias', permissions: true }, storage)).toBe(true);
    expect(writeSidebarPreferences('user-b', { admin: true }, storage)).toBe(true);
    expect(readSidebarPreferences('user-a', storage)).toEqual({ operation: true, people: false });
    expect(readSidebarPreferences('user-b', storage)).toEqual({ admin: true });
    expect(storage.setItem.mock.calls[0][1]).not.toMatch(/search|permiss|férias/);
  });

  it('não acessa uma chave anônima e tolera armazenamento bloqueado, corrompido ou cheio', () => {
    const storage = { getItem: vi.fn(() => { throw new Error('blocked'); }), setItem: vi.fn(() => { throw new Error('quota'); }) };
    expect(sidebarPreferenceKey(null)).toBeNull();
    expect(readSidebarPreferences(undefined, storage)).toEqual({});
    expect(writeSidebarPreferences(undefined, { operation: true }, storage)).toBe(false);
    expect(storage.getItem).not.toHaveBeenCalled(); expect(storage.setItem).not.toHaveBeenCalled();
    expect(readSidebarPreferences('user-a', storage)).toEqual({});
    expect(writeSidebarPreferences('user-a', { operation: true }, storage)).toBe(false);
    expect(readSidebarPreferences('user-a', { getItem: () => '{invalid' })).toEqual({});
  });
});
