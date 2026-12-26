import ProductionOriginFilter from '@/components/reports/ProductionOriginFilter';
import { productionOriginLabel } from '@/lib/productionOrigin';
import { useState, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { Gauge, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCells } from '@/hooks/useCells';
import { ReferencePageHeader as PageHeader } from '@/components/design/ReferencePage';
import '@/components/reports/referenceReports.css';
import PeopleCoverageSummary from '@/components/people/PeopleCoverageSummary';
import DashboardFilters from '@/components/dashboard/DashboardFilters';
import OeeHero from '@/components/oee/OeeHero';
import OeeLossCascade from '@/components/oee/OeeLossCascade';
import { OeeCells, OeeMachines, OeeMissing, OeeStops, OeeTrend } from '@/components/oee/OeeBreakdown';
import OeeReportButton from '@/components/oee/OeeReportButton';
import '@/components/oee/oee.css';
import { oeeModel } from '@/lib/oeeMetrics';
import { summarizeOeeGroups } from '@/lib/oeeEngine';
import { fetchOeeFacts } from '@/lib/oeeFacts';
import { fetchProductionReportSnapshot } from '@/lib/reports/productionReportData';
import { fetchDashboardYearBounds } from '@/lib/dashboardData';
import { useAuth } from '@/lib/AuthContext';
import QualitySectionNavigation from '@/components/quality/QualitySectionNavigation';

const FACT_LABELS = { stops: 'as paradas', rejects: 'as peças reprovadas', machines: 'as máquinas', machineGoals: 'a capacidade das máquinas' };
const daysBefore = (date, days) => { const day = new Date(`${date}T12:00:00Z`); day.setUTCDate(day.getUTCDate() - days); return day.toISOString().slice(0, 10); };

export default function OEE() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const sectorKey = searchParams.get('sector');
  const [filters, setFilters] = useState({
    date: format(new Date(), 'yyyy-MM-dd'),
    shift: 'all',
    cell: 'all', origin: 'all', span: 'day',
  });

  const { getCell, activeCells, isLoading: cellsLoading, error: cellsError } = useCells();
  const sourceCell = getCell(filters.cell)?.sourceName || filters.cell;
  const lastProduction = useQuery({ queryKey: ['oee-last-production', user?.id, sectorKey, sourceCell], queryFn: () => fetchDashboardYearBounds(sourceCell === 'all' ? {} : { cellNames: [sourceCell, filters.cell] }), staleTime: 60000, enabled: Boolean(user?.id) });
  const chartsRef = useRef(null);
  const period = useMemo(() => ({ from: filters.span === 'week' ? daysBefore(filters.date, 6) : filters.date, to: filters.date }), [filters.date, filters.span]);

  const { data: productionSnapshot, error: productionError, isPending, refetch: productionRefetch } = useQuery({
    queryKey: ['report', 'oee-source', user?.id, user?.permission_version, sectorKey, period.from, period.to, filters.shift, filters.cell, sourceCell, filters.origin],
    queryFn: () => fetchProductionReportSnapshot({
      period,
      filters: { shift: filters.shift, cell: sourceCell, origin: filters.origin },
      includeComparison: false, includeGoalContext: true,
    }),
    refetchInterval: filters.span === 'week' ? 60000 : 15000,
  });
  // Paradas, reprovas e capacidade das máquinas: os registros que completam a conta.
  const facts = useQuery({
    queryKey: ['report', 'oee-facts', user?.id, user?.permission_version, sectorKey, period.from, period.to],
    queryFn: ({ signal }) => fetchOeeFacts({ ...period, signal }),
    refetchInterval: 60000,
  });
  const all = productionSnapshot?.entries || [];
  const cells = useMemo(() => activeCells.map((cell) => cell.name).filter(Boolean), [activeCells]);

  const filtered = useMemo(() => all.filter((e) => {
    if (e.date < period.from || e.date > period.to) return false;
    if (filters.shift !== 'all' && e.shift !== filters.shift) return false;
    if (filters.cell !== 'all' && String(e.cell || '').trim() !== filters.cell.trim()) return false;
    return true;
  }), [all, filters, period]);

  const model = useMemo(() => {
    if (!productionSnapshot || !facts.data) return null;
    const names = filters.cell === 'all' ? cells : [filters.cell];
    return oeeModel(filtered, activeCells.filter((cell) => names.includes(cell.name)), { ...productionSnapshot.goalContext, facts: facts.data, period, cellNames: names,
      shifts: filters.shift === 'all' ? undefined : [filters.shift] });
  }, [productionSnapshot, facts.data, filtered, activeCells, cells, filters.cell, filters.shift, period]);
  const days = useMemo(() => (model && filters.span === 'week' ? Array.from({ length: 7 }, (_, index) => daysBefore(period.to, 6 - index)).map((date) => ({ date, ...summarizeOeeGroups(model.groups.filter((group) => group.date === date)) })) : []), [model, filters.span, period.to]);
  const stopsInScope = useMemo(() => (facts.data?.stops || []).filter((stop) => (filters.shift === 'all' || stop.shift === filters.shift) && (filters.cell === 'all' || String(stop.cell || '').trim() === filters.cell.trim())), [facts.data, filters]);

  const br = (date) => date.split('-').reverse().join('/');
  const periodLabel = period.from === period.to ? br(period.to) : `${br(period.from)} a ${br(period.to)}`;
  const reportMeta = useMemo(() => ({
    title: 'Relatório de OEE',
    subtitle: `Período: ${periodLabel}   Turno: ${filters.shift === 'all' ? 'Todos' : filters.shift}   Célula: ${filters.cell === 'all' ? 'Todas' : filters.cell}   Origem: ${filters.origin === 'all' ? 'Todos os apontamentos registrados' : productionOriginLabel(filters.origin)}`,
  }), [filters, periodLabel]);
  const failed = productionError || cellsError || facts.error, waiting = isPending || cellsLoading || facts.isPending || !model;
  const refresh = () => { productionRefetch(); facts.refetch(); };

  return (
    <div
      className="lf-reference-page report-oee-page"
    >
      <PageHeader
        eyebrow="Controle Estatístico"
        title="OEE — Eficiência Global"
        description="Quanto do tempo planejado virou peça boa, e onde o resto se perdeu."
        icon={Gauge}
        actions={
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
            <DashboardFilters filters={filters} setFilters={setFilters} cells={cells} />
            <div role="group" aria-label="Período do OEE" className="oee-span">{[['day', 'Dia'], ['week', '7 dias']].map(([value, label]) => <button key={value} type="button" aria-pressed={filters.span === value} onClick={() => setFilters((current) => ({ ...current, span: value }))}>{label}</button>)}</div>
            <div className="w-full sm:w-auto shrink-0 flex gap-2">
              <Button variant="outline" disabled={isPending} onClick={refresh}> <RefreshCw className={`h-4 w-4 mr-2 ${facts.isFetching ? 'animate-spin' : ''}`} />Atualizar OEE</Button>
              <OeeReportButton overall={model?.overall} byCell={model?.cells || []} occurrences={stopsInScope} meta={reportMeta} filters={filters} chartsRef={chartsRef} generatedBy={user?.name || user?.email || ''} disabled={waiting || Boolean(failed) || !model.overall.available} />
            </div>
          </div>
        }
      />

      <QualitySectionNavigation user={user} active="oee" />
      <div className="oee-toolbar">
      <ProductionOriginFilter value={filters.origin} onChange={origin => setFilters(previous => ({ ...previous, origin }))} />
      <PeopleCoverageSummary from={filters.date} cells={filters.cell && filters.cell !== 'all' ? [filters.cell] : []} shifts={filters.shift && filters.shift !== 'all' ? [filters.shift] : []} compact />
      </div>
      {failed ? <div role="alert" className="oee-card">Falha ao consultar a base de OEE. O erro não foi convertido em zero. <Button size="sm" variant="outline" className="ml-2" onClick={refresh}>Tentar novamente</Button></div>
        : waiting ? <div role="status" className="oee-skeleton" aria-label="Carregando o OEE"><span /><span /><span /></div>
          : !filtered.length && !model.overall.available ? (
            <div className="oee-card oee-nothing">
              <Gauge className="size-10" aria-hidden="true" />
              <h2>Nenhuma produção em {periodLabel}</h2>
              <p>O OEE aparece quando houver produção lançada na Coleta, no apontamento ou no relatório manual.</p>
              {lastProduction.data?.newestDate && lastProduction.data.newestDate !== filters.date && <Button onClick={() => setFilters(f => ({ ...f, date: lastProduction.data.newestDate }))}>Ver o último dia com produção: {br(lastProduction.data.newestDate)}</Button>}
            </div>
          ) : (
            <div ref={chartsRef} className="oee-grid">
              <OeeHero overall={model.overall} openStops={model.openStops} restDay={model.overall.totalGroups === 0 && model.groups.length > 0 && model.groups.every((group) => ['non_workday', 'unplanned'].includes(group.status))} scope={`${periodLabel} · ${filters.shift === 'all' ? 'todos os turnos' : filters.shift} · ${filters.cell === 'all' ? 'todas as células' : filters.cell}`} />
              {model.unavailable.length > 0 && <p role="alert" className="oee-card" data-wide="true">Não foi possível ler {model.unavailable.map((name) => FACT_LABELS[name]).join(', ')}. O OEE abaixo saiu sem esses registros.</p>}
              <OeeLossCascade overall={model.overall} />
              <OeeStops rows={model.stopsByReason} openStops={model.openStops} />
              <OeeTrend days={days} />
              <OeeCells rows={model.cells} onSelect={(cell) => setFilters((current) => ({ ...current, cell: current.cell === cell ? 'all' : cell }))} />
              <OeeMachines rows={model.machines} />
              <OeeMissing groups={model.groups} date={filters.date} />
              <details className="oee-card oee-method" data-wide="true"><summary>Como o OEE é calculado</summary><ul>{model.methodology.map((item) => <li key={item}>{item}</li>)}</ul></details>
            </div>
          )}
    </div>
  );
}
