/**
 * AC.Prod MES — Configuração Centralizada de Rotas e Navegação
 * 
 * Fonte única de verdade para rotas, permissões e estrutura do menu lateral.
 * Facilita a manutenção, RLS no frontend e enquadramento visual.
 */

import {
  LayoutDashboard, PlusCircle, ClipboardList, Gauge, Boxes,
  Layers, Plug, AlertOctagon, Trophy, LineChart, BrainCircuit,
  Zap, Users, Shield, HardDrive, Truck, Box, BellRing, FolderKanban, GitFork, ShieldCheck, Hammer, HardHat, Edit3,
  ChartNoAxesCombined, RotateCcw, ShieldAlert, Settings, CalendarDays, CalendarRange, UserRoundCheck, ScanLine, Printer,
  Columns3, Factory, FileSearch, Smartphone, ClipboardPenLine, Radar, BarChart3
} from 'lucide-react';

export const routeGroups = {
  operation:   'Operação',
  consultation: 'Consultas',
  management:  'Gestão',
  people:      'Pessoas e capacidade',
  admin:       'Administração'
};

// The sidebar order is independent of route declarations and access metadata.
// Hidden pages remain in appRoutes without becoming extra navigation entries.
export const SIDEBAR_ROUTE_ORDER = Object.freeze({
  operation: Object.freeze([
    '/', '/coleta', '/entrada', '/rastreabilidade', '/pcp', '/marcenaria', '/carregamento', '/alertas-mes', '/reposicao', '/reposicao/posto',
  ]),
  consultation: Object.freeze([
    '/consulta-pedidos', '/consulta-mobile', '/etiquetas-salvas', '/integridade-lote',
  ]),
  management: Object.freeze([
    '/central-turno', '/resumo-diario', '/relatorio-producao-manual', '/relatorios', '/ocorrencias', '/qualidade', '/ia-operacional', '/relatorio-operacional', '/gamificacao',
  ]),
  people: Object.freeze([
    '/pessoas-capacidade', '/pessoas-analise', '/operadores', '/ferias', '/calendario-pessoas', '/ausencias', '/capacidade-turno',
  ]),
  admin: Object.freeze([
    '/setores', '/usuarios', '/envio-relatorios', '/configuracoes',
  ]),
});

// Rotas indisponíveis no produto. Inclui os endereços antigos por alias.
// A page that takes the place of an unauthorized sidebar entry, keeping a
// reachable route for users who can only open the replacement.
export const SIDEBAR_ROUTE_FALLBACKS = Object.freeze({
  '/qualidade': '/qualidade/controle-estatistico',
  // Células, máquinas e metas é uma aba da Capacidade; quem não vê a Capacidade continua com a página própria.
  '/capacidade-turno': '/celulas-metas',
});

export const STANDBY_PAGE_PATHS = Object.freeze(['/baixa-manual', '/embalagem', '/expedicao']);

const standbyPagePaths = new Set(STANDBY_PAGE_PATHS);

export const appRoutes = [
  // ─── OPERAÇÃO E CONSULTAS ───────────────────────────────────────────
  {
    path: '/',
    label: 'Painéis',
    description: 'Dashboard principal com KPIs de produção e eficiência',
    icon: LayoutDashboard,
    group: 'operation',
    permission: 'view_dashboards',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/entrada', label: 'Apontamento MES',
    description: 'Registre produção, refugos e paradas por célula, operador e hora',
    icon: Edit3, group: 'operation', permission: 'register_production',
    showInSidebar: true, showInDashboardHub: true
  },
  {
    path: '/coleta',
    label: 'Coleta / Bipagem',
    description: 'Entrada física de produção por código de barras, QR ou RFID',
    icon: PlusCircle,
    sidebarIcon: ScanLine,
    group: 'operation',
    permission: 'traceability_collect',
    showInSidebar: true,
    showInDashboardHub: true,
    aliases: ['/coleta-rastreabilidade', '/coleta-codigo-rfid', '/entrada?modo=coleta']
  },
  {
    path: '/rastreabilidade',
    label: 'Kanban',
    description: 'Painel Kanban, timeline de peças e busca detalhada de lotes',
    icon: Layers,
    sidebarIcon: Columns3,
    group: 'operation',
    permission: 'view_traceability',
    showInSidebar: true,
    showInDashboardHub: true
  },
  // LeoFlow order consultation v1
  {
    path: '/consulta-pedidos',
    label: 'Consulta de Lotes e Pedidos',
    sidebarLabel: 'Lotes e pedidos',
    description: 'Composição e destaques de peças especiais por lote ou pedido',
    icon: Layers,
    sidebarIcon: FileSearch,
    group: 'consultation',
    permission: 'view_order_consultation',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/consulta-mobile',
    label: 'Consulta pelo celular',
    description: 'Busca de peças por texto, câmera ou foto da etiqueta e reimpressão',
    icon: ScanLine,
    sidebarIcon: Smartphone,
    group: 'consultation',
    permission: 'view_order_consultation',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/etiquetas-salvas',
    label: 'Etiquetas salvas',
    description: 'Etiquetas salvas nesta conta e setor para imprimir no computador',
    icon: Printer,
    group: 'consultation',
    permission: 'view_order_consultation',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/integridade-lote',
    label: 'Integridade do Lote',
    sidebarLabel: 'Integridade do lote',
    description: 'Painel de controle de integridade de lotes, gargalos e fechamento',
    icon: ShieldCheck,
    group: 'consultation',
    permission: 'view_traceability',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/acompanhamento-lotes',
    label: 'Acompanhamento de Lotes',
    sidebarLabel: 'Acompanhamento',
    description: 'Dashboard de andamento e previsão dos lotes até a separação',
    icon: ChartNoAxesCombined,
    group: 'consultation',
    permission: 'view_traceability',
    sidebarParent: '/integridade-lote',
    showInSidebar: false,
    showInDashboardHub: false
  },
  {
    path: '/marcenaria',
    label: 'Marcenaria',
    description: 'Bancada operacional de Marcenaria — gestão de peças e fluxo manual',
    icon: Hammer,
    group: 'operation',
    permission: 'view_traceability',
    showInSidebar: true,
    showInDashboardHub: true,
    aliases: ['/rastreabilidade/marcenaria']
  },


  // ─── OPERAÇÃO: PCP E ENGENHARIA ────────────────────────────────────
  {
    path: '/pcp',
    label: 'PCP / Retaguarda',
    description: 'Portal PCP de importações Promob/XML, ordens e configurações',
    icon: Plug,
    sidebarIcon: ClipboardList,
    group: 'operation',
    permission: 'view_pcp',
    showInSidebar: true,
    showInDashboardHub: true,
    aliases: ['/integracoes/promob']
  },
  {
    path: '/pcp/importar',
    label: 'Importar XML/CSV',
    description: 'Carregamento de planos de corte e arquivos do Promob',
    icon: PlusCircle,
    group: 'operation',
    permission: 'manage_pcp',
    showInSidebar: false,
    showInDashboardHub: true,
    tabTarget: 'import'
  },
  {
    path: '/pcp/historico',
    label: 'Histórico de importações',
    description: 'Arquivos importados, lotes e desenhos originais do PCP',
    icon: ClipboardList,
    group: 'operation',
    permission: 'view_pcp',
    showInSidebar: false,
    showInAccessMatrix: true,
    showInDashboardHub: true,
    aliases: ['/integracoes/promob/historico'],
  },
  {
    path: '/pcp/ordens',
    label: 'Ordens de Produção',
    description: 'Status e gerenciamento de OPs ativas no chão de fábrica',
    icon: FolderKanban,
    group: 'operation',
    permission: 'view_pcp',
    showInSidebar: false,
    showInDashboardHub: true,
    tabTarget: 'orders',
    aliases: ['/ordens-producao']
  },
  {
    path: '/baixa-manual',
    label: 'Baixas Manuais de Produção',
    sidebarLabel: 'Baixas manuais',
    description: 'Baixa quantitativa autorizada por lote, célula e turno',
    icon: Edit3,
    group: 'operation',
    permission: 'register_manual_production',
    showInSidebar: false,
    showInDashboardHub: false,
    aliases: ['/entrada-manual', '/lancamento-manual', '/pcp/manual']
  },
  {
    path: '/rotas-produtivas',
    label: 'Rotas Produtivas',
    description: 'Configuração e templates de sequência produtiva das peças',
    icon: GitFork,
    group: 'operation',
    permission: 'manage_routes',
    showInSidebar: false,
    showInDashboardHub: false
  },

  // ─── OPERAÇÃO: CHÃO DE FÁBRICA MES ──────────────────────────────────
  {
    path: '/embalagem',
    label: 'Embalagem',
    description: 'Consulta de capas, peças e volumes; operação de embalagem pelo Promob',
    icon: Box,
    group: 'consultation',
    permission: 'view_packaging',
    showInSidebar: true,
    showInDashboardHub: true,
    tabTarget: 'packaging',
    aliases: ['/rastreabilidade/embalagem']
  },
  {
    path: '/carregamento',
    label: 'Carregamento',
    description: 'Conclusão das cargas embaladas e relatório de carregamento em PDF',
    icon: Truck,
    group: 'operation',
    permission: 'view_packaging',
    showInSidebar: true,
    showInDashboardHub: true,
    aliases: ['/embalagem/carregamento']
  },
  {
    path: '/expedicao',
    label: 'Expedição',
    description: 'Consulta de cargas, volumes e pendências; expedição operacional pelo Promob',
    icon: Truck,
    group: 'consultation',
    permission: 'view_shipping',
    showInSidebar: true,
    showInDashboardHub: true,
    tabTarget: 'shipping',
    aliases: ['/rastreabilidade/expedicao']
  },
  {
    path: '/alertas-mes',
    label: 'Alertas MES',
    description: 'Diagnósticos em tempo real de gargalos, atrasos e peças paradas',
    icon: BellRing,
    group: 'operation',
    permission: 'view_mes_alerts',
    showInSidebar: true,
    showInDashboardHub: true,
    tabTarget: 'alerts',
    aliases: ['/rastreabilidade/alertas']
  },
  {
    path: '/alertas-mes/dashboard',
    label: 'Dashboard MES',
    description: 'Indicadores, evolução e análise dos alertas de produção',
    icon: ChartNoAxesCombined,
    group: 'operation',
    permission: 'view_mes_alerts',
    sidebarParent: '/alertas-mes',
    showInSidebar: false,
    showInDashboardHub: false
  },
  {
    path: '/reposicao',
    label: 'Reposição',
    description: 'Gestão auditada de peças reprovadas e reposições produtivas',
    icon: RotateCcw,
    group: 'operation',
    permission: 'view_replacements',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/reposicao/posto',
    label: 'Posto de Reposição',
    description: 'Estação operacional para bipar e produzir peças de reposição',
    icon: Factory,
    group: 'operation',
    permission: 'view_replacements',
    showInSidebar: true,
    showInAccessMatrix: false,
    showInDashboardHub: false
  },

  // ─── GESTÃO ────────────────────────────────────────────────────────
  {
    path: '/central-turno',
    label: 'Central do Turno',
    sidebarLabel: 'Central do turno',
    description: 'Meta x realizado por célula, gargalo, lotes, reposições, alertas e confiabilidade dos dados em uma tela',
    icon: Radar,
    group: 'management',
    permission: 'view_dashboards',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/resumo-diario',
    label: 'Resumo Diário',
    sidebarLabel: 'Resumo diário',
    description: 'Visualização rápida de rendimento por turno e relatórios operacionais',
    icon: ClipboardList,
    group: 'management',
    permission: 'view_dashboards',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/oee',
    label: 'OEE',
    description: 'Monitoramento de eficiência global de equipamentos em tempo real',
    icon: Gauge,
    group: 'management',
    permission: 'view_dashboards',
    sidebarParent: '/qualidade/controle-estatistico',
    aliases: ['/qualidade/controle-estatistico/oee'],
    showInAccessMatrix: true,
    showInSidebar: false,
    showInDashboardHub: false
  },
  {
    path: '/relatorio-producao-manual',
    label: 'Relatório de produção manual',
    sidebarLabel: 'Relatório manual',
    description: 'Produção por turno, embalagem, ausências e relatório diário',
    icon: ClipboardPenLine,
    group: 'management',
    permission: 'view_dashboards',
    showInSidebar: true,
    showInDashboardHub: true,
  },
  {
    path: '/relatorios',
    label: 'Relatórios',
    description: 'Métricas completas, tendências, tempos de postos e análises',
    icon: LineChart,
    group: 'management',
    permission: 'view_reports',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/ocorrencias',
    label: 'Ocorrências',
    description: 'Apuração de paradas de máquina, refugos e retrabalhos',
    icon: AlertOctagon,
    group: 'management',
    permission: 'manage_occurrences',
    showInSidebar: true,
    showInDashboardHub: true,
    aliases: ['/analise-paradas']
  },
  {
    path: '/qualidade',
    label: 'Qualidade',
    description: 'Catálogo de defeitos 6M, gestão de não conformidades, 5W2H e indicadores Pareto/FPY',
    icon: ShieldAlert,
    group: 'management',
    permission: 'view_quality',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/qualidade/controle-estatistico', label: 'Controle Estatístico',
    description: 'Cartas de controle p e u, inspeções e rejeições por célula',
    icon: ChartNoAxesCombined, group: 'management', permission: 'view_quality',
    // Aberto pelas áreas da Qualidade. No menu, ocupa o lugar de Qualidade
    // somente para quem consulta o OEE sem acesso à Qualidade.
    sidebarParent: '/qualidade',
    showInAccessMatrix: true, showInSidebar: false, showInDashboardHub: false
  },
  {
    path: '/qualidade/nao-conformidades', label: 'Não Conformidades & 5W2H',
    description: 'Ocorrências de qualidade, destinação e planos de ação por lote',
    icon: ShieldAlert, group: 'management', permission: 'view_quality',
    sidebarParent: '/qualidade',
    showInSidebar: false, showInDashboardHub: false
  },
  {
    path: '/relatorio-operacional', label: 'Prévia do relatório operacional',
    description: 'Produção, eficiência, paradas e lotes do período selecionado',
    icon: LineChart, group: 'management', permission: 'ai_operations',
    showInSidebar: true, showInDashboardHub: true
  },
  {
    path: '/ia-operacional',
    label: 'IA Operacional',
    description: 'Assistência preditiva, diagnósticos automatizados e insights',
    icon: BrainCircuit,
    group: 'management',
    permission: 'ai_operations',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/automacoes',
    label: 'Alertas e automações',
    description: 'Gatilhos de integração e avisos automáticos de processos',
    icon: Zap,
    group: 'admin',
    permission: 'manage_automations',
    showInAccessMatrix: true,
    showInSidebar: false,
    showInDashboardHub: false
  },
  {
    path: '/gamificacao',
    label: 'Gamificação',
    description: 'Conquistas, rankings e metas participativas de produção',
    icon: Trophy,
    group: 'management',
    permission: 'view_gamification',
    showInSidebar: true,
    showInDashboardHub: true
  },

  ...[
    ['/pessoas-capacidade', 'Visão geral de pessoas', 'Equipe, disponibilidade e riscos de capacidade', Users],
    ['/pessoas-analise', 'Análise de pessoas', 'Riscos de cobertura, férias, ausências e capacidade com evidências', BarChart3],
    ['/ferias', 'Férias e planejamento', 'Planejamento, solicitações e períodos de férias', CalendarRange],
    ['/calendario-pessoas', 'Calendário de pessoas', 'Disponibilidade e cobertura nos doze meses', CalendarDays],
    ['/ausencias', 'Ausências', 'Faltas, ausências parciais e afastamentos', UserRoundCheck],
    // A antiga "Capacidade e cobertura" (/capacidade-pessoas) redireciona para esta página.
    ['/capacidade-turno', 'Capacidade', 'Painel do turno, células, máquinas e postos, metas, ausências e turnos', Gauge, { aliases: ['/capacidade-pessoas'], sidebarLabel: 'Capacidade e metas' }],
  ].map(([path, label, description, icon, extra]) => ({
    path, label, description, icon, group: 'people', permission: 'view_people_capacity',
    showInSidebar: true, showInDashboardHub: true, ...extra,
  })),

  // ─── CONFIGURAÇÃO E CADASTROS ──────────────────────────────────────
  {
    path: '/setores',
    label: 'Setores',
    description: 'Vincule células e operadores e autorize a visualização dos indicadores por setor.',
    icon: Boxes,
    group: 'admin',
    permission: 'adminOnly',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/celulas-metas',
    label: 'Células, Máquinas e Metas',
    sidebarLabel: 'Células, máquinas e metas',
    description: 'Cadastre células produtivas, máquinas com capacidade e metas operacionais usadas na coleta, rastreabilidade e dashboards.',
    icon: Boxes,
    group: 'admin',
    permission: 'manage_cells',
    // Aba da Capacidade (SIDEBAR_ROUTE_FALLBACKS); a permissão própria continua na matriz de acesso.
    showInSidebar: false,
    showInAccessMatrix: true,
    sidebarParent: '/capacidade-turno',
    showInDashboardHub: false,
    aliases: ['/celulas', '/metas', '/celulas-e-metas', '/cells-goals']
  },
  {
    path: '/operadores',
    label: 'Operadores',
    description: 'Gestão de operadores da fábrica, turnos e postos autorizados',
    icon: HardHat,
    group: 'people',
    permission: 'manage_operators',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/usuarios',
    label: 'Usuários',
    description: 'Gestão de usuários administrativos, e-mails e permissões de acesso',
    icon: Users,
    group: 'admin',
    permission: 'manage_users',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/envio-relatorios',
    label: 'Envio de relatórios',
    description: 'Configure e-mail, Telegram, destinatários e grupos de distribuição por setor.',
    icon: BellRing,
    group: 'admin',
    permission: 'schedule_reports',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/configuracoes',
    label: 'Configurações',
    description: 'Configurações, logs, backups e integração com o Drive',
    icon: Settings,
    group: 'admin',
    permission: 'adminOnly',
    showInSidebar: true,
    showInDashboardHub: true
  },
  {
    path: '/logs-sistema',
    label: 'Logs do Sistema',
    description: 'Auditoria de segurança e logs de sistema (Admin Only)',
    icon: Shield,
    group: 'admin',
    permission: 'adminOnly',
    settingsTab: 'system-logs',
    showInSidebar: false,
    showInDashboardHub: false
  },
  {
    path: '/downloads-backups',
    label: 'Backups & Drive', sidebarLabel: 'Downloads & Backups',
    description: 'Gestão de backups na nuvem e arquivos XML/CSV (Admin Only)',
    icon: HardDrive,
    group: 'admin',
    permission: 'adminOnly',
    settingsTab: 'backups',
    showInSidebar: false,
    showInDashboardHub: false
  },
  {
    path: '/logs-integridade',
    label: 'Logs de Integridade',
    description: 'Histórico e auditoria de coletas, bipes rejeitados e liberações especiais',
    icon: ClipboardList,
    group: 'admin',
    permission: 'manage_operators',
    settingsTab: 'integrity-logs',
    showInSidebar: false,
    showInDashboardHub: false
  }
];

const cleanRoutePath = (path = '/') => String(path).split(/[?#]/)[0].replace(/\/+$/, '').toLowerCase() || '/';

export const isRouteOnStandby = (path) => {
  const cleanPath = cleanRoutePath(path);
  if (standbyPagePaths.has(cleanPath)) return true;
  const route = appRoutes.find((item) => (
    item.path === cleanPath
    || item.aliases?.some((alias) => alias.split('?')[0] === cleanPath)
  ));
  return route ? standbyPagePaths.has(route.path) : false;
};

export const activeAppRoutes = appRoutes.filter((route) => !isRouteOnStandby(route.path));

const PAGE_ACCESS_OVERRIDES = {
  '/entrada': { viewPermission: 'view_collection', legacyViewPermission: 'traceability_collect', editPermission: 'register_production' },
  '/qualidade/controle-estatistico': { viewPermission: 'view_quality', editPermission: 'manage_quality' },
  '/qualidade/nao-conformidades': { viewPermission: 'view_quality', editPermission: 'manage_quality' },
  '/relatorio-operacional': { viewPermission: 'view_ai', legacyViewPermission: 'ai_operations', editPermission: 'ai_operations' },
  '/pessoas-capacidade': { viewPermission: 'view_people_capacity', legacyViewPermission: 'view_dashboards', editPermission: 'manage_hr_records' },
  '/pessoas-analise': { viewPermission: 'view_people_capacity', legacyViewPermission: 'view_dashboards', editPermission: 'manage_hr_records' },
  '/ferias': { viewPermission: 'view_people_capacity', legacyViewPermission: 'view_dashboards', editPermission: 'manage_people_schedules', alternateEditPermission: 'manage_hr_records' },
  '/calendario-pessoas': { viewPermission: 'view_people_capacity', legacyViewPermission: 'view_dashboards', editPermission: 'manage_people_schedules' },
  '/ausencias': { viewPermission: 'view_people_capacity', legacyViewPermission: 'view_dashboards', editPermission: 'manage_hr_records' },
  '/capacidade-turno': { viewPermission: 'view_people_capacity', legacyViewPermission: 'view_dashboards', editPermission: 'manage_people_configuration' },
  '/': { viewPermission: 'view_dashboards' },
  '/coleta': { viewPermission: 'view_collection', editPermission: 'traceability_collect' },
  '/rastreabilidade': { viewPermission: 'view_traceability' },
  '/consulta-pedidos': { viewPermission: 'view_order_consultation', legacyViewPermission: 'view_traceability' },
  '/consulta-mobile/guia': { viewPermission: 'view_order_consultation', legacyViewPermission: 'view_traceability' },
  '/consulta-mobile': { viewPermission: 'view_order_consultation', legacyViewPermission: 'view_traceability' },
  '/etiquetas-salvas': { viewPermission: 'view_order_consultation', legacyViewPermission: 'view_traceability' },
  '/integridade-lote': { viewPermission: 'view_traceability', editPermission: 'manage_lot_integrity' },
  '/acompanhamento-lotes': { viewPermission: 'view_traceability' },
  '/marcenaria': { viewPermission: 'view_joinery', editPermission: 'manage_joinery', legacyViewPermission: 'view_traceability' },
  '/oee': { viewPermission: 'view_oee', legacyViewPermission: 'view_dashboards' },
  '/pcp': { viewPermission: 'view_pcp', editPermission: 'manage_pcp' },
  '/pcp/importar': { viewPermission: 'view_pcp', editPermission: 'manage_pcp' },
  '/pcp/ordens': { viewPermission: 'view_pcp', editPermission: 'manage_pcp' },
  '/pcp/historico': { viewPermission: 'view_pcp', editPermission: 'manage_pcp' },
  '/baixa-manual': { viewPermission: 'view_manual_production', editPermission: 'register_manual_production' },
  '/rotas-produtivas': { viewPermission: 'view_routes', editPermission: 'manage_routes' },
  '/embalagem': { viewPermission: 'view_packaging', editPermission: null },
  '/carregamento': { viewPermission: 'view_packaging', editPermission: 'manage_packaging' },
  '/expedicao': { viewPermission: 'view_shipping', editPermission: null },
  '/alertas-mes': { viewPermission: 'view_mes_alerts', editPermission: 'resolve_mes_alerts' },
  '/resumo-diario': { viewPermission: 'view_daily_summary', editPermission: 'send_reports', legacyViewPermission: 'view_dashboards' },
  '/relatorio-producao-manual': { viewPermission: 'view_daily_summary', editPermission: 'send_reports', legacyViewPermission: 'view_dashboards' },
  '/relatorios': { viewPermission: 'view_reports', editPermission: 'send_reports' },
  '/ocorrencias': { viewPermission: 'view_occurrences', editPermission: 'manage_occurrences' },
  '/ia-operacional': { viewPermission: 'view_ai', editPermission: 'ai_operations' },
  '/automacoes': { viewPermission: 'manage_system_settings', editPermission: 'manage_system_settings', adminOnly: true },
  '/gamificacao': { viewPermission: 'view_gamification', legacyViewPermission: 'view_dashboards' },
  '/envio-relatorios': { viewPermission: 'schedule_reports', editPermission: 'schedule_reports' },
  '/usuarios': { viewPermission: 'view_users', editPermission: 'manage_users' },
  '/operadores': { viewPermission: 'view_operators', editPermission: 'manage_operators' },
  '/celulas-metas': { viewPermission: 'view_cells', editPermission: 'manage_cells' },
  '/configuracoes': { viewPermission: 'manage_system_settings', editPermission: 'manage_system_settings', adminOnly: true, settingsHub: true },
  '/setores': { viewPermission: 'manage_system_settings', editPermission: 'manage_system_settings', adminOnly: true },
  '/logs-sistema': { viewPermission: 'view_audit_logs', adminOnly: true },
  '/downloads-backups': { viewPermission: 'view_backups', editPermission: 'manage_backups', adminOnly: true },
  '/logs-integridade': { viewPermission: 'view_integrity_logs' },
  '/reposicao': { viewPermission: 'view_replacements', editPermission: 'manage_replacements' },
  '/reposicao/posto': { viewPermission: 'view_replacements', editPermission: 'manage_replacements' },
  '/qualidade': { viewPermission: 'view_quality', editPermission: 'manage_quality' },
};

export const routeAccessCatalog = appRoutes
  .map((route) => ({
    ...route,
    ...(PAGE_ACCESS_OVERRIDES[route.path] || {
      viewPermission: route.permission,
      editPermission: null,
    }),
  }));

export const pageAccessCatalog = routeAccessCatalog.filter(
  (route) => (route.showInAccessMatrix ?? (route.showInSidebar || Boolean(route.settingsTab))) && !isRouteOnStandby(route.path)
);

const normalizePath = (path = '/') => {
  const cleanPath = cleanRoutePath(path);
  const redirects = { '/painel': '/', '/mes': '/', '/quiosque': '/', '/analise-paradas': '/ocorrencias',
    '/analise-tendencia': '/relatorios', '/metas': '/celulas-metas', '/celulas': '/celulas-metas', '/backups': '/downloads-backups' };
  if (redirects[cleanPath]) return redirects[cleanPath];
  const direct = appRoutes.find((route) => route.path === cleanPath);
  if (direct) return direct.path;
  const alias = appRoutes.find((route) => route.aliases?.some((candidate) => candidate.split('?')[0] === cleanPath));
  if (alias) return alias.path;
  if (cleanPath.startsWith('/pcp/')) return '/pcp';
  if (cleanPath.startsWith('/rastreabilidade/')) return '/rastreabilidade';
  if (cleanPath.startsWith('/reposicao/')) return '/reposicao';
  return cleanPath;
};

export const getRouteAccess = (path) => {
  const normalized = normalizePath(path);
  return routeAccessCatalog.find((route) => route.path === normalized)
    || {
      path: normalized,
      viewPermission: null,
      editPermission: null,
    };
};

export const EXPLICIT_PEOPLE_PERMISSIONS = Object.freeze([
  'manage_hr_records', 'approve_vacations', 'manage_people_schedules', 'manage_people_configuration',
]);
export const isExplicitPeoplePermission = permission => EXPLICIT_PEOPLE_PERMISSIONS.includes(permission);

const getPermissionValue = (user, permission, legacyPermission) => {
  if (!user || user.active === false) return false;
  if (!permission) return true;
  if (isExplicitPeoplePermission(permission)) return user?.permissions?.[permission] === true;
  if (user?.role === 'admin') return true;
  if (user?.permissions?.[permission] !== undefined) return user.permissions[permission] === true;
  if (legacyPermission && user?.permissions?.[legacyPermission] !== undefined) {
    return user.permissions[legacyPermission] === true;
  }
  const defaults = getDefaultPermissions(user?.role || 'operator');
  if (defaults[permission] !== undefined) return defaults[permission] === true;
  return legacyPermission ? defaults[legacyPermission] === true : false;
};

export const canUserViewRoute = (user, path) => {
  if (isRouteOnStandby(path)) return false;
  const access = getRouteAccess(path);
  // The settings hub also hosts integrity logs. Their existing readers can
  // enter the hub, while administrative tabs and edits remain admin-only.
  if (access.settingsHub && user?.role !== 'admin') return canUserViewRoute(user, '/logs-integridade');
  if (access.path === '/qualidade/controle-estatistico' && canUserViewRoute(user, '/oee')) return true;
  if (access.adminOnly && user?.role !== 'admin') return false;
  return getPermissionValue(user, access.viewPermission, access.legacyViewPermission || access.editPermission);
};

const sidebarLandingOrder = Object.values(SIDEBAR_ROUTE_ORDER).flat();

// Subpáginas que não valem como página inicial (a Visão geral de Pessoas já leva a elas).
const NON_LANDING_PATHS = new Set(['/carregamento', '/pessoas-analise']);

// Páginas iniciais salvas com endereços que deixaram de existir e o endereço que as substituiu.
const LEGACY_LANDING_PAGES = Object.freeze({ '/capacidade-pessoas': '/capacidade-turno' });

/** Página inicial salva, já trocada pelo endereço atual quando a página antiga foi substituída. */
export const resolveLandingPath = (path) => (typeof path === 'string' && LEGACY_LANDING_PAGES[path]) || path || null;

export const getAvailableLandingPages = (user) => pageAccessCatalog.filter(
  (route) => !NON_LANDING_PATHS.has(route.path) && (!route.adminOnly || user?.role === 'admin') && canUserViewRoute(user, route.path),
);

export const getDefaultLandingPage = (user) => {
  const allowedPages = getAvailableLandingPages(user);
  const allowedPaths = new Set(allowedPages.map(({ path }) => path));
  const savedPage = resolveLandingPath(user?.default_page);
  if (allowedPaths.has(savedPage)) return savedPage;
  return sidebarLandingOrder.find((path) => allowedPaths.has(path))
    ?? allowedPages[0]?.path
    ?? activeAppRoutes.find((route) => canUserViewRoute(user, route.path))?.path
    ?? null;
};

export const canUserEditRoute = (user, path) => {
  if (isRouteOnStandby(path)) return false;
  const access = getRouteAccess(path);
  if (!access.editPermission) return false;
  if (access.path === '/qualidade/controle-estatistico' && !canUserViewRoute(user, '/qualidade')) return false;
  if (!canUserViewRoute(user, path)) return false;
  if (access.adminOnly && user?.role !== 'admin') return false;
  return getPermissionValue(user, access.editPermission) || !!access.alternateEditPermission && getPermissionValue(user, access.alternateEditPermission);
};

export const hasUserPermission = (user, permission, legacyPermission) => getPermissionValue(user, permission, legacyPermission);

export const permissionLabels = {
  view_people_capacity: 'Consultar disponibilidade e capacidade de pessoas',
  manage_hr_records: 'Gerenciar cadastros, direitos e ausências',
  approve_vacations: 'Aprovar férias da equipe (superior responsável)',
  manage_people_schedules: 'Gerenciar escalas, competências e modelos de capacidade',
  manage_people_configuration: 'Configurar e homologar o módulo de pessoas',
  manage_system_settings: 'Gerenciar Configurações do Sistema (Administrador)',
  view_dashboards: 'Visualizar Painéis (Dashboard Principal)',
  register_production: 'Lançar Produção',
  manage_occurrences: 'Gerenciar Ocorrências e Paradas',
  view_occurrences: 'Visualizar Ocorrências',
  manage_cells: 'Gerenciar Células e Metas',
  view_cells: 'Visualizar Células e Metas',
  manage_operators: 'Gerenciar Operadores e Equipes',
  view_operators: 'Visualizar Operadores e Equipes',
  view_reports: 'Visualizar Relatórios Industriais',
  manage_automations: 'Gerenciar Alertas e Automações',
  view_automations: 'Visualizar Alertas e Automações',
  view_pcp: 'Visualizar PCP / Retaguarda',
  manage_pcp: 'Gerenciar PCP e Importações',
  manage_routes: 'Gerenciar Rotas Produtivas',
  view_routes: 'Visualizar Rotas Produtivas',
  traceability_collect: 'Realizar Coleta / Bipagem',
  view_collection: 'Visualizar Tela de Coleta',
  view_traceability: 'Visualizar Rastreabilidade / Integridade',
  view_order_consultation: 'Visualizar Consulta de Lotes e Pedidos',
  manage_lot_integrity: 'Gerenciar Integridade de Lotes',
  view_joinery: 'Visualizar Marcenaria Operacional',
  manage_joinery: 'Gerenciar Operação de Marcenaria',
  view_oee: 'Visualizar Indicadores OEE',
  view_daily_summary: 'Visualizar Resumo Diário',
  view_gamification: 'Visualizar Gamificação e Ranking',
  view_users: 'Visualizar Gestão de Usuários',
  manage_users: 'Gerenciar Usuários e Permissões',
  view_backups: 'Visualizar Downloads e Backups',
  manage_backups: 'Executar Backups',
  view_integrity_logs: 'Visualizar Logs de Integridade',
  view_audit_logs: 'Visualizar Logs do Sistema',
  manage_packaging: 'Gerenciar Embalagem (Scan-to-Pack)',
  view_packaging: 'Visualizar Embalagem',
  manage_shipping: 'Gerenciar Expedição Rígida',
  view_shipping: 'Visualizar Expedição',
  view_mes_alerts: 'Visualizar Alertas MES Chão de Fábrica',
  resolve_mes_alerts: 'Resolver Alertas MES',
  ai_operations: 'IA Operacional e Insights',
  view_ai: 'Visualizar IA Operacional',
  view_manual_production: 'Visualizar Baixa Manual',
  register_manual_production: 'Registrar Baixa Manual',
  view_replacements: 'Visualizar Ordens de Reposição',
  manage_replacements: 'Gerenciar Ordens de Reposição',
  approve_replacements: 'Aprovar e Liberar Reposições',
  view_quality: 'Visualizar Qualidade e Não Conformidades',
  manage_quality: 'Gerenciar Qualidade e Ações 5W2H',
  close_quality_nonconformities: 'Encerrar Não Conformidades',
  register_downtime: 'Registrar Paradas na Coleta',
  manage_downtime_reasons: 'Gerenciar Motivos de Parada',
  correct_downtime: 'Corrigir Lançamentos de Parada'
};

const buildPathPermissionMap = (routes) => {
  const map = {};
  routes.forEach(route => {
    if (route.permission) {
      map[route.path] = route.permission;
      if (route.aliases) {
        route.aliases.forEach(alias => {
          map[alias] = route.permission;
        });
      }
    }
  });
  
  // Mapear também sub-rotas/redirecionamentos comuns para proteção rígida
  map['/coleta-rastreabilidade'] = 'traceability_collect';
  map['/coleta-codigo-rfid'] = 'traceability_collect';
  map['/rastreabilidade/kanban'] = 'view_traceability';
  map['/rastreabilidade/buscar'] = 'view_traceability';
  map['/rastreabilidade/historico'] = 'view_traceability';
  map['/rastreabilidade/marcenaria'] = 'view_traceability';
  map['/marcenaria'] = 'view_traceability';
  map['/rastreabilidade/embalagem'] = 'view_packaging';
  map['/rastreabilidade/expedicao'] = 'view_shipping';
  map['/rastreabilidade/alertas'] = 'view_mes_alerts';
  
  map['/pcp/importar'] = 'manage_pcp';
  map['/pcp/historico'] = 'view_pcp';
  map['/pcp/ordens'] = 'view_pcp';
  map['/pcp/logs'] = 'view_pcp';
  map['/pcp/backups'] = 'view_pcp';
  map['/pcp/configuracoes'] = 'manage_pcp';
  
  return map;
};

export const pathPermissionMap = buildPathPermissionMap(appRoutes);

export const getDefaultPermissions = (role) => {
  if (role === 'admin') {
    return {
      view_dashboards: true,
      register_production: true,
      manage_occurrences: true,
      view_occurrences: true,
      manage_cells: true,
      view_cells: true,
      manage_operators: true,
      view_operators: true,
      view_reports: true,
      ai_operations: true,
      view_ai: true,
      manage_automations: true,
      view_automations: true,
      manage_users: true,
      view_users: true,
      view_pcp: true,
      manage_pcp: true,
      view_manual_production: true,
      register_manual_production: true,
      view_routes: true,
      manage_routes: true,
      view_collection: true,
      traceability_collect: true,
      view_traceability: true,
      view_order_consultation: true,
      manage_lot_integrity: true,
      view_joinery: true,
      manage_joinery: true,
      view_oee: true,
      view_daily_summary: true,
      view_gamification: true,
      view_backups: true,
      manage_backups: true,
      view_integrity_logs: true,
      view_packaging: true,
      manage_packaging: true,
      view_shipping: true,
      manage_shipping: true,
      view_mes_alerts: true,
      resolve_mes_alerts: true,
      send_reports: true,
      schedule_reports: true,
      manage_report_recipients: true,
      view_report_delivery_logs: true,
      manage_email_settings: true,
      view_audit_logs: true,
      view_replacements: true,
      manage_replacements: true,
      approve_replacements: true,
      view_quality: true,
      manage_quality: true,
      close_quality_nonconformities: true,
      register_downtime: true,
      manage_downtime_reasons: true,
      correct_downtime: true,
    };
  } else if (role === 'manager') {
    return {
      view_dashboards: true,
      register_production: true,
      manage_occurrences: true,
      view_occurrences: true,
      manage_cells: false,
      view_cells: true,
      manage_operators: false,
      view_operators: true,
      view_reports: true,
      ai_operations: true,
      view_ai: true,
      manage_automations: false,
      view_automations: true,
      manage_users: false,
      view_users: false,
      view_pcp: true,
      manage_pcp: true,
      view_manual_production: true,
      register_manual_production: true,
      view_routes: true,
      manage_routes: true,
      view_collection: true,
      traceability_collect: true,
      view_traceability: true,
      view_order_consultation: true,
      manage_lot_integrity: true,
      view_joinery: true,
      manage_joinery: true,
      view_oee: true,
      view_daily_summary: true,
      view_gamification: true,
      view_backups: false,
      manage_backups: false,
      view_integrity_logs: true,
      view_packaging: true,
      manage_packaging: true,
      view_shipping: true,
      manage_shipping: true,
      view_mes_alerts: true,
      resolve_mes_alerts: true,
      send_reports: true,
      schedule_reports: true,
      manage_report_recipients: true,
      view_report_delivery_logs: true,
      manage_email_settings: false,
      view_audit_logs: false,
      view_replacements: true,
      manage_replacements: true,
      approve_replacements: true,
      view_quality: true,
      manage_quality: true,
      close_quality_nonconformities: true,
      register_downtime: true,
      manage_downtime_reasons: true,
      correct_downtime: true,
    };
  } else if (role === 'supervisor') {
    return {
      view_dashboards: true,
      register_production: true,
      manage_occurrences: true,
      view_occurrences: true,
      manage_cells: false,
      view_cells: true,
      manage_operators: false,
      view_operators: true,
      view_reports: true,
      ai_operations: false,
      view_ai: false,
      manage_automations: false,
      view_automations: true,
      manage_users: false,
      view_users: false,
      view_pcp: true,
      manage_pcp: false,
      view_manual_production: true,
      register_manual_production: true,
      view_routes: true,
      manage_routes: false,
      view_collection: true,
      traceability_collect: true,
      view_traceability: true,
      view_order_consultation: true,
      manage_lot_integrity: true,
      view_joinery: true,
      manage_joinery: true,
      view_oee: true,
      view_daily_summary: true,
      view_gamification: true,
      view_backups: false,
      manage_backups: false,
      view_integrity_logs: true,
      view_packaging: true,
      manage_packaging: false,
      view_shipping: true,
      manage_shipping: false,
      view_mes_alerts: true,
      resolve_mes_alerts: true,
      send_reports: true,
      schedule_reports: false,
      manage_report_recipients: false,
      view_report_delivery_logs: false,
      manage_email_settings: false,
      view_audit_logs: false,
      view_replacements: true,
      manage_replacements: true,
      approve_replacements: true,
      view_quality: true,
      manage_quality: true,
      close_quality_nonconformities: false,
      register_downtime: true,
      manage_downtime_reasons: false,
      correct_downtime: true,
    };
  } else if (role === 'viewer') {
    return {
      view_dashboards: true,
      register_production: false,
      manage_occurrences: false,
      view_occurrences: true,
      manage_cells: false,
      view_cells: true,
      manage_operators: false,
      view_operators: true,
      view_reports: true,
      ai_operations: false,
      view_ai: false,
      manage_automations: false,
      view_automations: true,
      manage_users: false,
      view_users: false,
      view_pcp: true,
      manage_pcp: false,
      view_manual_production: true,
      register_manual_production: false,
      view_routes: true,
      manage_routes: false,
      view_collection: true,
      traceability_collect: false,
      view_traceability: true,
      view_order_consultation: true,
      manage_lot_integrity: false,
      view_joinery: true,
      manage_joinery: false,
      view_oee: true,
      view_daily_summary: true,
      view_gamification: true,
      view_backups: false,
      manage_backups: false,
      view_integrity_logs: true,
      view_packaging: true,
      manage_packaging: false,
      view_shipping: true,
      manage_shipping: false,
      view_mes_alerts: true,
      resolve_mes_alerts: false,
      send_reports: false,
      schedule_reports: false,
      manage_report_recipients: false,
      view_report_delivery_logs: false,
      manage_email_settings: false,
      view_audit_logs: false,
      view_replacements: true,
      manage_replacements: false,
      approve_replacements: false,
      view_quality: true,
      manage_quality: false,
      close_quality_nonconformities: false,
      register_downtime: false,
      manage_downtime_reasons: false,
      correct_downtime: false,
    };
  } else {
    // operator / user
    return {
      view_dashboards: true,
      register_production: true,
      manage_occurrences: true,
      view_occurrences: true,
      manage_cells: false,
      view_cells: false,
      manage_operators: false,
      view_operators: false,
      view_reports: false,
      ai_operations: false,
      view_ai: false,
      manage_automations: false,
      view_automations: false,
      manage_users: false,
      view_users: false,
      view_pcp: false,
      manage_pcp: false,
      view_manual_production: true,
      register_manual_production: true,
      view_routes: false,
      manage_routes: false,
      view_collection: true,
      traceability_collect: true,
      view_traceability: true,
      view_order_consultation: true,
      manage_lot_integrity: true,
      view_joinery: true,
      manage_joinery: true,
      view_oee: false,
      view_daily_summary: false,
      view_gamification: true,
      view_backups: false,
      manage_backups: false,
      view_integrity_logs: true,
      view_packaging: true,
      manage_packaging: false,
      view_shipping: true,
      manage_shipping: false,
      view_mes_alerts: false,
      resolve_mes_alerts: false,
      send_reports: false,
      schedule_reports: false,
      manage_report_recipients: false,
      view_report_delivery_logs: false,
      manage_email_settings: false,
      view_audit_logs: false,
      view_replacements: true,
      manage_replacements: true,
      approve_replacements: false,
      view_quality: false,
      manage_quality: false,
      close_quality_nonconformities: false,
      register_downtime: true,
      manage_downtime_reasons: false,
      correct_downtime: false,
    };
  }
};
