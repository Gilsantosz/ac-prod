import RecordDateInput from '@/components/records/RecordDateInput';
import '@/styles/workspace-civil-dates.css';
import { ReferencePageHeader } from '@/components/design/ReferencePage';
import '@/styles/settings-quality.css';
import '@/styles/quality-reference-v3.css';
import GradientBarShape from '@/components/ui/GradientBarShape';
import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { QualityInspections, QualityActionRegister } from '@/components/quality/QualityInspectionViews';
import { useQuery } from '@tanstack/react-query';
import {
  ShieldAlert, BarChart3,
  RefreshCw, Layers,
  PieChart as PieIcon, Activity, Target, ClipboardList,
  CheckCircle2, AlertOctagon, Factory, TrendingDown, Loader2,
  Calendar, ChevronDown, LayoutGrid, SlidersHorizontal, ExternalLink, Info, Filter
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis,
  Tooltip, Legend, CartesianGrid, PieChart, Pie, Cell, LabelList
} from 'recharts';
import { useAuth } from '@/lib/AuthContext';
import { canUserViewRoute, hasUserPermission } from '@/config/appRoutes';
import { getQualityDashboardMetrics, resolveQualityPeriod } from '@/lib/qualityService';
import PageInsightsButton from '@/components/reports/PageInsightsButton';
import { qualityPageInsights } from '@/lib/pageInsights';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import { createQualityReportDefinition } from '@/lib/reports/qualityReportDefinition';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import QualityControlCharts from '@/components/quality/QualityControlCharts';
import QualityDefectCatalogTab from '@/components/quality/QualityDefectCatalogTab';
import NonconformitiesListTab from '@/components/quality/NonconformitiesListTab';
import QualityChartDetailsModal from '@/components/quality/QualityChartDetailsModal';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';

const QUALITY_PERIOD_LABELS = {
  today: 'Hoje',
  '7d': 'Últimos 7 dias',
  '30d': 'Últimos 30 dias',
  month: 'Este mês',
};

const SIX_M_COLORS = {
  'Máquina': '#f59e0b',
  'Método': '#3b82f6',
  'Material': '#ef4444',
  'Mão de obra': '#8b5cf6',
  'Medição': '#06b6d4',
  'Meio ambiente': '#10b981'
};

function QualityKpiCard({ icon: Icon, label, value, helper, tone }) {
  return (
    <div className="reference-quality-kpi relative overflow-hidden rounded-xl border border-border/60 bg-card p-4">
      <div className={`absolute inset-x-0 top-0 h-1 ${tone}`} />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10px] font-extrabold uppercase tracking-wider text-muted-foreground">{label}</p>
          <p className="mt-2 text-3xl font-black tracking-tight text-foreground">{value}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">{helper}</p>
        </div>
        <div className="rounded-xl bg-secondary/60 p-2.5 text-muted-foreground transition-colors group-hover:text-foreground">
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}

export default function QualityPage({ initialTab = 'pareto' }) {
  const { user } = useAuth();
  const { context: sector } = useSectorWorkspace();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const activeTab = ['pareto', 'ncs', 'spc', 'catalog'].includes(searchParams.get('tab')) ? searchParams.get('tab') : initialTab;
  const section = activeTab === 'spc' && ['inspections', 'actions'].includes(searchParams.get('view')) ? searchParams.get('view') : 'charts';
  const specialized = activeTab === 'spc' || activeTab === 'ncs';
  const setActiveTab = (tab, view, nc) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab); next.delete('view'); next.delete('nc'); next.delete('code');
    if (view) next.set('view', view);
    if (nc) { next.set('nc', nc.id); next.set('code', nc.nc_code); }
    navigate({ pathname: tab === activeTab ? pathname : '/qualidade', search: next.toString() });
  };
  const [severity, setSeverity] = useState('all');
  const [timeRange, setTimeRange] = useState('30d'); // '7d' | 'today' | '30d' | 'month'
  const [selectedCell, setSelectedCell] = useState('all');
  const sectorCells = sector?.cells || [];
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const invalidDates = Boolean(dateFrom && dateTo && dateFrom > dateTo);
  const selectedPeriod = useMemo(() => resolveQualityPeriod({ period: timeRange, dateFrom, dateTo }), [timeRange, dateFrom, dateTo]);
  const [showFilterModal, setShowFilterModal] = useState(false);
  const [detailsModalState, setDetailsModalState] = useState({ open: false, chartType: null });

  const userPermissions = {
    manage_quality: hasUserPermission(user, 'manage_quality'),
    traceability_collect: hasUserPermission(user, 'traceability_collect'),
    close_quality_nonconformities: hasUserPermission(user, 'manage_quality') && hasUserPermission(user, 'close_quality_nonconformities'),
    admin: user?.role === 'admin'
  };

  const {
    data: metrics = {},
    error: metricsError,
    isError: metricsIsError,
    isFetching,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ['quality-metrics', sector?.id, sector?.generation, user?.id, user?.permission_version, timeRange, selectedCell, dateFrom, dateTo],
    queryFn: () => getQualityDashboardMetrics({
      period: timeRange, dateFrom: dateFrom || null, dateTo: dateTo || null,
      cellName: selectedCell !== 'all' ? selectedCell : null
    }),
    enabled: !invalidDates && activeTab !== 'catalog',
    refetchInterval: 20_000,
    staleTime: 10_000,
    retry: 1,
  });

  const periodLabel = dateFrom || dateTo
    ? `${metrics.period?.from || dateFrom || 'Início'} a ${metrics.period?.to || dateTo || 'Hoje'}`
    : QUALITY_PERIOD_LABELS[timeRange];

  const qualityReport = useMemo(() => createQualityReportDefinition({
    metrics,
    filters: {
      periodLabel,
      cell: selectedCell,
    },
    generatedBy: user?.name || user?.email || '',
  }), [metrics, selectedCell, periodLabel, user?.email, user?.name]);

  const openChartDetails = (chartType) => {
    setDetailsModalState({ open: true, chartType });
  };

  const cellSelect = <select aria-label="Célula da qualidade" value={selectedCell} onChange={event => setSelectedCell(event.target.value)}><option value="all">{activeTab === 'ncs' ? 'Todos os postos' : 'Todas as células'}</option>{sectorCells.map(cell => <option key={cell.id} value={cell.name}>{cell.name}</option>)}</select>;
  return (
    <div className={'reference-page reference-quality p-4 md:p-6 space-y-4 max-w-[1700px] mx-auto' + (specialized ? ' quality-reference-workspace' : '')} data-quality-page={activeTab}>
      {specialized && <header className="quality-workspace-head">
        <span className="quality-title-icon" aria-hidden="true"><LayoutGrid /></span>
        <div className="quality-workspace-title"><p>Qualidade</p><h1>{activeTab === 'spc' ? 'Controle Estatístico' : 'Não Conformidades & 5W2H'}</h1></div>
        <div className="quality-workspace-filters"><select aria-label="Selecionar período do dashboard" value={dateFrom || dateTo ? 'custom' : timeRange} onChange={event => { setTimeRange(event.target.value); setDateFrom(''); setDateTo(''); }}>
          {(dateFrom || dateTo) && <option value="custom" disabled>Período personalizado</option>}{Object.entries(QUALITY_PERIOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
          <div className="quality-workspace-dates workspace-civil-dates" title={activeTab === 'ncs' ? 'Período de abertura das não conformidades' : 'Período das inspeções'}><Calendar aria-hidden="true" />
            <RecordDateInput label="Data inicial da qualidade" max={dateTo || selectedPeriod.display.to} value={dateFrom || selectedPeriod.display.from} onChange={setDateFrom} /><span>–</span>
            <RecordDateInput label="Data final da qualidade" min={dateFrom || selectedPeriod.display.from} value={dateTo || selectedPeriod.display.to} onChange={setDateTo} />
          </div>
          {activeTab === 'spc' ? cellSelect : <select aria-label="Severidade da não conformidade" value={severity} onChange={event => setSeverity(event.target.value)}>{[['all','Severidade: todas'],['critical','Crítica'],['high','Alta'],['medium','Média'],['low','Baixa']].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select>}
        </div>
      </header>}
      {/* Cabeçalho Superior */}
      {!specialized && <ReferencePageHeader eyebrow="Gestão da qualidade" title={activeTab === 'ncs' ? 'Não Conformidades & 5W2H' : activeTab === 'spc' ? 'Controle Estatístico' : activeTab === 'catalog' ? 'Catálogo 6M' : 'Qualidade'} description="Indicadores, não conformidades e melhoria contínua por célula." icon={ShieldAlert} actions={activeTab !== 'catalog' &&
        <div className="flex flex-wrap items-center gap-2">
          <PageInsightsButton title="Insights da Qualidade" contextLabel={`${periodLabel} · ${selectedCell === 'all' ? 'Todas as células' : selectedCell}`} revision={`${timeRange}/${dateFrom}/${dateTo}/${selectedCell}`} disabled={isLoading || metricsIsError || invalidDates} generate={() => qualityPageInsights(metrics)} />
          {/* Seletor de Período */}
          <div className="relative">
            <select
              value={timeRange}
              onChange={(e) => { setTimeRange(e.target.value); setDateFrom(''); setDateTo(''); }}
              aria-label="Selecionar período do dashboard"
              className="h-10 pl-9 pr-8 bg-card border border-border/70 rounded-xl text-xs font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-amber-500/20 shadow-sm appearance-none cursor-pointer"
            >
              <option value="7d">Últimos 7 dias</option>
              <option value="today">Hoje</option>
              <option value="30d">Últimos 30 dias</option>
              <option value="month">Este Mês</option>
            </select>
            <Calendar className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <ChevronDown className="w-4 h-4 text-muted-foreground absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-border/70 bg-card px-2"><input type="date" aria-label="Data inicial da qualidade" max={dateTo || selectedPeriod.display.to} value={dateFrom || selectedPeriod.display.from} onChange={event => setDateFrom(event.target.value)} className="h-9 min-w-0 max-w-[130px] bg-transparent text-xs" /><span className="text-xs text-muted-foreground">–</span><input type="date" aria-label="Data final da qualidade" min={dateFrom || selectedPeriod.display.from} value={dateTo || selectedPeriod.display.to} onChange={event => setDateTo(event.target.value)} className="h-9 min-w-0 max-w-[130px] bg-transparent text-xs" /></div>
          <select aria-label="Célula da qualidade" value={selectedCell} onChange={event => setSelectedCell(event.target.value)} className="h-10 max-w-full rounded-xl border border-border/70 bg-card px-3 text-xs font-semibold">
            <option value="all">Todas as células</option>{sectorCells.map(cell => <option key={cell.id} value={cell.name}>{cell.name}</option>)}
          </select>
          {/* Botão de Filtro */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowFilterModal(true)}
            className="h-10 w-10 p-0 rounded-xl border-border/70 text-foreground flex items-center justify-center shadow-sm"
            title="Filtros da Qualidade"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </Button>

          <ExportReportMenu
            report={qualityReport}
            disabled={isLoading || metricsIsError || invalidDates}
            className="h-10 rounded-xl border-border/70 text-xs font-bold"
          />

          {/* Atualizar */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isFetching || invalidDates}
            className="h-10 rounded-xl border-border/70 text-xs font-bold flex items-center gap-1.5 shadow-sm"
          >
            <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
            {isFetching ? 'Atualizando...' : 'Atualizar'}
          </Button>
        </div>
      } />}

      {invalidDates && <p role="alert" className="text-sm text-destructive">A data final deve ser igual ou posterior à data inicial.</p>}
      {metricsIsError && activeTab !== 'catalog' && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-rose-500/30 bg-rose-500/[0.04] p-5">
          <div className="flex items-start gap-3">
            <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <p className="text-sm font-extrabold text-foreground">Falha ao atualizar os indicadores de Qualidade</p>
              <p className="mt-1 text-xs text-muted-foreground">{metricsError?.message || 'Não foi possível consultar os dados.'}</p>
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={invalidDates} onClick={() => refetch()} className="rounded-xl gap-2">
            <RefreshCw className="h-4 w-4" />
            Tentar novamente
          </Button>
        </div>
      )}

      {/* Cards Principais de Indicadores */}
      {activeTab === 'pareto' && (isLoading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-border/60 bg-card py-10 text-sm text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          Consolidando indicadores de Qualidade...
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-6 gap-3">
          <QualityKpiCard
            icon={Target}
            label="First Pass Yield"
            value={Number(metrics.approvedReadings || 0) + Number(metrics.rejectedReadings || 0) > 0 ? `${metrics.fpy ?? 0}%` : '—'}
            helper="Aprovadas na primeira passagem"
            tone="bg-emerald-500"
          />
          <QualityKpiCard
            icon={TrendingDown}
            label="Taxa de reprovação"
            value={`${metrics.rejectionRate ?? 0}%`}
            helper={`${metrics.rejectedReadings ?? 0} leituras reprovadas`}
            tone="bg-rose-500"
          />
          <QualityKpiCard
            icon={ShieldAlert}
            label="NCs abertas"
            value={(metrics.openNCs ?? 0).toLocaleString('pt-BR')}
            helper="Exigem contenção ou plano de ação"
            tone="bg-amber-500"
          />
          <QualityKpiCard
            icon={ClipboardList}
            label="Defeitos registrados"
            value={(metrics.totalDefects ?? 0).toLocaleString('pt-BR')}
            helper={`${metrics.totalNCs ?? 0} não conformidade(s)`}
            tone="bg-violet-500"
          />
          <QualityKpiCard
            icon={CheckCircle2}
            label="Taxa de encerramento"
            value={`${metrics.closureRate ?? 100}%`}
            helper={`${metrics.closedNCs ?? 0} NC(s) encerrada(s)`}
            tone="bg-sky-500"
          />
          <QualityKpiCard
            icon={AlertOctagon}
            label="Críticas em aberto"
            value={(metrics.criticalNCs ?? 0).toLocaleString('pt-BR')}
            helper={`Principal defeito: ${metrics.topDefect || '—'}`}
            tone="bg-red-600"
          />
        </div>
      ))}

      {/* Navegação por Abas (Sub-header Pills) */}
      {!specialized && <div className="reference-quality-tabs flex p-1 bg-card rounded-lg border border-border/60 text-xs font-bold overflow-x-auto" role="group" aria-label="Áreas da qualidade">
        <button
          type="button"
          aria-pressed={activeTab === 'pareto'}
          onClick={() => setActiveTab('pareto')}
          className={`px-4 py-2.5 rounded-xl transition-colors flex items-center gap-2 whitespace-nowrap ${
            activeTab === 'pareto' ? 'bg-primary text-primary-foreground font-bold' : 'text-muted-foreground hover:bg-background/40'
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          Pareto de Defeitos & 6M
        </button>

        <button
          type="button"
          aria-pressed={activeTab === 'ncs'}
          onClick={() => setActiveTab('ncs')}
          className={`px-4 py-2.5 rounded-xl transition-colors flex items-center gap-2 whitespace-nowrap ${
            activeTab === 'ncs' ? 'bg-primary text-primary-foreground font-bold' : 'text-muted-foreground hover:bg-background/40'
          }`}
        >
          <ShieldAlert className="w-4 h-4" />
          Não Conformidades & 5W2H{metrics.openNCs != null ? ` (${metrics.openNCs})` : ''}
        </button>

        <button
          type="button"
          aria-pressed={activeTab === 'spc'}
          onClick={() => setActiveTab('spc')}
          className={`px-4 py-2.5 rounded-xl transition-colors flex items-center gap-2 whitespace-nowrap ${
            activeTab === 'spc' ? 'bg-primary text-primary-foreground font-bold' : 'text-muted-foreground hover:bg-background/40'
          }`}
        >
          <Activity className="w-4 h-4" />
          Controle Estatístico (Cartas p & u)
        </button>

        <button
          type="button"
          aria-pressed={activeTab === 'catalog'}
          onClick={() => setActiveTab('catalog')}
          className={`px-4 py-2.5 rounded-xl transition-colors flex items-center gap-2 whitespace-nowrap ${
            activeTab === 'catalog' ? 'bg-primary text-primary-foreground font-bold' : 'text-muted-foreground hover:bg-background/40'
          }`}
        >
          <Layers className="w-4 h-4" />
          Catálogo 6M
        </button>
      </div>}
      {activeTab === 'spc' && <nav className="quality-workspace-tabs" aria-label="Controle da qualidade">
        {[['charts','Cartas p & u'],['ncs','Não conformidades'],['inspections','Inspeções'],['actions','Ações']].map(([value,label]) => <button type="button" key={value} aria-pressed={section === value} onClick={() => value === 'ncs' ? setActiveTab('ncs') : setActiveTab('spc', value === 'charts' ? null : value)}>{label}</button>)}
        {canUserViewRoute(user, '/oee') && <Button asChild variant="ghost" size="sm"><Link to="/qualidade/controle-estatistico/oee">OEE</Link></Button>}
      </nav>}

      {/* Conteúdo da Aba 1: PARETO DE DEFEITOS & 6M */}
      {activeTab === 'pareto' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Card 1: Gráfico de Pareto de Defeitos (80/20) */}
          <div className="lg:col-span-2 rounded-2xl border border-white/60 dark:border-white/10 bg-white/80 dark:bg-card/75 backdrop-blur-md p-5 sm:p-6 space-y-4 shadow-[0_8px_30px_rgb(0,0,0,0.06)] dark:shadow-[0_8px_30px_rgb(0,0,0,0.25)] flex flex-col justify-between transition-all">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                  <BarChart3 className="w-5 h-5 text-amber-500" />
                  Gráfico de Pareto de Defeitos (80/20)
                  <span title="Barras representam contagem em ordem decrescente; linha vermelha indica percentual acumulado.">
                    <Info className="w-3.5 h-3.5 text-muted-foreground/70 cursor-pointer hover:text-foreground" />
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Barras representam a contagem de refugos em ordem decrescente; a linha vermelha representa o percentual acumulado.
                </p>
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={() => openChartDetails('pareto')}
                className="h-8 px-3 rounded-lg border-border/70 text-xs font-bold flex items-center gap-1 shrink-0"
              >
                Ver detalhes
                <ExternalLink className="w-3 h-3 ml-0.5" />
              </Button>
            </div>

            {isLoading ? (
              <div className="h-72 flex items-center justify-center text-xs text-muted-foreground">Carregando dados de Pareto...</div>
            ) : !metrics.paretoData || metrics.paretoData.length === 0 ? (
              <div className="h-72 flex items-center justify-center text-xs text-muted-foreground">Sem dados de defeitos para exibição.</div>
            ) : (
              <div className="h-72 w-full pt-2">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={metrics.paretoData} margin={{ top: 20, right: 15, left: -20, bottom: 20 }}>
                    <defs>
                      <linearGradient id="paretoBarGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#f59e0b" />
                        <stop offset="100%" stopColor="#d97706" />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                    <XAxis dataKey="defect" tick={{ fontSize: 11 }} interval={0} angle={-10} textAnchor="end" />
                    <YAxis yAxisId="left" tick={{ fontSize: 11 }} allowDecimals={false} label={{ value: 'Quantidade de Ocorrências', angle: -90, position: 'insideLeft', fontSize: 10 }} />
                    <YAxis yAxisId="right" orientation="right" domain={[0, 100]} tick={{ fontSize: 11 }} label={{ value: '% Acumulado', angle: 90, position: 'insideRight', fontSize: 10 }} />
                    <Tooltip contentStyle={{ background: 'hsl(var(--card) / 0.92)', backdropFilter: 'blur(8px)', border: '1px solid hsl(var(--border) / 0.7)', borderRadius: '12px', fontSize: '12px', boxShadow: '0 8px 24px rgba(0,0,0,0.12)' }} />
                    <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
                    <Bar shape={<GradientBarShape />} yAxisId="left" dataKey="count" name="Quantidade de Ocorrências" fill="url(#paretoBarGrad)" radius={[6, 6, 0, 0]}>
                      <LabelList dataKey="count" position="top" style={{ fontSize: '11px', fontWeight: 'bold', fill: '#d97706' }} />
                    </Bar>
                    <Line yAxisId="right" type="monotone" dataKey="cumulativePercentage" name="% Acumulado" stroke="#ef4444" strokeWidth={2.5} dot={{ r: 5, fill: '#ef4444' }}>
                      <LabelList dataKey="cumulativePercentage" position="top" formatter={(val) => `${val}%`} style={{ fontSize: '11px', fontWeight: 'bold', fill: '#ef4444' }} />
                    </Line>
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Card 2: Categorias Ishikawa (6M) */}
          <div className="rounded-2xl border border-white/60 dark:border-white/10 bg-white/80 dark:bg-card/75 backdrop-blur-md p-5 sm:p-6 space-y-4 shadow-[0_8px_30px_rgb(0,0,0,0.06)] dark:shadow-[0_8px_30px_rgb(0,0,0,0.25)] flex flex-col justify-between transition-all">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                  <PieIcon className="w-5 h-5 text-indigo-500" />
                  Categorias Ishikawa (6M)
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Distribuição das causas de refugos entre os 6M industriais.
                </p>
              </div>

              <Button
                variant="outline"
                size="sm"
                onClick={() => openChartDetails('ishikawa')}
                className="h-8 px-3 rounded-lg border-border/70 text-xs font-bold flex items-center gap-1 shrink-0"
              >
                Ver detalhes
                <ExternalLink className="w-3 h-3 ml-0.5" />
              </Button>
            </div>

            <div className="relative h-64 w-full flex items-center justify-center">
              {metrics.sixMData && metrics.sixMData.some((item) => item.value > 0) ? (
                <>
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={metrics.sixMData}
                        cx="50%"
                        cy="50%"
                        innerRadius={55}
                        outerRadius={85}
                        paddingAngle={4}
                        dataKey="value"
                      >
                        {metrics.sixMData.map((entry) => (
                          <Cell key={entry.name} fill={SIX_M_COLORS[entry.name] || '#64748b'} />
                        ))}
                      </Pie>
                      <Tooltip contentStyle={{ borderRadius: '12px', fontSize: '12px' }} />
                    </PieChart>
                  </ResponsiveContainer>

                  {/* Texto Central do Donut */}
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-base font-black text-foreground">6M</span>
                    <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">Total</span>
                  </div>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">Sem dados suficientes.</p>
              )}
            </div>

            {/* Legenda Customizada das Categorias 6M abaixo do Gráfico */}
            {metrics.sixMData && metrics.sixMData.some((item) => item.value > 0) && (
              <div className="flex flex-wrap items-center justify-center gap-3 pt-1 border-t border-border/40">
                {metrics.sixMData.map((entry) => {
                  const total = metrics.sixMData.reduce((acc, curr) => acc + curr.value, 0);
                  const pct = total > 0 ? Math.round((entry.value / total) * 100) : 0;
                  return (
                    <div key={entry.name} className="flex items-center gap-1.5 text-xs font-bold text-foreground">
                      <span className="h-3 w-3 rounded-sm shrink-0" style={{ backgroundColor: SIX_M_COLORS[entry.name] || '#3b82f6' }} />
                      <span>{entry.name} ({pct}%)</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="lg:col-span-3 grid grid-cols-1 xl:grid-cols-2 gap-4">
            {/* Card 3: Tendência diária da Qualidade */}
            <div className="rounded-2xl border border-white/60 dark:border-white/10 bg-white/80 dark:bg-card/75 backdrop-blur-md p-5 sm:p-6 space-y-4 shadow-[0_8px_30px_rgb(0,0,0,0.06)] dark:shadow-[0_8px_30px_rgb(0,0,0,0.25)] flex flex-col justify-between transition-all">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                    <Activity className="w-5 h-5 text-sky-500" />
                    Tendência diária da Qualidade
                    <span title="Reprovações registradas e taxa diária de refugo sobre amostragem produtiva.">
                      <Info className="w-3.5 h-3.5 text-muted-foreground/70 cursor-pointer hover:text-foreground" />
                    </span>
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Reprovações registradas e taxa diária sobre leituras produtivas válidas.
                  </p>
                </div>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openChartDetails('trend')}
                  className="h-8 px-3 rounded-lg border-border/70 text-xs font-bold flex items-center gap-1 shrink-0"
                >
                  Ver detalhes
                  <ExternalLink className="w-3 h-3 ml-0.5" />
                </Button>
              </div>

              <div className="h-64">
                {metrics.pChartData?.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={metrics.pChartData} margin={{ top: 10, right: 10, left: -20, bottom: 10 }}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                      <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                      <YAxis yAxisId="quantity" tick={{ fontSize: 10 }} allowDecimals={false} label={{ value: 'Reprovações', angle: -90, position: 'insideLeft', fontSize: 10, fill: '#ef4444' }} />
                      <YAxis yAxisId="rate" orientation="right" domain={[0, 100]} tick={{ fontSize: 10 }} label={{ value: 'Taxa de reprovação (%)', angle: 90, position: 'insideRight', fontSize: 10, fill: '#0ea5e9' }} />
                      <Tooltip contentStyle={{ background: 'hsl(var(--card) / 0.92)', backdropFilter: 'blur(8px)', border: '1px solid hsl(var(--border) / 0.7)', borderRadius: '12px', fontSize: '12px', boxShadow: '0 8px 24px rgba(0,0,0,0.12)' }} />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      <Bar shape={<GradientBarShape />} yAxisId="quantity" dataKey="rejected" name="Reprovadas" fill="#ef4444" radius={[5, 5, 0, 0]} />
                      <Line yAxisId="rate" type="monotone" dataKey="rejectionRate" name="Taxa de reprovação (%)" stroke="#0ea5e9" strokeWidth={3} dot={{ r: 4 }} />
                    </ComposedChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-muted-foreground">Sem histórico diário suficiente.</div>
                )}
              </div>
            </div>

            {/* Card 4: Defeitos por célula produtiva */}
            <div className="rounded-2xl border border-white/60 dark:border-white/10 bg-white/80 dark:bg-card/75 backdrop-blur-md p-5 sm:p-6 space-y-4 shadow-[0_8px_30px_rgb(0,0,0,0.06)] dark:shadow-[0_8px_30px_rgb(0,0,0,0.25)] flex flex-col justify-between transition-all">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                    <Factory className="w-5 h-5 text-violet-500" />
                    Defeitos por célula produtiva
                    <span title="Quantidade de defeitos atribuída à célula ou posto de detecção.">
                      <Info className="w-3.5 h-3.5 text-muted-foreground/70 cursor-pointer hover:text-foreground" />
                    </span>
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Quantidade não conforme atribuída ao ponto de detecção.
                  </p>
                </div>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openChartDetails('cells')}
                  className="h-8 px-3 rounded-lg border-border/70 text-xs font-bold flex items-center gap-1 shrink-0"
                >
                  Ver detalhes
                  <ExternalLink className="w-3 h-3 ml-0.5" />
                </Button>
              </div>

              <div className="h-64">
                {metrics.byCellData?.length ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={metrics.byCellData} layout="vertical" margin={{ top: 10, right: 20, left: 10, bottom: 10 }}>
                      <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                      <XAxis type="number" tick={{ fontSize: 10 }} allowDecimals={false} />
                      <YAxis dataKey="cell" type="category" tick={{ fontSize: 10 }} width={80} />
                      <Tooltip contentStyle={{ background: 'hsl(var(--card) / 0.92)', backdropFilter: 'blur(8px)', border: '1px solid hsl(var(--border) / 0.7)', borderRadius: '12px', fontSize: '12px', boxShadow: '0 8px 24px rgba(0,0,0,0.12)' }} />
                      <Bar shape={<GradientBarShape />} dataKey="defects" name="Defeitos" fill="#8b5cf6" radius={[0, 6, 6, 0]}>
                        <LabelList dataKey="defects" position="right" style={{ fontSize: '10px', fontWeight: 'bold', fill: '#8b5cf6' }} />
                      </Bar>
                    </ComposedChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-muted-foreground">Sem defeitos vinculados às células.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Conteúdo da Aba 2: NÃO CONFORMIDADES & 5W2H */}
      {activeTab === 'ncs' && (
        <NonconformitiesListTab key={searchParams.get('nc') || 'all'} initialNcId={searchParams.get('nc')} initialSearch={searchParams.get('code') || ''} severity={severity} displayPeriod={selectedPeriod.display} cellFilter={cellSelect} userPermissions={userPermissions} dateFrom={dateFrom || selectedPeriod.from} dateTo={dateTo || selectedPeriod.display.to} cellName={selectedCell === 'all' ? null : selectedCell} summaryRows={metrics.rawNCs} />
      )}

      {activeTab === 'spc' && section === 'charts' && <QualityControlCharts metrics={metrics} loading={isLoading} unavailable={metricsIsError || invalidDates} />}

      {activeTab === 'spc' && section === 'inspections' && <QualityInspections rows={metrics.pChartData} loading={isLoading} error={metricsIsError || invalidDates} />}
      {activeTab === 'spc' && section === 'actions' && <QualityActionRegister key={JSON.stringify([selectedPeriod.display, selectedCell, sector?.generation])} dateFrom={dateFrom || selectedPeriod.from} dateTo={dateTo || selectedPeriod.display.to} cellName={selectedCell === 'all' ? null : selectedCell} scopeKey={[sector?.id, sector?.generation, user?.id, user?.permission_version]} enabled={!invalidDates} onOpen={nc => setActiveTab('ncs', null, nc)} />}
      {specialized && <footer className="quality-reference-footer"><nav aria-label="Outras áreas da qualidade"><span>Qualidade</span>
        {activeTab !== 'spc' && <button onClick={() => setActiveTab('spc')}>Controle Estatístico</button>}
        <button onClick={() => setActiveTab('pareto')}>Pareto de defeitos</button><button onClick={() => setActiveTab('catalog')}>Catálogo 6M</button></nav>
        <div><PageInsightsButton title="Insights da Qualidade" contextLabel={periodLabel} revision={JSON.stringify([selectedPeriod.display, selectedCell])} disabled={isLoading || metricsIsError || invalidDates} generate={() => qualityPageInsights(metrics)} />
          {activeTab !== 'ncs' && <ExportReportMenu report={qualityReport} disabled={isLoading || metricsIsError || invalidDates} />}<Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching || invalidDates}><RefreshCw className="h-4 w-4" />Atualizar indicadores</Button></div>
      </footer>}

      {/* Conteúdo da Aba 4: CATÁLOGO 6M */}
      {activeTab === 'catalog' && (
        <QualityDefectCatalogTab userPermissions={userPermissions} />
      )}

      {/* Modal Interativo de Detalhes dos Gráficos */}
      <QualityChartDetailsModal
        open={detailsModalState.open}
        onOpenChange={(isOpen) => setDetailsModalState((prev) => ({ ...prev, open: isOpen }))}
        chartType={detailsModalState.chartType}
        metrics={metrics}
        report={qualityReport}
      />

      {/* Modal de Filtro Avançado */}
      <Dialog open={showFilterModal} onOpenChange={setShowFilterModal}>
        <DialogContent className="max-w-md rounded-3xl p-6 border-border bg-card shadow-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-black text-foreground flex items-center gap-2">
              <Filter className="w-5 h-5 text-amber-500" />
              Filtros da Qualidade MES
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Filtre os indicadores por célula de produção e horizonte temporal.
            </DialogDescription>
          </DialogHeader>

          <div className="py-4 space-y-4 text-xs font-bold">
            <div className="space-y-1.5">
              <label className="text-muted-foreground">Período de Análise</label>
              <select
                value={timeRange}
                onChange={(e) => setTimeRange(e.target.value)}
                className="w-full h-10 px-3 bg-muted/40 border border-border/60 rounded-xl text-xs font-medium text-foreground focus:outline-none"
              >
                <option value="7d">Últimos 7 dias</option>
                <option value="today">Hoje (últimas 24h)</option>
                <option value="30d">Últimos 30 dias</option>
                <option value="month">Este Mês Atual</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-muted-foreground">Célula Produtiva / Ponto de Detecção</label>
              <select
                value={selectedCell}
                onChange={(e) => setSelectedCell(e.target.value)}
                className="w-full h-10 px-3 bg-muted/40 border border-border/60 rounded-xl text-xs font-medium text-foreground focus:outline-none"
              >
                <option value="all">Todas as Células / Fatos Geradores</option>
                {sectorCells.map(cell => <option key={cell.id} value={cell.name}>{cell.name}</option>)}
              </select>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setTimeRange('30d');
                setDateFrom('');
                setDateTo('');
                setSelectedCell('all');
                setShowFilterModal(false);
              }}
              className="rounded-xl text-xs font-bold"
            >
              Resetar Filtros
            </Button>

            <Button
              size="sm"
              onClick={() => setShowFilterModal(false)}
              className="rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white"
            >
              Aplicar Filtros
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
