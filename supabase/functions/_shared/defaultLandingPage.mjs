// The create API receives the normalized visibility permissions from the page matrix.
const viewPermissions = {
  '/': 'view_dashboards',
  '/entrada': 'view_collection',
  '/coleta': 'view_collection',
  '/rastreabilidade': 'view_traceability',
  '/consulta-pedidos': 'view_order_consultation',
  '/consulta-mobile': 'view_order_consultation',
  '/etiquetas-salvas': 'view_order_consultation',
  '/integridade-lote': 'view_traceability',
  '/marcenaria': 'view_joinery',
  '/pcp': 'view_pcp',
  '/pcp/historico': 'view_pcp',
  '/alertas-mes': 'view_mes_alerts',
  '/reposicao': 'view_replacements',
  '/central-turno': 'view_dashboards',
  '/resumo-diario': 'view_daily_summary',
  '/oee': 'view_oee',
  '/relatorio-producao-manual': 'view_daily_summary',
  '/relatorios': 'view_reports',
  '/ocorrencias': 'view_occurrences',
  '/qualidade': 'view_quality',
  '/qualidade/controle-estatistico': 'view_quality',
  '/relatorio-operacional': 'view_ai',
  '/ia-operacional': 'view_ai',
  '/gamificacao': 'view_gamification',
  '/pessoas-capacidade': 'view_people_capacity',
  '/ferias': 'view_people_capacity',
  '/calendario-pessoas': 'view_people_capacity',
  '/ausencias': 'view_people_capacity',
  '/capacidade-turno': 'view_people_capacity',
  '/celulas-metas': 'view_cells',
  '/operadores': 'view_operators',
  '/usuarios': 'view_users',
  '/envio-relatorios': 'schedule_reports',
  '/logs-integridade': 'view_integrity_logs',
};

// Páginas iniciais antigas que foram substituídas: a "Capacidade e cobertura" virou a página Capacidade.
const legacyPages = { '/capacidade-pessoas': '/capacidade-turno' };

const adminPages = new Set([
  '/automacoes', '/setores', '/configuracoes', '/logs-sistema', '/downloads-backups',
]);

export function normalizeDefaultLandingPage(requestedPath, role, permissions) {
  if (typeof requestedPath !== 'string') return null;
  const path = legacyPages[requestedPath] ?? requestedPath;
  if (adminPages.has(path)) return role === 'admin' ? path : null;
  if (!Object.hasOwn(viewPermissions, path)) return null;
  if (role === 'admin' || permissions[viewPermissions[path]] === true) return path;
  return path === '/qualidade/controle-estatistico' && permissions.view_oee === true ? path : null;
}
