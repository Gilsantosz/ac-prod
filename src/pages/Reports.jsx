import ReportCellMetrics from '@/components/reports/ReportCellMetrics';
import AnnualProductionHistoryPanel from '@/components/dashboard/AnnualProductionHistoryPanel';
import ProductionOriginFilter from '@/components/reports/ProductionOriginFilter';
import { normalizeProductionOrigin, productionOriginLabel } from '@/lib/productionOrigin';
import { useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Gauge, LineChart, Target, TrendingUp, RefreshCw } from 'lucide-react';
import { format } from 'date-fns';
import { resolveDashboardPeriod } from '@/lib/dashboardPeriod';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { fetchDashboardYearBounds } from '@/lib/dashboardData';
import { useCells } from '@/hooks/useCells';
import { oeeLookup, seriesByCell } from '@/lib/trendMetrics';
import { oeeModel } from '@/lib/oeeMetrics';
import { fetchOeeFacts } from '@/lib/oeeFacts';
import { useAuth } from '@/lib/AuthContext';
import { fetchProductionReportSnapshot } from '@/lib/reports/productionReportData';
import { createProductionAnalysisReport } from '@/lib/reports/productionAnalysisReport';
import { formatDatePtBr, getDefaultReportPeriod } from '@/lib/reports/reportDataUtils';
import ExecutiveDashboard from '@/components/reports/ExecutiveDashboard';
import DateRangeFilter from '@/components/reports/DateRangeFilter';
import PageInsightsButton from '@/components/reports/PageInsightsButton';
import ProductionUnitFilter from '@/components/reports/ProductionUnitFilter';
import { filterProductionUnit, productionUnitOptions } from '@/lib/productionSelection';
import ProductionAnalysisCharts from '@/components/reports/ProductionAnalysisCharts';
import { Button } from '@/components/ui/button';
import { normalizeAnalysisEntries } from '@/lib/operationalAnalysis';
import { ReferencePageHeader as PageHeader } from '@/components/design/ReferencePage';
import '@/components/reports/referenceReports.css';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import TrendLineChart from '@/components/trend/TrendLineChart';
import TrendSummaryCards from '@/components/trend/TrendSummaryCards';
import ExportTrendButton from '@/components/trend/ExportTrendButton';
import ExportReportMenu from '@/components/reports/ExportReportMenu';

export default function Reports() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [range, setRange] = useState(() => getDefaultReportPeriod());
  const [month, setMonth] = useState(format(new Date(), 'yyyy-MM'));
  const reportRef = useRef(null);
  const workspace = useSectorWorkspace();
  const sectorKey = workspace?.context?.id || searchParams.get('sector');
  const { getCell, activeCells = [] } = useCells();
  const [cell, setCell] = useState('all');
  const [shift, setShift] = useState('all');
  const [origin, setOrigin] = useState(() => normalizeProductionOrigin(searchParams.get('origin')) === 'external' ? 'all' : normalizeProductionOrigin(searchParams.get('origin')));
  const [selectedUnit, setSelectedUnit] = useState('');
  const { user } = useAuth();
  const requestedTab = searchParams.get('tab');
  const activeTab = ['production', 'trend'].includes(requestedTab) ? requestedTab : 'production';
  const sourceCell = getCell(cell)?.sourceName || cell;
  const lastProduction = useQuery({ queryKey: ['reports-last-production', user?.id, sectorKey, sourceCell], queryFn: () => fetchDashboardYearBounds(sourceCell === 'all' ? {} : { cellNames: [sourceCell, cell] }), staleTime: 60000, enabled: Boolean(user?.id) });
  const validRange = Boolean(range.from && range.to && range.from <= range.to);

  const productionQuery = useQuery({
    queryKey: ['report', 'production-analysis', range.from, range.to, cell, sourceCell, shift, origin, sectorKey, user?.id, user?.permission_version],
    queryFn: () => fetchProductionReportSnapshot({ period: range, filters: { cell: sourceCell, shift, origin }, includeGoalContext: true }),
    enabled: activeTab === 'production' && validRange,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  const productionUnits = useMemo(() => productionUnitOptions(productionQuery.data?.entries || [], selectedUnit), [productionQuery.data, selectedUnit]);
  const productionUnit = selectedUnit || productionUnits[0]?.key;
  const productionReport = useMemo(() => {
    if (!productionQuery.data) return null;
    const snapshot = productionQuery.data;
    return createProductionAnalysisReport({ ...snapshot,
      entries: filterProductionUnit(snapshot.entries, productionUnit),
      comparisonEntries: filterProductionUnit(snapshot.comparisonEntries, productionUnit),
      filters: { ...snapshot.filters, metric_unit: productionUnit },
    }, { generatedBy: user?.name || user?.email || '', includeInsights: false });
  }, [productionQuery.data, productionUnit, user?.email, user?.name]);
  const filtered = productionReport?.metadata?.analysis?.entries || [];
  const analysis = productionReport?.metadata?.analysis || {};

  const trendPeriod = useMemo(() => resolveDashboardPeriod({ periodMode: 'month', month }), [month]);
  const trendQuery = useQuery({
    queryKey: ['report', 'production-trend', trendPeriod.from, trendPeriod.to, cell, sourceCell, shift, origin, sectorKey, user?.id, user?.permission_version],
    queryFn: () => fetchProductionReportSnapshot({ period: { from: trendPeriod.from, to: trendPeriod.to }, filters: { cell: sourceCell, shift, origin }, includeComparison: false, includeGoalContext: true }),
    enabled: activeTab === 'trend' && trendPeriod.valid,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
  // Paradas, reprovas e capacidade das máquinas do mês: a tendência usa a mesma conta da página OEE.
  const oeeFacts = useQuery({
    queryKey: ['report', 'oee-facts', user?.id, user?.permission_version, sectorKey, trendPeriod.from, trendPeriod.to],
    queryFn: ({ signal }) => fetchOeeFacts({ from: trendPeriod.from, to: trendPeriod.to, signal }),
    enabled: activeTab === 'trend' && trendPeriod.valid, staleTime: 5 * 60 * 1000, retry: 1,
  });
  const oeeOn = useMemo(() => {
    if (!trendQuery.data || !oeeFacts.data) return oeeLookup(null);
    const shown = activeCells.filter((row) => cell === 'all' || row.name === cell);
    return oeeLookup(oeeModel(trendQuery.data.entries || [], shown, { ...trendQuery.data.goalContext, facts: oeeFacts.data, period: { from: trendPeriod.from, to: trendPeriod.to },
      cellNames: shown.map((row) => row.name), shifts: shift === 'all' ? undefined : [shift] }));
  }, [trendQuery.data, oeeFacts.data, activeCells, cell, shift, trendPeriod.from, trendPeriod.to]);
  const trendUnits = useMemo(() => productionUnitOptions(trendQuery.data?.entries || [], selectedUnit), [trendQuery.data, selectedUnit]);
  const trendUnit = selectedUnit || trendUnits[0]?.key;
  const monthEntries = useMemo(() => normalizeAnalysisEntries(filterProductionUnit(trendQuery.data?.entries || [], trendUnit)), [trendQuery.data, trendUnit]);
  const byCellTrend = useMemo(() => seriesByCell(monthEntries, month, getCell, { ...trendQuery.data?.goalContext, oeeOn, shifts: shift === 'all' ? undefined : [shift] }), [monthEntries, month, getCell, trendQuery.data, shift, oeeOn]);
  const trendCells = useMemo(() => byCellTrend.map((c) => c.cell), [byCellTrend]);

  const buildTrendPivot = (key) => {
    if (!byCellTrend.length) return [];
    const days = byCellTrend[0].series.map((p) => p.day);
    return days.map((day, idx) => {
      const row = { day };
      byCellTrend.forEach(({ cell, series: cellSeries }) => {
        row[cell] = cellSeries[idx]?.[key] ?? null;
      });
      return row;
    });
  };

  const oeeTrendData = useMemo(() => buildTrendPivot('oee'), [byCellTrend]);
  const prodTrendData = useMemo(() => buildTrendPivot('productivity'), [byCellTrend]);

  const headerFilters = <div className="report-header-filters">
              <label className="text-xs font-medium text-muted-foreground space-y-1 min-w-0 flex-1 sm:flex-none">Célula<select aria-label="Célula do relatório" value={cell} onChange={(e) => { setCell(e.target.value); setSelectedUnit(''); }} className="block w-full sm:w-52 h-10 rounded-lg border border-border bg-background px-3 text-sm text-foreground"><option value="all">Todas as células</option>{activeCells.map((c) => <option key={c.id || c.name} value={c.name}>{c.name}</option>)}</select></label>
              <label className="text-xs font-medium text-muted-foreground space-y-1">Turno<select aria-label="Turno do relatório" value={shift} onChange={(e) => setShift(e.target.value)} className="block h-10 rounded-lg border border-border bg-background px-3 text-sm text-foreground"><option value="all">Todos os turnos</option>{['1º Turno', '2º Turno', '3º Turno'].map((t) => <option key={t}>{t}</option>)}</select></label>
              <ProductionOriginFilter value={origin} onChange={value => { setOrigin(value); setSelectedUnit(''); }} />
{activeTab === 'trend' && <>            <div className="space-y-1.5 w-full sm:w-48 shrink-0">
              <Label className="text-[10px] text-muted-foreground font-semibold uppercase tracking-wider leading-none">Mês</Label>
              <Input aria-label="Mês da tendência" type="month" value={month} onChange={(e) => { setMonth(e.target.value); setSelectedUnit(''); }} className="w-full bg-card border-border/80 text-foreground rounded-full pl-4 pr-10 shadow-sm [color-scheme:light] dark:[color-scheme:dark]" />
            </div>
</>}</div>;
  return (
    <div className="lf-reference-page report-analytics-page">
      <PageHeader
        title="Relatórios Analíticos"
        description="Resultados por unidade, prioridades de investigação e evolução da produção."
        icon={LineChart}
        filters={headerFilters}
        actions={activeTab === 'production' ? <ExportReportMenu report={productionReport} disabled={!validRange || !filtered.length || productionQuery.isError} /> : <>              <ExportTrendButton month={month} targetRef={reportRef} disabled={!trendPeriod.valid || trendQuery.isFetching || trendQuery.isError || monthEntries.length === 0} /></>}
      />

      <Tabs
        value={activeTab}
        onValueChange={(value) => { setSelectedUnit(''); setSearchParams(previous => { const next = new URLSearchParams(previous); if (value === 'production') next.delete('tab'); else next.set('tab', value); return next; }, { replace: true }); }}
        className="report-analysis-body"
      >
        <TabsList className="h-auto p-1 bg-card border border-border rounded-md">
          <TabsTrigger value="production" className="h-9 gap-2"><LineChart className="w-4 h-4" /> Produção</TabsTrigger>
          <TabsTrigger value="trend" className="h-9 gap-2"><TrendingUp className="w-4 h-4" /> Tendência</TabsTrigger>
        </TabsList>
        <div className="report-analysis-actions">              <Button variant="outline" disabled={(activeTab === 'production' ? !validRange : !trendPeriod.valid) || productionQuery.isFetching || trendQuery.isFetching} onClick={() => activeTab === 'production' ? productionQuery.refetch() : trendQuery.refetch()} className="gap-2"><RefreshCw className={`h-4 w-4 ${productionQuery.isFetching || trendQuery.isFetching ? 'animate-spin' : ''}`} />Atualizar análise</Button>
              <PageInsightsButton title="Insights dos Relatórios" contextLabel={`${activeTab === 'production' ? `${formatDatePtBr(range.from)} a ${formatDatePtBr(range.to)}` : month} · ${cell === 'all' ? 'Todas as células' : cell} · ${shift === 'all' ? 'Todos os turnos' : shift}`} revision={JSON.stringify([activeTab, range, month, cell, shift, origin, selectedUnit])} disabled={activeTab === 'production' ? !validRange || !productionQuery.data || productionQuery.isError : !trendPeriod.valid || !trendQuery.data || trendQuery.isError} generate={() => {
                const snapshot = activeTab === 'production' ? productionQuery.data : trendQuery.data;
                const unit = activeTab === 'production' ? productionUnit : trendUnit;
                const report = createProductionAnalysisReport({ ...snapshot, entries: filterProductionUnit(snapshot.entries, unit), comparisonEntries: filterProductionUnit(snapshot.comparisonEntries || [], unit), filters: { ...snapshot.filters, metric_unit: unit } });
                const items = report.metadata.analysis.insights;
                return items.length ? items : [{ id: 'empty', title: 'Sem dados neste recorte', evidence: 'Não há registros válidos para os filtros do relatório.', action: 'Confira período, célula, turno e unidade antes de comparar resultados.' }];
              }} />
</div>
        <TabsContent value="production" className="space-y-5">
          <div className="rounded-2xl border border-border/70 bg-card p-4 space-y-4">
            <DateRangeFilter range={range} setRange={setRange} />
            <ProductionUnitFilter units={productionUnits} value={productionUnit} onChange={setSelectedUnit} />
          </div>
          {productionQuery.data?.comparisonPeriod && (
            <p className="text-xs text-muted-foreground px-1">
              Comparação automática: {formatDatePtBr(productionQuery.data.comparisonPeriod.from)} a {formatDatePtBr(productionQuery.data.comparisonPeriod.to)} · {filtered.length.toLocaleString('pt-BR')} registros válidos · Atualizado às {new Date(productionQuery.data.generatedAt).toLocaleTimeString('pt-BR')}.
              {productionQuery.isFetching && ' Atualizando em segundo plano; a exportação usa os dados confirmados acima.'}
            </p>
          )}
          {!validRange ? (
            <div className="text-center py-20 text-muted-foreground border border-dashed border-border rounded-2xl">Informe um período válido para gerar a análise.</div>
          ) : productionQuery.isLoading ? (
            <div className="text-center py-20 text-muted-foreground border border-dashed border-border rounded-2xl">Carregando o snapshot completo do período...</div>
          ) : productionQuery.isError ? (
            <div className="text-center py-20 text-destructive border border-dashed border-destructive/40 rounded-2xl">Não foi possível carregar o relatório: {productionQuery.error?.message}</div>
          ) : filtered.length === 0 ? (
            <div className="text-center py-20 text-muted-foreground border border-dashed border-border rounded-2xl">Nenhum dado de produção para o período selecionado.</div>
          ) : (
            <>
              <ExecutiveDashboard analysis={analysis} />
              <ProductionAnalysisCharts report={productionReport} />
            </>
          )}
        </TabsContent>
        <TabsContent value="trend" className="space-y-5">
          <ProductionUnitFilter units={trendUnits} value={trendUnit} onChange={setSelectedUnit} />
          {!trendPeriod.valid ? <p role="status" className="p-6 text-muted-foreground">Informe um mês válido para consultar a tendência.</p> : trendQuery.isLoading ? (
            <div className="text-center py-20 text-muted-foreground border border-dashed border-border rounded-2xl">Carregando tendência do mês...</div>
          ) : trendQuery.isError ? (
            <div className="text-center py-20 text-destructive border border-dashed border-destructive/40 rounded-2xl">Não foi possível carregar a tendência: {trendQuery.error?.message}</div>
          ) : monthEntries.length === 0 ? (
            <div className="text-center py-20 text-muted-foreground border border-dashed border-border rounded-2xl">
              Nenhum dado de produção para o mês selecionado.
              {lastProduction.data?.newestDate && <div className="mt-3"><Button variant="outline" onClick={() => { setMonth(lastProduction.data.newestDate.slice(0, 7)); setSelectedUnit(''); }}>Ver último mês com produção</Button></div>}
            </div>
          ) : (
            <div ref={reportRef} className="report-trend-results">
              <p className="text-sm font-semibold">Origem: {origin === 'all' ? 'Todos os apontamentos registrados' : productionOriginLabel(origin)} · {cell === 'all' ? 'Todas as células' : cell} · {shift === 'all' ? 'Todos os turnos' : shift}</p><ReportCellMetrics byCell={byCellTrend} /><details className="report-support-context"><summary>Direção da tendência e base de comparação por célula</summary><TrendSummaryCards byCell={byCellTrend} /></details>
              <TrendLineChart title={`Produção diária (${trendUnits.find(u => u.key === trendUnit)?.unitLabel || ''})`} icon={TrendingUp} data={buildTrendPivot('produced')} cells={trendCells} unit={trendUnits.find(u => u.key === trendUnit)?.unitLabel || ''} />
              <div className="report-secondary-charts"><TrendLineChart title="Evolução do OEE (%)" icon={Gauge} data={oeeTrendData} cells={trendCells} unit="%" />
              <TrendLineChart title="Evolução da Produtividade (%)" icon={Target} data={prodTrendData} cells={trendCells} unit="%" /></div>
            </div>
          )}
        </TabsContent>
      </Tabs><details className="report-support-context"><summary>Histórico anual de produção</summary><AnnualProductionHistoryPanel /></details>
    </div>
  );
}
