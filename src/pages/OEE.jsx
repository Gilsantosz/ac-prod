import ProductionOriginFilter from '@/components/reports/ProductionOriginFilter';
import { productionOriginLabel } from '@/lib/productionOrigin';
import { useState, useMemo, useRef, useEffect } from 'react';
import { base44 } from '@/lib/localDb';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Gauge, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCells } from '@/hooks/useCells';
import PageHeader from '@/components/ui/PageHeader';
import PeopleCoverageSummary from '@/components/people/PeopleCoverageSummary';
import DashboardFilters from '@/components/dashboard/DashboardFilters';
import OeeGauge from '@/components/oee/OeeGauge';
import OeeByCellChart from '@/components/oee/OeeByCellChart';
import OeeCellTable from '@/components/oee/OeeCellTable';
import OeeReportButton from '@/components/oee/OeeReportButton';
import { computeOEE, oeeByCell } from '@/lib/oeeMetrics';
import { fetchProductionReportSnapshot } from '@/lib/reports/productionReportData';
import { fetchDashboardYearBounds } from '@/lib/dashboardData';
import { useAuth } from '@/lib/AuthContext';

export default function OEE() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const sectorKey = searchParams.get('sector');
  // Dark mode detection
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const obs = new MutationObserver(() =>
      setDark(document.documentElement.classList.contains('dark'))
    );
    obs.observe(document.documentElement, { attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  const [filters, setFilters] = useState({
    date: format(new Date(), 'yyyy-MM-dd'),
    shift: 'all',
    cell: 'all', origin: 'all',
  });

  const { getCell, activeCells, isLoading: cellsLoading, error: cellsError } = useCells();
  const sourceCell = getCell(filters.cell)?.sourceName || filters.cell;
  const lastProduction = useQuery({ queryKey: ['oee-last-production', user?.id, sectorKey, sourceCell], queryFn: () => fetchDashboardYearBounds(sourceCell === 'all' ? {} : { cellNames: [sourceCell, filters.cell] }), staleTime: 60000, enabled: Boolean(user?.id) });
  const chartsRef = useRef(null);

  const { data: productionSnapshot, error: productionError, isPending, refetch: productionRefetch } = useQuery({
    queryKey: ['report', 'oee-source', user?.id, user?.permission_version, sectorKey, filters.date, filters.shift, filters.cell, sourceCell, filters.origin],
    queryFn: () => fetchProductionReportSnapshot({
      period: { from: filters.date, to: filters.date },
      filters: { shift: filters.shift, cell: sourceCell, origin: filters.origin },
      includeComparison: false, includeGoalContext: true,
    }),
    refetchInterval: 15000,
  });
  const all = productionSnapshot?.entries || [];

  const { data: allOccurrences = [], refetch: occurrencesRefetch } = useQuery({
    queryKey: ['occurrences', 'oee', user?.id, user?.permission_version, sectorKey, filters.date, filters.shift, filters.cell, sourceCell],
    queryFn: () => base44.entities.Occurrence.filter({
      date: filters.date,
      ...(filters.shift !== 'all' ? { shift: filters.shift } : {}),
      ...(filters.cell !== 'all' ? { cell: sourceCell } : {}),
    }, '-created_date'),
    initialData: [],
    refetchInterval: 15000,
  });

  const cells = useMemo(() => activeCells.map((cell) => cell.name).filter(Boolean), [activeCells]);

  const filtered = useMemo(() => all.filter((e) => {
    if (filters.date && e.date !== filters.date) return false;
    if (filters.shift !== 'all' && e.shift !== filters.shift) return false;
    if (filters.cell !== 'all' && String(e.cell || '').trim() !== filters.cell.trim()) return false;
    return true;
  }), [all, filters]);

  const filteredOccurrences = useMemo(() => allOccurrences.filter((o) => {
    if (filters.date && o.date !== filters.date) return false;
    if (filters.shift !== 'all' && o.shift !== filters.shift) return false;
    if (filters.cell !== 'all' && String(o.cell || '').trim() !== filters.cell.trim()) return false;
    return true;
  }), [allOccurrences, filters]);

  const overall = useMemo(() => computeOEE(filtered, getCell, { ...productionSnapshot?.goalContext, cellNames: filters.cell === 'all' ? cells : [filters.cell], shifts: filters.shift === 'all' ? undefined : [filters.shift] }), [filtered, getCell, productionSnapshot, filters, cells]);
  const byCell = useMemo(() => oeeByCell(filtered, getCell, { ...productionSnapshot?.goalContext, cellNames: filters.cell === 'all' ? cells : [filters.cell], shifts: filters.shift === 'all' ? undefined : [filters.shift] }), [filtered, getCell, productionSnapshot, filters, cells]);

  const reportMeta = useMemo(() => ({
    title: 'Relatório de OEE — Turno',
    subtitle: `Data: ${filters.date}   Turno: ${filters.shift === 'all' ? 'Todos' : filters.shift}   Célula: ${filters.cell === 'all' ? 'Todas' : filters.cell}   Origem: ${filters.origin === 'all' ? 'Todos os apontamentos registrados' : productionOriginLabel(filters.origin)}`,
  }), [filters]);

  return (
    <div
      className="p-4 sm:p-6 lg:p-8 space-y-5 sm:space-y-6"
      style={{
        minHeight: '100vh',
        background: dark
          ? 'var(--app-background-image), hsl(var(--background))'
          : 'linear-gradient(135deg, #ffffff 0%, #f0fdf4 55%, #dcfce7 100%)',
        transition: 'background 0.4s ease',
      }}
    >
      <PageHeader
        title="OEE — Eficiência Global"
        subtitle="Disponibilidade × Performance × Qualidade por célula."
        icon={Gauge}
        actions={
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
            <DashboardFilters filters={filters} setFilters={setFilters} cells={cells} />
            <div className="w-full sm:w-auto shrink-0 flex">
              <Button variant="outline" disabled={isPending} onClick={() => { productionRefetch(); occurrencesRefetch(); }}> <RefreshCw className="h-4 w-4 mr-2" />Atualizar OEE</Button>
              <OeeReportButton overall={overall} byCell={byCell} occurrences={filteredOccurrences} meta={reportMeta} filters={filters} chartsRef={chartsRef} generatedBy={user?.name || user?.email || ''} disabled={filtered.length === 0 || Boolean(productionError || cellsError) || isPending || cellsLoading} />
            </div>
          </div>
        }
      />

      <ProductionOriginFilter value={filters.origin} onChange={origin => setFilters(previous => ({ ...previous, origin }))} />
      <PeopleCoverageSummary from={filters.date} cells={filters.cell && filters.cell !== 'all' ? [filters.cell] : []} shifts={filters.shift && filters.shift !== 'all' ? [filters.shift] : []} compact />
      {productionError || cellsError || isPending || cellsLoading ? (<div role="status" className="p-8 text-muted-foreground">{productionError || cellsError ? 'Falha ao consultar a base de OEE. Tente novamente; o erro não representa produção zero.' : 'Consultando base de OEE…'}</div>) : filtered.length === 0 ? (
        <div className="text-center py-20 text-muted-foreground border border-dashed border-border rounded-2xl">
          Nenhum dado para os filtros selecionados.
          {lastProduction.data?.newestDate && <div className="mt-3"><Button variant="outline" onClick={() => setFilters(f => ({ ...f, date: lastProduction.data.newestDate }))}>Ver última data com produção: {lastProduction.data.newestDate.split('-').reverse().join('/')}</Button></div>}
        </div>
      ) : (
        <>
          {!overall.available && <div role="status" className="rounded-xl border border-border bg-card p-4 space-y-2 text-sm">
            <p className="font-semibold">OEE sem base completa neste recorte</p>
            <ul className="list-disc pl-5 space-y-1">{overall.groups.filter(group => !group.available).map(group => <li key={group.key}><strong>{group.cell} · {group.shift} · {group.unitLabel}:</strong> {group.reasons.join(' ')}</li>)}</ul>
          </div>}
          <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
            <OeeGauge index={0} value={overall.oee} title="OEE Global" subtitle="Eficiência geral" />
            <OeeGauge index={1} value={overall.availability} title="Disponibilidade" subtitle={overall.downtimeMin == null ? 'Paradas não informadas pela origem' : `${Math.round(overall.downtimeMin)} min parado`} />
            <OeeGauge index={2} value={overall.performance} title="Performance" subtitle={`${overall.produced?.toLocaleString('pt-BR') ?? '—'} / ${overall.target?.toLocaleString('pt-BR') ?? '—'} capacidade nominal`} />
            <OeeGauge index={3} value={overall.quality} title="Qualidade" subtitle={overall.scrap == null ? 'Refugos não informados pela origem' : `${overall.scrap} refugos`} />
          </div>

          <div ref={chartsRef} className="space-y-6 bg-background">
            <OeeByCellChart rows={byCell} />
            <OeeCellTable rows={byCell} />
          </div>
        </>
      )}
    </div>
  );
}
