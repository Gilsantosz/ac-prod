import '@/styles/settings-quality.css';
import { useEffect, useMemo, useState } from 'react';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { useAuth } from '@/lib/AuthContext';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  BellRing,
  CheckCircle2,
  Clock3,
  Factory,
  Filter,
  Layers3,
  RefreshCw,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ReferencePageHeader as PageHeader } from '@/components/design/ReferencePage';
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

const STATUS_COLORS = {
  active: '#ef4444',
  resolved: '#10b981',
};

const TYPE_COLORS = ['#ef4444', '#f59e0b', '#0ea5e9', '#8b5cf6', '#10b981', '#f97316', '#64748b'];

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

function ChartTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload || {};
  return (
    <div className="rounded-xl border border-border bg-card p-3 text-xs shadow-xl">
      <p className="font-bold text-foreground">{row.name || label}</p>
      <p className="mt-1 text-muted-foreground">{row.count || 0} alerta(s)</p>
      {row.critical > 0 && <p className="text-red-600">Críticos: {row.critical}</p>}
      {row.warning > 0 && <p className="text-amber-600">Advertências: {row.warning}</p>}
      <p className="mt-2 text-[10px] font-semibold uppercase tracking-wider text-primary">Clique para ver detalhes</p>
    </div>
  );
}

function KpiButton({ label, value, helper, icon: Icon, tone, alerts, onOpen, select, serverFilter }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(label, helper, alerts, select, serverFilter)}
      className="group rounded-2xl border border-border/60 bg-card p-4 text-left shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus:outline-none focus:ring-2 focus:ring-primary/30"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
          <p className="mt-1 text-3xl font-black text-foreground">{value}</p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{helper}</p>
        </div>
        <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', tone)}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
      <span className="mt-3 inline-flex text-[10px] font-bold uppercase tracking-wider text-primary opacity-0 transition-opacity group-hover:opacity-100">
        Ver detalhes
      </span>
    </button>
  );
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
  const [filters, setFilters] = useState({ cell: '', severity: '', type: '', lot: '', search: '' });
  const sectorKey = `${context?.id}:${context?.generation}`;
  useEffect(() => { setScope(null); setDetailAlert(null); setVisibleCount(40); setFilters({ cell: '', severity: '', type: '', lot: '', search: '' }); }, [user?.id, user?.permission_version, sectorKey]);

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
  const alerts = allAlerts;
  const { data: latestPage, error: latestError, isPending: latestPending, refetch: refreshLatest } = useQuery({
    queryKey: ['all-alerts-list', 'latest', ...cacheScope, filters],
    queryFn: ({ signal }) => fetchMesAlertPage(supabase, filters, 0, signal),
    ...MES_ALERT_QUERY_OPTIONS,
  });
  const { data: scopePage, error: listError, isPending: listPending, refetch: refreshScope } = useQuery({
    enabled: !!scope,
    queryKey: ['all-alerts-list', 'page', ...cacheScope, filters, scope?.serverFilter, visibleCount],
    queryFn: ({ signal }) => fetchMesAlertPage(supabase, { ...filters, ...(scope?.serverFilter || {}) }, Math.floor(visibleCount / 40) - 1, signal),
    ...MES_ALERT_QUERY_OPTIONS,
  });
  const { data: scopeSummary = [], isPending: scopeSummaryPending, isError: scopeSummaryError, refetch: refreshScopeSummary } = useQuery({
    queryKey: ['all-alerts-list', 'scope-summary', ...cacheScope, filters, scope?.serverFilter],
    enabled: !!scope,
    queryFn: ({ signal }) => fetchMesAlerts(supabase, signal, { ...filters, ...(scope?.serverFilter || {}) }),
    ...MES_ALERT_QUERY_OPTIONS,
  });
  const scopeTotalsReady = !scopeSummaryPending && !scopeSummaryError && !listError;
  const filterOptions = [
    ['cell', 'Célula', (alert) => alert.cell, getStageDisplayName],
    ['severity', 'Gravidade', (alert) => alert.severity, getSeverityLabel],
    ['type', 'Tipo', alertKind, getAlertTypeLabel],
    ['lot', 'Lote geral', (alert) => alert.metadata?.general_lot_code, (value) => value],
  ];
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
      trend: buildDailyTrend(alerts),
      statusData: [
        { key: 'active', name: 'Ativos', count: countAlerts(activeAlerts), alerts: activeAlerts },
        { key: 'resolved', name: 'Resolvidos', count: countAlerts(resolvedAlerts), alerts: resolvedAlerts },
      ],
    };
  }, [alerts]);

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
    <div className="reference-page reference-alert-dashboard mx-auto max-w-[1700px] space-y-4 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-col justify-between gap-4 xl:flex-row xl:items-end">
        <PageHeader
          title="Dashboard de Alertas MES"
          description="Visão executiva e interativa dos alertas ativos, críticos e resolvidos do chão de fábrica."
          icon={BarChart3}
        />
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" className="gap-2 rounded-xl border-border/60">
            <Link to="/alertas-mes"><BellRing className="h-4 w-4" /> Voltar aos alertas</Link>
          </Button>
          <Button onClick={() => { refetch(); refreshLatest(); refreshFacets(); if (scope) { refreshScope(); refreshScopeSummary(); } }} variant="outline" className="gap-2 rounded-xl border-border/60">
            <RefreshCw className={cn('h-4 w-4', isFetching && 'animate-spin')} /> Atualizar
          </Button>
        </div>
      </div>

      <Card className="grid gap-3 border-border/60 p-4 sm:grid-cols-2 xl:grid-cols-5">
        {filterOptions.map(([key, label, getValue, getLabel]) => (
          <label key={key} className="min-w-0 text-xs font-semibold text-muted-foreground">
            {label}
            <select aria-label={label} value={filters[key]} onChange={(event) => { setScope(null); setVisibleCount(40); setFilters((old) => ({ ...old, [key]: event.target.value })); }} className="mt-1.5 w-full rounded-xl border border-border bg-background p-2 text-foreground">
              <option value="">Todos</option>
              {[...new Set(facetAlerts.map(getValue).filter(Boolean).map(String))].sort().map((value) => <option key={value} value={value}>{getLabel(value)}</option>)}
            </select>
          </label>
        ))}
        <label className="min-w-0 text-xs font-semibold text-muted-foreground">
          Pedido ou cliente
          <input aria-label="Pedido ou cliente" placeholder="Pesquisar…" value={filters.search} onChange={(event) => { setScope(null); setVisibleCount(40); setFilters((old) => ({ ...old, search: event.target.value })); }} className="mt-1.5 w-full rounded-xl border border-border bg-background p-2 text-foreground" />
        </label>
      </Card>
      <AlertDiagnosticStatus diagnostic={diagnostic} />
      <MesAlertRules />
      {!isLoading && !isError && <p className="text-xs text-muted-foreground" aria-live="polite">
        {countAlerts(alerts)} alerta(s) no recorte · Atualização automática a cada 15 s{dataUpdatedAt ? ` · Atualizado às ${new Date(dataUpdatedAt).toLocaleTimeString('pt-BR')}` : ''}
      </p>}

      {isLoading ? (
        <Card className="flex items-center justify-center gap-3 border-border/60 py-20 text-sm text-muted-foreground">
          <RefreshCw className="h-5 w-5 animate-spin text-primary" /> Carregando dashboard de alertas…
        </Card>
      ) : isError ? (
        <Card className="border-red-200 bg-red-50/30 p-5 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/10 dark:text-red-300">
          <p className="font-bold">Não foi possível carregar o dashboard de alertas.</p>
          <p className="mt-1 text-xs">{error?.message || 'Erro desconhecido ao consultar alert_logs.'}</p>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <KpiButton
              serverFilter={{ resolved: false }} label="Alertas ativos"
              value={countAlerts(dashboard.activeAlerts)}
              helper="Ocorrências ainda pendentes de ação."
              icon={BellRing}
              tone="bg-rose-500/10 text-rose-600"
              alerts={dashboard.activeAlerts}
              select={isActiveAlert}
              onOpen={openScope}
            />
            <KpiButton
              serverFilter={{ resolved: false, severity: 'critical' }} label="Críticos"
              value={countAlerts(dashboard.criticalAlerts)}
              helper="Atrasos, bloqueios ou falhas de maior impacto."
              icon={AlertCircle}
              tone="bg-red-500/10 text-red-600"
              alerts={dashboard.criticalAlerts}
              select={(alert) => isActiveAlert(alert) && alert.severity === 'critical'}
              onOpen={openScope}
            />
            <KpiButton
              serverFilter={{ resolved: false, type: 'stuck_pieces_group' }} label="Peças retidas"
              value={dashboard.retainedPieces.toLocaleString('pt-BR')}
              helper="Soma informada nas retenções ativas; uma peça pode aparecer em mais de uma retenção."
              icon={Layers3}
              tone="bg-amber-500/10 text-amber-600"
              alerts={dashboard.activeAlerts.filter((alert) => alertKind(alert) === 'stuck_pieces_group')}
              select={(alert) => isActiveAlert(alert) && alertKind(alert) === 'stuck_pieces_group'}
              onOpen={openScope}
            />
            <KpiButton
              serverFilter={{ resolved: true }} label="Resolvidos"
              value={countAlerts(dashboard.resolvedAlerts)}
              helper="Alertas baixados manual ou automaticamente."
              icon={CheckCircle2}
              tone="bg-emerald-500/10 text-emerald-600"
              alerts={dashboard.resolvedAlerts}
              select={(alert) => alert.resolved === true}
              onOpen={openScope}
            />

            <Card className="border-border/60 p-4">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-extrabold text-foreground">Alertas ativos por tipo</h2>
                  <p className="mt-1 text-xs text-muted-foreground">Clique em uma barra para abrir os detalhes daquele tipo de alerta.</p>
                </div>
                <Badge variant="outline" className="gap-1 text-[10px]"><Filter className="h-3 w-3" /> Interativo</Badge>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashboard.byType} margin={{ top: 8, right: 16, bottom: 0, left: -18 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border/60" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} axisLine={false} tickLine={false} interval={0} angle={-12} textAnchor="end" height={54} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip content={<ChartTooltip />} />
                    <Bar dataKey="count" radius={[8, 8, 0, 0]} onClick={(entry) => openChartScope(entry, 'Tipo')}>
                      {dashboard.byType.map((entry, index) => (
                        <Cell key={entry.key} cursor="pointer" fill={TYPE_COLORS[index % TYPE_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {dashboard.byType.map((row) => <Button key={row.key} size="sm" variant="outline" onClick={() => openChartScope(row, 'Tipo')}>{row.name}: {row.count}</Button>)}
                {!dashboard.byType.length && <p className="text-xs text-muted-foreground">Nenhum alerta ativo neste recorte.</p>}
              </div>
            </Card>

            <Card className="border-border/60 p-4">
              <div className="mb-4">
                <h2 className="text-sm font-extrabold text-foreground">Situação dos alertas</h2>
                <p className="mt-1 text-xs text-muted-foreground">Clique na fatia para ver ativos ou resolvidos.</p>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={dashboard.statusData}
                      dataKey="count"
                      nameKey="name"
                      innerRadius={70}
                      outerRadius={108}
                      paddingAngle={4}
                      onClick={(entry) => openChartScope({ payload: entry }, 'Situação')}
                    >
                      {dashboard.statusData.map((entry) => (
                        <Cell key={entry.key} cursor="pointer" fill={STATUS_COLORS[entry.key]} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-2 gap-3 text-xs">
                {dashboard.statusData.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => openScope(`Situação: ${item.name}`, 'Alertas na situação selecionada.', item.alerts, (alert) => item.key === 'active' ? isActiveAlert(alert) : !isActiveAlert(alert), { resolved: item.key === 'resolved' })}
                    className="rounded-xl border border-border/60 p-3 text-left transition-colors hover:bg-muted/50"
                  >
                    <span className="flex items-center gap-2 font-bold text-foreground">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ background: STATUS_COLORS[item.key] }} />
                      {item.name}
                    </span>
                    <span className="mt-1 block font-mono text-lg font-black">{item.count}</span>
                  </button>
                ))}
              </div>
            </Card>
          </div>

          <div className="reference-alert-charts grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Card className="border-border/60 p-4">
              <div className="mb-4">
                <h2 className="text-sm font-extrabold text-foreground">Células com mais alertas</h2>
                <p className="mt-1 text-xs text-muted-foreground">Use para enxergar onde o fluxo produtivo está prendendo.</p>
              </div>
              <div className="space-y-2.5">
                {dashboard.byCell.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border/60 p-5 text-center text-xs text-muted-foreground">Sem alertas ativos por célula.</p>
                ) : dashboard.byCell.map((cell, index) => (
                  <button
                    key={cell.key}
                    type="button"
                    onClick={() => openScope(`Célula: ${cell.name}`, 'Alertas ativos nesta célula.', cell.alerts, (alert) => isActiveAlert(alert) && (alert.cell || 'Geral') === cell.key, { cell: cell.key === 'Geral' ? '' : cell.key, resolved: false })}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-border/60 p-3 text-left transition-colors hover:bg-muted/50"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-xs font-black text-primary">{index + 1}</span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-bold text-foreground">{cell.name}</span>
                        <span className="text-[10px] text-muted-foreground">{cell.critical} crítico(s)</span>
                      </span>
                    </span>
                    <Badge className="font-mono" variant="outline">{cell.count}</Badge>
                  </button>
                ))}
              </div>
            </Card>

            <Card className="border-border/60 p-4">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-extrabold text-foreground">Evolução dos alertas</h2>
                  <p className="mt-1 text-xs text-muted-foreground">Clique no dia para ver os alertas gerados naquele período.</p>
                </div>
                <Badge variant="outline" className="gap-1 text-[10px]"><Clock3 className="h-3 w-3" /> 14 dias · Brasília</Badge>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={dashboard.trend} margin={{ top: 8, right: 16, bottom: 0, left: -18 }} onClick={(entry) => openChartScope(entry, 'Dia')}>
                    <defs>
                      <linearGradient id="mesAlertsTrend" x1="0" x2="0" y1="0" y2="1">
                        <stop offset="5%" stopColor="#ef4444" stopOpacity={0.45} />
                        <stop offset="95%" stopColor="#ef4444" stopOpacity={0.04} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border/60" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip content={<ChartTooltip />} />
                    <Area type="monotone" dataKey="count" stroke="#ef4444" fill="url(#mesAlertsTrend)" strokeWidth={2.5} activeDot={{ r: 6, cursor: 'pointer' }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          <details className="rounded-xl border border-border/60 p-3 text-xs">
            <summary className="cursor-pointer font-semibold">Ver evolução em lista e abrir um dia</summary>
            <div className="mt-3 flex flex-wrap gap-2">{dashboard.trend.map((row) => <Button key={row.key} size="sm" variant="outline" onClick={() => openChartScope(row, 'Dia')}>{row.name}: {row.count}</Button>)}</div>
          </details>
          <Card className="border-border/60 p-5">
            <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-sm font-extrabold text-foreground">Últimos alertas MES</h2>
                <p className="mt-1 text-xs text-muted-foreground">Clique em uma linha para abrir o detalhe do alerta.</p>
              </div>
              <Button asChild variant="outline" size="sm" className="gap-2 rounded-xl">
                <Link to="/alertas-mes"><Factory className="h-4 w-4" /> Abrir central operacional</Link>
              </Button>
            </div>
            {facetsError && <p role="alert">Os filtros disponíveis não puderam ser atualizados.</p>}
            {latestError ? <p role="alert">Falha ao consultar os últimos alertas. Clique em Atualizar.</p> : latestPending ? <p>Carregando últimos alertas…</p> : !latestPage?.alerts.length && <p className="py-8 text-center text-sm text-muted-foreground">Nenhum alerta encontrado para os filtros selecionados.</p>}
            <div className="lf-reference-table-wrap"><table aria-label="Últimos alertas MES"><thead><tr>{['Alerta / origem', 'Célula', 'Gravidade', 'Situação', 'Data', 'Ações'].map(label => <th key={label} className="text-left">{label}</th>)}</tr></thead><tbody>{(latestError ? [] : latestPage?.alerts || []).slice(0, 8).map(alert => <tr key={alert.id || getAlertSignature(alert)} className="border-t border-border/50"><td><p className="font-semibold">{getAlertTypeLabel(alertKind(alert))}</p><p className="max-w-md text-xs text-muted-foreground">{formatAlertMessage(alert.message) || 'Alerta operacional sem mensagem detalhada.'}</p><span className="text-[10px] text-muted-foreground">{getAlertSignature(alert)}</span></td><td>{getStageDisplayName(alert.cell)}</td><td><Badge variant="outline" className={getSeverityBadgeClass(alert.severity)}>{getSeverityLabel(alert.severity)}</Badge></td><td><Badge variant="outline">{isActiveAlert(alert) ? 'Ativo' : 'Resolvido'}</Badge></td><td className="whitespace-nowrap">{getAlertDate(alert) || 'Sem data'}</td><td><Button size="sm" variant="outline" data-alert-id={alert.id} aria-label={`Abrir detalhes: ${formatAlertMessage(alert.message) || getAlertTypeLabel(alertKind(alert))}`} onClick={() => setDetailAlert(alert)}>Detalhes</Button></td></tr>)}</tbody></table></div>
          </Card>
        </>
      )}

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
