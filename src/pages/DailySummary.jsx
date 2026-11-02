import '@/components/reports/referenceReports.css';
import { ReferencePageHeader, ReferencePanel } from '@/components/design/ReferencePage';
import ProductionOriginFilter from '@/components/reports/ProductionOriginFilter';
import { normalizeProductionOrigin, productionOriginLabel } from '@/lib/productionOrigin';
import TelegramReportPart from '@/components/users/TelegramReportPart';
import PeopleCoverageSummary from '@/components/people/PeopleCoverageSummary';
import { Link, useSearchParams } from 'react-router-dom';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { telegramReportAction } from '@/lib/telegramReports';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Calendar, ClipboardList, ChevronDown, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/lib/AuthContext';
import { useCells } from '@/hooks/useCells';
import { useGoalProgressData } from '@/hooks/useGoalProgressData';
import { analyzeGoalProgress, summaryFromGoalProgress } from '@/lib/goalProgress';
import { fetchDailySummaryYearBounds } from '@/lib/dailySummaryData';
import { ANNUAL_FILTER_DISABLED, getDailySummaryPeriod } from '@/lib/dailySummaryPeriod';
import { buildDashboardYearOptions } from '@/lib/dashboardPeriod';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DropdownMenu, DropdownMenuContent, DropdownMenuCheckboxItem, DropdownMenuTrigger, DropdownMenuLabel, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import SummaryKpis from '@/components/daily/SummaryKpis';
import SummaryTable from '@/components/daily/SummaryTable';
import DailyProductionMatrix from '@/components/daily/DailyProductionMatrix';
import DailySummaryCharts from '@/components/daily/DailySummaryCharts';
import ExportDailyButton from '@/components/daily/ExportDailyButton';
import CloseShiftButton from '@/components/daily/CloseShiftButton';
import ManualDailyReportSection from '@/components/daily/ManualDailyReportSection';

const SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
const MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
function localDate(value = new Date()) { return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`; }
function daysBefore(date, days) { const day = new Date(`${date}T12:00:00Z`); day.setUTCDate(day.getUTCDate() - days); return day.toISOString().slice(0, 10); }

export default function DailySummary() {
  const { user } = useAuth();
  const { activeCells = [] } = useCells();
  const [linkParams] = useSearchParams();
  const context = getWorkspaceContext();
  const savedReportId = linkParams.get('report');
  const sectorMatches = !linkParams.get('sector') || linkParams.get('sector') === context?.id;
  const savedReport = useQuery({ queryKey: ['telegram-saved-report', context?.id, user?.id, user?.permission_version, savedReportId], queryFn: () => telegramReportAction({ action: 'history', runId: savedReportId }), enabled: Boolean(savedReportId && user?.id && sectorMatches && context?.id), retry: false, staleTime: Infinity });
  const [date, setDate] = useState(() => /^\d{4}-\d{2}-\d{2}$/.test(linkParams.get('date') || '') ? linkParams.get('date') : localDate());
  const [year, setYear] = useState(ANNUAL_FILTER_DISABLED);
  const [selectedShifts, setShifts] = useState(() => linkParams.getAll('shift').filter(s => SHIFTS.includes(s)).length ? linkParams.getAll('shift').filter(s => SHIFTS.includes(s)) : SHIFTS);
  const [selectedCells, setCells] = useState(() => linkParams.getAll('cell'));
  const [selectedUnit, setUnit] = useState('');
  const [origin, setOrigin] = useState(() => linkParams.get('origin') === 'external' ? 'all' : normalizeProductionOrigin(linkParams.get('origin')));
  const period = useMemo(() => getDailySummaryPeriod(date, year), [date, year]);
  const { fromDate, toDate, annual } = period;
  const historyFrom = annual ? fromDate : daysBefore(date, 6);
  // History and the selected day share one snapshot and one goal history.
  const data = useGoalProgressData(historyFrom, toDate, { annual, origin, enabled: !savedReportId && sectorMatches });
  const bounds = useQuery({ queryKey: ['daily-summary-year-bounds', context?.id, user?.id, user?.permission_version],
    queryFn: fetchDailySummaryYearBounds, staleTime: 300_000, enabled: Boolean(user?.id && !savedReportId && sectorMatches) });
  const availableYears = buildDashboardYearOptions(bounds.data?.oldestDate, bounds.data?.newestDate);
  const summaryCells = selectedCells.length ? selectedCells : activeCells.map(c => c.name);
  const full = useMemo(() => analyzeGoalProgress(data.entries, data.context, {
    period: { from: historyFrom, to: toDate }, status: data.status, shifts: selectedShifts,
    ...(selectedCells.length ? { cellNames: selectedCells } : {}),
  }), [data.entries, data.context, data.status, historyFrom, toDate, selectedShifts, selectedCells]);
  const analysis = useMemo(() => ({ ...full, goalBuckets: full.goalBuckets.filter(b => b.date >= fromDate) }), [full, fromDate]);
  const summary = useMemo(() => summaryFromGoalProgress(analysis, { activeCells: summaryCells, shifts: selectedShifts }), [analysis, summaryCells, selectedShifts]);
  const indicatorUnit = summary.totalsByUnit.find(r => r.metric_unit === selectedUnit)?.metric_unit
    || summary.totalsByUnit.find(r => r.entries > 0)?.metric_unit || summary.totalsByUnit[0]?.metric_unit || 'pieces';
  const evolution = useMemo(() => {
    const items = annual ? MONTHS.map((label, i) => ({ label, prefix: `${year}-${String(i + 1).padStart(2, '0')}` }))
      : Array.from({ length: 7 }, (_, i) => { const day = daysBefore(date, 6 - i); return { label: day.slice(5).split('-').reverse().join('/'), prefix: day }; });
    return items.map(item => {
      const part = summaryFromGoalProgress({ goalBuckets: full.goalBuckets.filter(b => b.date.startsWith(item.prefix) && b.metric_unit === indicatorUnit) });
      const row = part.totalsByUnit[0];
      return { date: item.label, rate: row?.efficiencyTarget ?? null, target: row?.target ?? null, realized: row?.realized || 0 };
    });
  }, [annual, year, date, full, indicatorUnit]);
  const entries = full.entries.filter(e => e.date >= fromDate);
  const toggle = (setter, value) => setter(previous => previous.includes(value) ? previous.filter(v => v !== value) : [...previous, value]);
  const refresh = async () => {
    try { await Promise.all([data.refresh(), bounds.refetch({ throwOnError: true })]); toast.success('Produção e metas do resumo atualizadas.'); }
    catch (error) { toast.error(error?.message || 'Não foi possível atualizar o resumo.'); }
  };
  const reportPeriod = { from: fromDate, to: toDate, title: annual ? `Resumo Anual — ${year}` : 'Resumo Diário de Produção',
    label: `${annual ? `Ano completo · ${year}` : `Data: ${date.split('-').reverse().join('/')}`} · Origem: ${origin === 'all' ? 'Todos os apontamentos registrados' : productionOriginLabel(origin)}`,
    filename: annual ? `resumo-anual-${year}` : `resumo-diario-${date}` };

  if (linkParams.get('sector') && linkParams.get('sector') !== context?.id) return <div className="p-6 text-sm">Este relatório pertence a outro setor. Use a troca de setor e selecione o setor autorizado para abrir os dados.</div>;
  if (savedReportId) {
    const snapshot = savedReport.data?.run?.report_snapshot;
    if (savedReport.isPending) return <div className="p-6 text-sm" role="status">Carregando o relatório salvo…</div>;
    if (savedReport.error || !snapshot?.coverage?.complete) return <div className="p-6 text-sm" role="alert">{savedReport.error?.message || 'Não foi possível abrir o relatório salvo.'}</div>;
    const savedSummary = snapshot.summary;
    const liveParams = new URLSearchParams({date:snapshot.productiveDate,sector:snapshot.sector.id});
    snapshot.filters.shifts.forEach(value=>liveParams.append('shift',value));
    snapshot.filters.cells.forEach(value=>liveParams.append('cell',value));
    return <div className="lf-reference-page report-daily-page report-saved-page">
      <ReferencePageHeader eyebrow="Histórico de produção" title="Resumo Diário · relatório salvo" icon={ClipboardList}
        description={`${snapshot.sector.name} · ${snapshot.productiveDate} · Revisão ${snapshot.revision} · ${snapshot.filters.shifts.join(', ')}`}
        actions={savedSummary && <><Link to={`/resumo-diario?${liveParams}`} onClick={()=>{setDate(snapshot.productiveDate);setYear(ANNUAL_FILTER_DISABLED);setShifts(snapshot.filters.shifts);setCells(snapshot.filters.cells);setUnit('');}} className="inline-flex rounded-lg border border-border bg-card px-3 py-2 text-xs font-semibold text-primary">Ver dados atualizados deste período</Link><ExportDailyButton date={snapshot.productiveDate} period={{from:snapshot.period.from,to:snapshot.period.to,title:'Resumo Diário salvo',label:`Revisão ${snapshot.revision}`,filename:`resumo-salvo-${snapshot.reportId}`}} shift={snapshot.filters.shifts} cell={snapshot.filters.cells} summary={savedSummary} generatedBy={user?.name || ''}/></>} />
      <p className="text-xs text-muted-foreground">Conteúdo confirmado em {new Date(snapshot.generatedAt).toLocaleString('pt-BR', { timeZone: snapshot.timezone })}. Este relatório preserva os dados usados no envio.</p>
      {savedSummary && <><SummaryKpis summary={savedSummary} total={savedSummary.total} selectedUnit={savedSummary.totalsByUnit[0]?.metric_unit || 'pieces'} />
        <div className="report-saved-analysis"><div className="space-y-4 min-w-0"><DailyProductionMatrix rows={savedSummary.matrixByCell} shifts={savedSummary.shifts} /><SummaryTable title="Resumo por célula" rows={savedSummary.byCell} keyField="cell" keyLabel="Célula" /></div><aside className="space-y-4 min-w-0"><SummaryTable title="Resumo por turno" rows={savedSummary.byShift} keyField="shift" keyLabel="Turno" /><ReferencePanel title="Registro da entrega" description="Mensagem e anexos preservados na confirmação do relatório.">{savedReport.data.deliveries.flatMap(d=>d.telegram_parts || []).map(part=><TelegramReportPart key={part.index} part={part} snapshot={snapshot}/>)}</ReferencePanel></aside></div></>}
      {!savedSummary && savedReport.data.deliveries.flatMap(d=>d.telegram_parts || []).map(part=><TelegramReportPart key={part.index} part={part} snapshot={snapshot}/>)}
    </div>;
  }

  return <div className="lf-reference-page report-daily-page">
    <div className="space-y-4">
      <span className="block text-[11px] font-extrabold uppercase tracking-wider">{annual ? `METAS E PRODUÇÃO CONSOLIDADAS DE ${year}` : 'ACUMULADO POR TURNO, CÉLULA E UNIDADE OPERACIONAL'}</span>
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
        <h1 className="flex items-center gap-3 text-2xl font-extrabold tracking-tight sm:text-3xl"><ClipboardList className="h-7 w-7 text-primary" />{annual ? `Resumo Anual — ${year}` : 'Resumo Diário'}</h1>
        <div className="flex flex-wrap items-center gap-2.5">
          <Select value={year} onValueChange={setYear}><SelectTrigger aria-label="Ano do resumo" className="h-9 w-48 rounded-xl bg-card text-xs font-semibold"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={ANNUAL_FILTER_DISABLED}>Visualização diária</SelectItem>{availableYears.map(y => <SelectItem key={y} value={y}>Ano completo · {y}</SelectItem>)}</SelectContent></Select>
          <div className="flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2"><Calendar className="h-4 w-4 text-muted-foreground" /><Input aria-label="Data do resumo" type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} disabled={annual} className="h-auto w-32 border-0 bg-transparent p-0 text-xs [color-scheme:light] dark:[color-scheme:dark]" /></div>
          <DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" aria-label="Filtrar por turno" className="h-9 gap-2 rounded-xl text-xs">{selectedShifts.length === 3 ? 'Todos os turnos' : selectedShifts.join(', ') || 'Nenhum turno'}<ChevronDown className="h-3 w-3" /></Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuLabel>Turnos</DropdownMenuLabel><DropdownMenuSeparator />{SHIFTS.map(shift => <DropdownMenuCheckboxItem key={shift} checked={selectedShifts.includes(shift)} onCheckedChange={() => toggle(setShifts, shift)}>{shift}</DropdownMenuCheckboxItem>)}</DropdownMenuContent></DropdownMenu>
          <DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" aria-label="Filtrar por célula" className="h-9 gap-2 rounded-xl text-xs">{selectedCells.length ? `${selectedCells.length} célula(s)` : 'Todas as células'}<ChevronDown className="h-3 w-3" /></Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuLabel>Células</DropdownMenuLabel><DropdownMenuSeparator />{activeCells.map(cell => <DropdownMenuCheckboxItem key={cell.id || cell.name} checked={selectedCells.includes(cell.name)} onCheckedChange={() => toggle(setCells, cell.name)}>{cell.name}</DropdownMenuCheckboxItem>)}</DropdownMenuContent></DropdownMenu>
          <Button variant="outline" size="icon" aria-label="Atualizar dados" disabled={data.isFetching} onClick={refresh}><RefreshCw className={`h-4 w-4 ${data.isFetching ? 'animate-spin' : ''}`} /></Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
        <p>Metas vigentes do cadastro · {data.isFetching ? 'Atualizando...' : data.updatedAt ? `Confirmado às ${new Date(data.updatedAt).toLocaleTimeString('pt-BR')}` : 'Aguardando dados'}</p>
        <label className="flex items-center gap-2">Unidade dos indicadores<select aria-label="Unidade dos indicadores" className="h-9 rounded-xl border border-input bg-card px-3 text-foreground" value={indicatorUnit} onChange={e => setUnit(e.target.value)}>{summary.totalsByUnit.length ? summary.totalsByUnit.map(row => <option key={row.metric_unit} value={row.metric_unit}>{row.unitLabel}</option>) : <option value="pieces">peças</option>}</select></label>
      </div>
    </div>
    <ProductionOriginFilter value={origin} onChange={value => { setOrigin(value); setUnit(''); }} />
    {!annual && <ManualDailyReportSection initialOpen={linkParams.get('manual') === '1'} date={date} onDateChange={setDate} goalContext={data.context} goalsReady={data.status === 'ready'} />}
    {data.status !== 'ready' ? <div role={data.error ? 'alert' : 'status'} className="rounded-xl border border-border bg-card p-4 text-sm">{data.error ? 'Não foi possível confirmar produção, metas e calendário. Os indicadores estão indisponíveis; tente atualizar novamente.' : 'Carregando produção e metas vigentes...'}</div> : <>
      <SummaryKpis summary={summary} total={summary.total} selectedUnit={indicatorUnit} />
      <details className="report-support-context"><summary>Base de cálculo, cobertura da equipe e unidades</summary><PeopleCoverageSummary from={fromDate} to={toDate} cells={selectedCells} shifts={selectedShifts} /><div className="p-3 text-xs leading-relaxed text-muted-foreground">A meta é contada uma vez por data/célula/turno/unidade e respeita sua vigência e o calendário de trabalho. Atualizar a meta recalcula a produção já registrada, sem alterá-la. Peças sem medição física não são convertidas em metros ou chapas. “—” indica ausência de base comparável.</div></details>
      <DailySummaryCharts summary={summary} selectedUnit={indicatorUnit} entries={entries} evolutionData={evolution} attainmentLabel={annual ? `Ano ${year}` : 'Dia selecionado'} />
      <DailyProductionMatrix rows={summary.matrixByCell} shifts={summary.shifts} />
      <div className="grid gap-5 lg:grid-cols-2"><SummaryTable title="Resumo por célula" rows={summary.byCell} keyField="cell" keyLabel="Célula" /><SummaryTable title="Resumo por turno" rows={summary.byShift} keyField="shift" keyLabel="Turno" /></div>
      <div className="flex flex-wrap items-center justify-end gap-3"><ExportDailyButton date={date} period={reportPeriod} shift={selectedShifts} cell={selectedCells} summary={summary} cells={activeCells} generatedBy={user?.name || ''} disabled={data.isFetching} />{!annual && origin === 'all' && <CloseShiftButton date={date} shift={selectedShifts} cell={selectedCells} disabled={data.isFetching} />}</div>
    </>}
  </div>;
}
