import '@/styles/mes-reference.css';
import { useEffect, useMemo, useState } from 'react';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { useAuth } from '@/lib/AuthContext';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  BellRing,
  CalendarDays,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  Eye,
  Search,
  CheckCircle2,
  Layers3,
  RefreshCw,
} from 'lucide-react';
import MesDashboardCharts, { MesSparkline } from '@/components/traceability/MesDashboardCharts';
import { mesDashboardPeriod, summaryInMesPeriod, mesLatestSlice, mesAlertResponsible } from '@/components/traceability/mesDashboardPresentation';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { supabase } from '@/lib/supabaseClient';
import { MES_ALERT_QUERY_OPTIONS } from '@/lib/mesAlertQueryPolicy';
import { useOperationalAlertDiagnostics } from '@/hooks/useOperationalAlertDiagnostics';
import AlertDiagnosticStatus from '@/components/traceability/AlertDiagnosticStatus';
import { cn } from '@/lib/utils';
import OperationalAlertsPanel, {
  getAlertDate,
  getAlertSignature,
  getAlertTypeLabel,
  getStageDisplayName,
} from '@/components/traceability/OperationalAlertsPanel';
import { alertKind, alertPieceCount, buildDailyTrend, fetchMesAlerts, fetchMesAlertPage, countAlerts, formatAlertMessage, retainedPieceCount } from '@/lib/mesAlertsDashboard';
import MesAlertRules from '@/components/traceability/MesAlertRules';

function isActiveAlert(alert) {
  return alert?.resolved !== true;
}

function getSeverityLabel(severity) {
  if (severity === 'critical') return 'Crítico';
  if (severity === 'high') return 'Alto';
  if (severity === 'warning') return 'Advertência';
  if (severity === 'info') return 'Informativo';
  return severity || 'Sem gravidade';
}

function getSeverityBadgeClass(severity) {
  if (severity === 'critical') return 'bg-red-500/10 text-red-700 border-red-200 dark:text-red-300 dark:border-red-900/50';
  if (severity === 'high') return 'bg-rose-500/10 text-rose-700 border-rose-200 dark:text-rose-300 dark:border-rose-900/50';
  if (severity === 'warning') return 'bg-amber-500/10 text-amber-700 border-amber-200 dark:text-amber-300 dark:border-amber-900/50';
  return 'bg-slate-500/10 text-slate-700 border-slate-200 dark:text-slate-300 dark:border-slate-800';
}

function groupAlerts(alerts, getKey, getLabel) {
  const grouped = new Map();
  alerts.forEach((alert) => {
    const key = getKey(alert) || 'N/A';
    if (!grouped.has(key)) {
      grouped.set(key, {
        key,
        name: getLabel ? getLabel(key, alert) : key,
        count: 0,
        critical: 0,
        warning: 0,
        alerts: [],
      });
    }
    const item = grouped.get(key);
    item.count += alert._count ?? 1;
    item.alerts.push(alert);
    if (alert.severity === 'critical') item.critical += alert._count ?? 1;
    else if (alert.severity === 'warning') item.warning += alert._count ?? 1;
  });
  return Array.from(grouped.values()).sort((a, b) => b.count - a.count);
}

function KpiButton({ label, value, helper, icon: Icon, tone, color, sparkline, alerts, onOpen, select, serverFilter }) {
  return <button type="button" onClick={() => onOpen(label, helper, alerts, select, serverFilter)} className="mes-kpi" data-tone={tone} title={helper}>
    <span className="mes-kpi-icon" aria-hidden="true"><Icon /></span>
    <span className="mes-kpi-content"><span className="mes-kpi-label">{label}</span><strong>{value}</strong></span>
    <MesSparkline data={sparkline} color={color} />
    <span className="mes-kpi-caption">Registros por dia no período</span>
    <span className="sr-only">{helper} Ver detalhes</span>
  </button>;
}

function AlertMetadataGrid({ alert }) {
  const metadata = alert?.metadata || {};
  const items = [
    ['Lote Geral', metadata.general_lot_code],
    ['Pedido', metadata.order_number || metadata.client_lot_code || metadata.lot_code],
    ['Cliente', metadata.customer_name],
    ['Peças', metadata.piece_count || metadata.count],
    ['Operador', metadata.last_operator || metadata.operator_name],
    ['Máquina/Posto', metadata.last_machine || metadata.machine_name || metadata.station_name],
  ].filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '');

  if (!items.length) return null;

  return (
    <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-border/40 bg-muted/30 p-3 text-[11px] sm:grid-cols-3">
      {items.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
          <p className="mt-0.5 truncate font-bold text-foreground">{String(value)}</p>
        </div>
      ))}
    </div>
  );
}

function AlertCard({ alert, onOpen }) {
  const active = isActiveAlert(alert);
  const typeLabel = getAlertTypeLabel(alertKind(alert));
  return (
    <button
      type="button"
      onClick={() => onOpen(alert)}
      className={cn(
        'w-full rounded-2xl border p-4 text-left transition-all hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-primary/30',
        active ? 'border-amber-200/70 bg-amber-50/20 dark:border-amber-900/40 dark:bg-amber-950/10' : 'border-emerald-200/70 bg-emerald-50/20 dark:border-emerald-900/40 dark:bg-emerald-950/10'
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-foreground">{getStageDisplayName(alert.cell)}</span>
            <Badge variant="outline" className="text-[9px] uppercase">
              {typeLabel}
            </Badge>
            <Badge variant="outline" className={cn('text-[9px]', getSeverityBadgeClass(alert.severity))}>
              {getSeverityLabel(alert.severity)}
            </Badge>
          </div>
          <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-foreground">
            {formatAlertMessage(alert.message) || 'Alerta operacional sem mensagem detalhada.'}
          </p>
        </div>
        <div className="shrink-0 text-right text-[10px] text-muted-foreground">
          {getAlertDate(alert) || 'Sem data'}
          <p className="mt-1 font-mono">{active ? 'Ativo' : 'Resolvido'}</p>
        </div>
      </div>
      <AlertMetadataGrid alert={alert} />
      <p className="mt-3 truncate font-mono text-[10px] text-muted-foreground">
        Assinatura: {getAlertSignature(alert)}
      </p>
    </button>
  );
}

export default function MesAlertsDashboardPage() {
  const diagnostic = useOperationalAlertDiagnostics();
  const { user } = useAuth();
  const { context } = useSectorWorkspace() || {};
  const cacheScope = [user?.id, user?.permission_version, context?.id, context?.generation];
  const [scope, setScope] = useState(null);
  const [detailAlert, setDetailAlert] = useState(null);
  const [visibleCount, setVisibleCount] = useState(40);
  const [periodValue, setPeriodValue] = useState('7d');
  const [filterStatus, setFilterStatus] = useState('');
  const [latestIndex, setLatestIndex] = useState(0);
  const [latestPageSize, setLatestPageSize] = useState(5);
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const period = useMemo(() => mesDashboardPeriod(periodValue), [periodValue, dayKey]);
  const [filterValues, setFilters] = useState({ cell: '', severity: '', type: '', lot: '', search: '', responsible: '' });
  const filters = useMemo(() => ({ ...filterValues, ...(filterStatus && { resolved: filterStatus === 'resolved' }) }), [filterValues, filterStatus]);
  const sectorKey = `${context?.id}:${context?.generation}`;
  useEffect(() => { setScope(null); setDetailAlert(null); setVisibleCount(40); setPeriodValue('7d'); setFilterStatus(''); setLatestIndex(0); setFilters({ cell: '', severity: '', type: '', lot: '', search: '', responsible: '' }); }, [user?.id, user?.permission_version, sectorKey]);

  const { data: allAlerts = [], isLoading, isError, error, refetch, isFetching, dataUpdatedAt } = useQuery({
    queryKey: ['all-alerts-list', 'summary', ...cacheScope, filters],
    queryFn: ({ signal }) => fetchMesAlerts(supabase, signal, filters),
    ...MES_ALERT_QUERY_OPTIONS,
  });

  const { data: facetAlerts = [], refetch: refreshFacets, isError: facetsError } = useQuery({
    queryKey: ['all-alerts-list', 'facets', ...cacheScope],
    queryFn: ({ signal }) => fetchMesAlerts(supabase, signal, {}),
    ...MES_ALERT_QUERY_OPTIONS,
    refetchInterval: false,
    staleTime: 60000,
  });
  const responsibleOptions = [...new Set(facetAlerts.map(mesAlertResponsible).filter(Boolean))].sort();
  const alerts = useMemo(() => summaryInMesPeriod(allAlerts, period), [allAlerts, period]);
  const { data: latestPage, error: latestError, isPending: latestPending, refetch: refreshLatest } = useQuery({
    queryKey: ['all-alerts-list', 'latest', ...cacheScope, filters, period, Math.floor(latestIndex * latestPageSize / 40)],
    queryFn: ({ signal }) => fetchMesAlertPage(supabase, filters, Math.floor(latestIndex * latestPageSize / 40), signal, period),
    ...MES_ALERT_QUERY_OPTIONS,
  });
  const { data: scopePage, error: listError, isPending: listPending, refetch: refreshScope } = useQuery({
    enabled: !!scope,
    queryKey: ['all-alerts-list', 'page', ...cacheScope, filters, scope?.serverFilter, visibleCount, period],
    queryFn: ({ signal }) => fetchMesAlertPage(supabase, { ...filters, ...(scope?.serverFilter || {}) }, Math.floor(visibleCount / 40) - 1, signal, period),
    ...MES_ALERT_QUERY_OPTIONS,
  });
  const { data: allScopeSummary = [], isPending: scopeSummaryPending, isError: scopeSummaryError, refetch: refreshScopeSummary } = useQuery({
    queryKey: ['all-alerts-list', 'scope-summary', ...cacheScope, filters, scope?.serverFilter],
    enabled: !!scope,
    queryFn: ({ signal }) => fetchMesAlerts(supabase, signal, { ...filters, ...(scope?.serverFilter || {}) }),
    ...MES_ALERT_QUERY_OPTIONS,
  });
  const scopeSummary = useMemo(() => summaryInMesPeriod(allScopeSummary, period), [allScopeSummary, period]);
  const scopeTotalsReady = !scopeSummaryPending && !scopeSummaryError && !listError;
  const updateFilter = (key, value) => { setScope(null); setVisibleCount(40); setLatestIndex(0); setFilters(old => ({ ...old, [key]: value })); };
  const renderFilter = (key, label, placeholder, getValue, getLabel) => <label key={key}><span className="sr-only">{label}</span><select aria-label={label} value={filters[key]} onChange={event => updateFilter(key, event.target.value)}><option value="">{placeholder}</option>{[...new Set(facetAlerts.map(getValue).filter(Boolean).map(String))].sort().map(value => <option key={value} value={value}>{getLabel(value)}</option>)}</select></label>;
  const refreshAll = () => { refetch(); refreshLatest(); refreshFacets(); if (scope) { refreshScope(); refreshScopeSummary(); } };
  useEffect(() => { if (latestPage && latestIndex > 0 && latestIndex * latestPageSize >= latestPage.count) setLatestIndex(Math.max(0, Math.ceil(latestPage.count / latestPageSize) - 1)); }, [latestPage, latestIndex, latestPageSize]);
  const latestPages = Math.max(1, Math.ceil((latestPage?.count || 0) / latestPageSize));
  const latestPageStart = Math.max(0, Math.min(Math.floor(latestIndex / 3) * 3, latestPages - 3));
  const latestPageButtons = Array.from({ length: Math.min(3, latestPages) }, (_, index) => latestPageStart + index);
  const scopeAlerts = scope && !listError ? scopePage?.alerts || [] : [];
  useEffect(() => { setVisibleCount(40); }, [filters]);
  useEffect(() => {
    if (scopePage && visibleCount > 40 && visibleCount - 40 >= scopePage.count) setVisibleCount(Math.max(40, Math.ceil(scopePage.count / 40) * 40));
  }, [scopePage, visibleCount]);

  const dashboard = useMemo(() => {
    const activeAlerts = alerts.filter(isActiveAlert);
    const resolvedAlerts = alerts.filter((alert) => alert.resolved === true);
    const criticalAlerts = activeAlerts.filter((alert) => alert.severity === 'critical');
    const retainedPieces = retainedPieceCount(activeAlerts);

    return {
      activeAlerts,
      resolvedAlerts,
      criticalAlerts,
      retainedPieces,
      byType: groupAlerts(activeAlerts, alertKind, (key) => getAlertTypeLabel(key)),
      byCell: groupAlerts(activeAlerts, (alert) => alert.cell || 'Geral', (key) => getStageDisplayName(key)),
      bySeverity: groupAlerts(activeAlerts, (alert) => alert.severity || 'warning', (key) => getSeverityLabel(key)),
      trend: buildDailyTrend(alerts).slice(-(period?.days || 14)).map(day => ({ ...day, active: countAlerts(day.alerts.filter(isActiveAlert)), resolved: countAlerts(day.alerts.filter(alert => alert.resolved === true)), critical: countAlerts(day.alerts.filter(alert => isActiveAlert(alert) && alert.severity === 'critical')) })),
      statusData: [
        { key: 'active', name: 'Ativos', count: countAlerts(activeAlerts), alerts: activeAlerts },
        { key: 'resolved', name: 'Resolvidos', count: countAlerts(resolvedAlerts), alerts: resolvedAlerts },
      ],
    };
  }, [alerts, period]);

  const openScope = (title, subtitle, scopedAlerts = [], select, serverFilter = {}) => {
    const ids = new Set(scopedAlerts.map((alert) => alert.id));
    setVisibleCount(40);
    setScope({ title, subtitle, serverFilter, select: select || ((alert) => ids.has(alert.id)) });
  };

  const openChartScope = (payload, titlePrefix) => {
    const row = payload?.payload || payload?.activePayload?.[0]?.payload || payload;
    if (!row?.alerts) return;
    const select = titlePrefix === 'Tipo'
      ? (alert) => isActiveAlert(alert) && alertKind(alert) === row.key
      : titlePrefix === 'Situação'
        ? (alert) => row.key === 'active' ? isActiveAlert(alert) : !isActiveAlert(alert)
        : undefined;
    openScope(`${titlePrefix}: ${row.name}`, 'Alertas correspondentes à seleção e aos filtros atuais.', row.alerts, select, titlePrefix === 'Tipo' ? { type: row.key, resolved: false } : titlePrefix === 'Situação' ? { resolved: row.key === 'resolved' } : { day: row.key });
  };

  return (
    <div className="mes-reference mes-dashboard mx-auto max-w-[1700px]">
      <header className="mes-dashboard-header">
        <h1>Dashboard de Alertas MES</h1>
        <div className="mes-primary-filters">
          <label className="mes-period-control"><span>Período</span><CalendarDays aria-hidden="true" /><select aria-label="Período" value={periodValue} onChange={event => { setScope(null); setLatestIndex(0); setPeriodValue(event.target.value); }}><option value="7d">Últimos 7 dias</option><option value="14d">Últimos 14 dias</option><option value="today">Hoje</option><option value="all">Todo o histórico</option></select></label>
          {renderFilter('cell', 'Célula', 'Todas as células', alert => alert.cell, getStageDisplayName)}
          {renderFilter('type', 'Tipo', 'Todos os tipos', alertKind, getAlertTypeLabel)}
          <Button onClick={refreshAll} variant="outline" className="mes-refresh"><RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} /> Atualizar</Button>
        </div>
      </header>
      <div className="mes-secondary-filters" aria-label="Filtros dos alertas MES">
        <label className="mes-search"><Search aria-hidden="true" /><span className="sr-only">Pedido ou cliente</span><input aria-label="Pedido ou cliente" placeholder="Buscar por pedido, cliente ou descrição…" value={filters.search} onChange={event => updateFilter('search', event.target.value)} /></label>
        <label><span className="sr-only">Situação</span><select aria-label="Situação" value={filterStatus} onChange={event => { setScope(null); setLatestIndex(0); setFilterStatus(event.target.value); }}><option value="">Todas as situações</option><option value="active">Ativos</option><option value="resolved">Resolvidos</option></select></label>
        {renderFilter('severity', 'Gravidade', 'Todos os níveis', alert => alert.severity, getSeverityLabel)}
        <label title={!responsibleOptions.length ? "Nenhuma atribuição de responsável é informada nos registros MES." : undefined} className="mes-responsible-filter"><span className="sr-only">Responsável</span><select aria-label="Responsável" aria-describedby={!responsibleOptions.length ? "mes-responsible-help" : undefined} disabled={!responsibleOptions.length} value={filters.responsible} onChange={event => updateFilter('responsible', event.target.value)}><option value="">Todos os responsáveis</option>{responsibleOptions.map(name => <option key={name} value={name}>{name}</option>)}</select>{!responsibleOptions.length && <span id="mes-responsible-help" className="sr-only">Não há responsáveis informados nos registros MES. O último operador não representa uma atribuição de responsabilidade.</span>}</label>
        <details className="mes-more-filters"><summary><SlidersHorizontal aria-hidden="true" />Mais filtros{filters.lot && <span aria-label="Um filtro adicional aplicado">1</span>}</summary><div><p>Lote geral</p>{renderFilter('lot', 'Lote geral', 'Todos os lotes gerais', alert => alert.metadata?.general_lot_code, value => value)}</div></details>
      </div>
      {diagnostic.error && <AlertDiagnosticStatus diagnostic={diagnostic} />}
      {facetsError && <p className="mes-error" role="alert">Os filtros disponíveis não puderam ser atualizados.</p>}
      {isLoading ? <Card className="mes-loading"><RefreshCw className="h-5 w-5 animate-spin" /> Carregando dashboard de alertas…</Card> : isError ? <Card className="mes-error" role="alert"><p className="font-bold">Não foi possível carregar o dashboard de alertas.</p><p>{error?.message || 'Erro desconhecido ao consultar alert_logs.'}</p><Button onClick={refreshAll} variant="outline">Tentar novamente</Button></Card> : <>
        <section className="mes-kpi-grid" aria-label="Indicadores dos alertas MES">
          <KpiButton serverFilter={{ resolved: false }} label="Alertas ativos" value={countAlerts(dashboard.activeAlerts)} helper="Ocorrências ainda pendentes de ação." icon={BellRing} tone="rose" color="#ff4562" sparkline={dashboard.trend.map(day => day.active)} alerts={dashboard.activeAlerts} select={isActiveAlert} onOpen={openScope} />
          <KpiButton serverFilter={{ resolved: false, severity: 'critical' }} label="Críticos" value={countAlerts(dashboard.criticalAlerts)} helper="Atrasos, bloqueios ou falhas de maior impacto." icon={AlertCircle} tone="rose" color="#ff4562" sparkline={dashboard.trend.map(day => day.critical)} alerts={dashboard.criticalAlerts} select={alert => isActiveAlert(alert) && alert.severity === 'critical'} onOpen={openScope} />
          <KpiButton serverFilter={{ resolved: false, type: 'stuck_pieces_group' }} label="Peças retidas" value={dashboard.retainedPieces.toLocaleString('pt-BR')} helper="Soma informada nas retenções ativas; uma peça pode aparecer em mais de uma retenção." icon={Layers3} tone="violet" color="#9146f4" sparkline={dashboard.trend.map(day => retainedPieceCount(day.alerts.filter(isActiveAlert)))} alerts={dashboard.activeAlerts.filter(alert => alertKind(alert) === 'stuck_pieces_group')} select={alert => isActiveAlert(alert) && alertKind(alert) === 'stuck_pieces_group'} onOpen={openScope} />
          <KpiButton serverFilter={{ resolved: true }} label="Resolvidos" value={countAlerts(dashboard.resolvedAlerts)} helper="Alertas baixados manual ou automaticamente." icon={CheckCircle2} tone="green" color="#1dc89b" sparkline={dashboard.trend.map(day => day.resolved)} alerts={dashboard.resolvedAlerts} select={alert => alert.resolved === true} onOpen={openScope} />
        </section>
        <MesDashboardCharts dashboard={dashboard} onType={entry => openChartScope(entry, 'Tipo')} onStatus={entry => openChartScope(entry, 'Situação')} onCell={entry => { const row = entry?.payload || entry; openScope(`Célula: ${row.name}`, 'Alertas ativos nesta célula.', row.alerts, alert => isActiveAlert(alert) && (alert.cell || 'Geral') === row.key, { cell: row.key === 'Geral' ? '' : row.key, resolved: false }); }} onDay={entry => openChartScope(entry, 'Dia')} />
        <section className="mes-latest-panel" aria-label="Lista dos últimos alertas MES">
          <div className="mes-table-heading"><h2>Últimos alertas MES</h2>
            <nav className="mes-pagination" aria-label="Paginação dos últimos alertas MES">
              <span className="sr-only">{latestError ? 'Paginação indisponível: falha ao consultar os últimos alertas.' : latestPending ? 'Carregando paginação dos últimos alertas…' : `Página ${latestIndex + 1} de ${latestPages} · ${latestPage?.count ?? '—'} alertas`}</span>
              <Button size="sm" variant="ghost" aria-label="Anterior" disabled={latestIndex === 0 || latestPending || !!latestError} onClick={() => setLatestIndex(index => index - 1)}><ChevronLeft /></Button>
              {latestPending || latestError ? <span className="mes-current-page">—</span> : latestPageButtons.map(index => <Button key={index} size="sm" variant="ghost" aria-label={`Página ${index + 1}`} aria-current={index === latestIndex ? 'page' : undefined} className={index === latestIndex ? 'mes-current-page' : undefined} onClick={() => setLatestIndex(index)}>{index + 1}</Button>)}
              <Button size="sm" variant="ghost" aria-label="Próxima" disabled={latestPending || !!latestError || (latestIndex + 1) * latestPageSize >= (latestPage?.count || 0)} onClick={() => setLatestIndex(index => index + 1)}><ChevronRight /></Button>
              <select aria-label="Alertas por página" value={latestPageSize} onChange={event => { setLatestIndex(0); setLatestPageSize(Number(event.target.value)); }}>{[5, 10, 20, 40].map(size => <option key={size} value={size}>{size} por página</option>)}</select>
            </nav>
          </div>
          {latestError ? <p className="mes-error" role="alert">Falha ao consultar os últimos alertas. Clique em Atualizar.</p> : latestPending ? <p className="mes-loading" role="status">Carregando últimos alertas…</p> : !latestPage?.alerts.length ? <p className="mes-table-empty">Nenhum alerta encontrado para os filtros selecionados.</p> : <div className="mes-table-scroll" tabIndex={0} role="region" aria-label="Tabela de alertas; deslize para ver todas as colunas"><table aria-label="Últimos alertas MES"><thead><tr>{['Data/Hora', 'Pedido', 'Cliente', 'Célula', 'Tipo', 'Descrição', 'Situação', 'Nível', 'Responsável', 'Ações'].map(label => <th key={label}>{label}</th>)}</tr></thead><tbody>{mesLatestSlice(latestPage.alerts, latestIndex, latestPageSize).map(alert => <tr key={alert.id} data-level={alert.severity} data-status={alert.resolved ? 'resolved' : 'active'}><td className="mes-table-date">{getAlertDate(alert) || 'Sem data'}</td><td>{alert.metadata?.order_number || alert.metadata?.client_lot_code || alert.metadata?.lot_code || 'Não informado'}</td><td>{alert.metadata?.customer_name || 'Não informado'}</td><td>{getStageDisplayName(alert.cell)}</td><td>{getAlertTypeLabel(alertKind(alert))}</td><td className="mes-table-description"><p title={formatAlertMessage(alert.message)}>{formatAlertMessage(alert.message) || 'Alerta operacional sem mensagem detalhada.'}</p></td><td><span className={cn('mes-status-pill', alert.resolved ? 'is-resolved' : 'is-active')}><span />{alert.resolved ? 'Resolvido' : 'Ativo'}</span></td><td><span className={cn('mes-level-pill', `is-${alert.severity || 'info'}`)}><AlertTriangle aria-hidden="true" />{getSeverityLabel(alert.severity)}</span></td><td>{mesAlertResponsible(alert) || 'Não informado'}</td><td><Button size="icon" variant="ghost" data-alert-id={alert.id} aria-label={`Abrir detalhes: ${formatAlertMessage(alert.message) || getAlertTypeLabel(alertKind(alert))}`} onClick={() => setDetailAlert(alert)}><Eye aria-hidden="true" /></Button></td></tr>)}</tbody></table></div>}
        </section>
      </>}
      <footer className="mes-dashboard-footer"><p aria-live="polite">{!isLoading && !isError ? `${countAlerts(alerts)} alerta(s) no recorte · ` : ''}Atualização automática a cada 30 s{dataUpdatedAt ? ` · Atualizado às ${new Date(dataUpdatedAt).toLocaleTimeString('pt-BR')}` : ''}</p><div className="mes-footer-actions"><Link to="/alertas-mes"><BellRing />Voltar aos alertas</Link><details className="mes-dashboard-info"><summary>Critérios e regras</summary><div className="mes-info-body"><details className="mes-methodology"><summary>Como ler o período e a evolução dos alertas</summary><p>Os indicadores usam o resumo completo das células autorizadas. As linhas mostram os registros criados em cada dia e a situação atual desses registros; não representam o histórico de mudanças de situação. As peças retidas podem aparecer em mais de um grupo. O histórico completo mantém todos os totais; sua evolução exibe os últimos 14 dias.</p><p>Variação de registros do período: as minicurvas usam a data de criação dos alertas. Não há comparação percentual com o período anterior.</p>{!isLoading && !isError && <div className="mes-day-links">{dashboard.trend.map(row => <Button key={row.key} size="sm" variant="outline" onClick={() => openChartScope(row, 'Dia')}>{row.name}: {row.count}</Button>)}</div>}</details>
      <div className="mes-rules"><MesAlertRules /></div>
      {!diagnostic.error && <AlertDiagnosticStatus diagnostic={diagnostic} />}</div></details></div></footer>

      <Dialog open={!!scope} onOpenChange={(open) => { if (!open) setScope(null); }}>
        <DialogContent className="max-h-[88vh] max-w-4xl overflow-y-auto rounded-2xl border border-border/70 bg-card p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              {scope?.title || 'Detalhes dos alertas'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {scope?.subtitle || 'Alertas relacionados ao recorte selecionado no dashboard.'}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-3 py-2 sm:grid-cols-4">
            <div className="rounded-xl border border-border/60 p-3">
              <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Total</p>
              <p className="mt-1 font-mono text-2xl font-black">{listError || listPending ? '—' : scopePage?.count ?? '—'}</p>
            </div>
            <div className="rounded-xl border border-border/60 p-3">
              <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Ativos</p>
              <p className="mt-1 font-mono text-2xl font-black text-rose-600">{scopeTotalsReady ? countAlerts(scopeSummary.filter(isActiveAlert)) : '—'}</p>
            </div>
            <div className="rounded-xl border border-border/60 p-3">
              <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Críticos</p>
              <p className="mt-1 font-mono text-2xl font-black text-red-600">{scopeTotalsReady ? countAlerts(scopeSummary.filter(alert => alert.severity === 'critical')) : '—'}</p>
            </div>
            <div className="rounded-xl border border-border/60 p-3">
              <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Peças</p>
              <p className="mt-1 font-mono text-2xl font-black text-amber-600">{scopeTotalsReady ? scopeSummary.reduce((sum, alert) => sum + alertPieceCount(alert), 0) : '—'}</p>
            </div>
          </div>

          <div className="space-y-3">
            {listError ? <p role="alert">Falha ao consultar detalhes. Tente novamente.</p> : listPending ? <p>Carregando detalhes…</p> : scopeAlerts.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border/60 p-8 text-center text-sm text-muted-foreground">
                Nenhum alerta encontrado neste recorte.
              </p>
            ) : (
              scopeAlerts.slice(0, visibleCount).map((alert) => (
                <AlertCard key={alert.id || getAlertSignature(alert)} alert={alert} onOpen={setDetailAlert} />
              ))
            )}
          </div>

          <div className="flex gap-3"><Button variant="outline" disabled={listPending || !!listError || visibleCount <= 40} onClick={() => setVisibleCount(count => count - 40)}>Anterior</Button><span>Página {visibleCount / 40}</span><Button variant="outline" disabled={listPending || !!listError || visibleCount >= (scopePage?.count || 0)} onClick={() => setVisibleCount(count => count + 40)}>Próxima</Button></div>
          <div className="flex justify-end pt-2">
            <Button asChild className="rounded-xl bg-[#00522d] text-white hover:bg-[#004022]">
              <Link to="/alertas-mes">Abrir página Alerta MES</Link>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {detailAlert && <OperationalAlertsPanel key={detailAlert.id} detailsOnly detailAlert={detailAlert} onDetailClose={() => setDetailAlert(null)} />}
    </div>
  );
}
