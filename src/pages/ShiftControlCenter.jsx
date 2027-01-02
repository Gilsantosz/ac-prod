import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, CalendarDays, CheckCircle2, FilterX, RefreshCw, Search, ShieldCheck, XCircle } from 'lucide-react';
import VisualIcon from '@/components/ui/VisualIcon';
import { Button } from '@/components/ui/button';
import { ReferencePanel } from '@/components/design/ReferencePage';
import { useAuth } from '@/lib/AuthContext';
import { useSectors } from '@/hooks/useSectors';
import { useCells } from '@/hooks/useCells';
import { getCells } from '@/lib/cellsGoalsService';
import { useShiftLotFlow, shiftCenterQueryKey } from '@/hooks/useShiftLotFlow';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { resolveDashboardSectorScope } from '@/lib/dashboardSectorScope';
import { canUserViewRoute } from '@/config/appRoutes';
import { supabase } from '@/lib/supabaseClient';
import { ANNUAL_FILTER_DISABLED } from '@/lib/dashboardPeriod';
import { fetchDashboardGoalContext, fetchDashboardProductionEntries } from '@/lib/dashboardData';
import { fetchDashboardExternalCompletionMetrics } from '@/lib/dashboardExternalCompletion';
import { buildShiftCenterGoalAnalysis } from '@/lib/shiftCenterGoals';
import SortablePanels from '@/components/dashboard/SortablePanels';
import DashboardLayoutSettings from '@/components/dashboard/DashboardLayoutSettings';
import LayoutLockControl from '@/components/dashboard/LayoutLockControl';
import { useDashboardLayout } from '@/hooks/useDashboardLayout';
import '@/styles/dashboard-modern.css';
import '@/styles/productivity-workspace.css';
import { isAuditedCompletionEntry } from '@/lib/productionMetrics';
import { fetchMesAlerts } from '@/lib/mesAlertsDashboard';
import { canShowOperationalLotProgress } from '@/components/dashboard/GeneralLotProgressPanel';
import { alertServerSearch, applyShiftFilters, buildCellBoard, buildDataHealth, groupAlertsByCause, sameName, shiftPeriod } from '@/lib/shiftCenter';
import { currentShiftName, defaultShiftFor, shiftClock } from '@/lib/shiftClock';
import { useShiftWindows } from '@/hooks/useShiftClockSync';
import { buildCellPace, unitProjection } from '@/lib/shiftCenterPace';
import { buildAttentionItems, buildHandoverSummary } from '@/lib/shiftCenterAttention';
import { buildMachineStatus } from '@/lib/shiftMachineStatus';
import { buildLotFlows, buildShiftSummary, buildStageCards, lotAttentionItems, separationQueue } from '@/lib/lotFlow';
import { AttentionPanel, HandoverPanel, ShiftClockStrip } from '@/components/management/ShiftCenterLive';
import ShiftCenterShortcuts from '@/components/management/ShiftCenterShortcuts';
import ShiftMachineStatusPanel from '@/components/management/ShiftMachineStatusPanel';
import { BlocksPanel, LotFlowStrip, SeparationQueuePanel, ShiftSummaryStrip } from '@/components/production/LotFlowPanels';
import { markShiftCenterTrail } from '@/lib/shiftCenterNavigation';
import '@/styles/reference-pages.css';
import '@/styles/mes-reference.css';
import '@/styles/shift-center.css';

const REFRESH_MS = 60_000;
const SLOW_REFRESH_MS = 5 * REFRESH_MS;
// Hoje: a assinatura de produção renova as leituras a cada bipe, no máximo a cada 20 s.
const LIVE_REFRESH_MS = 20_000;
const SEARCH_DELAY_MS = 400;
const EMPTY = Object.freeze([]);
// Orçamento de atualização, como no painel: avisos remotos não relêem antes do intervalo e erro espera o Atualizar.
const budget = ms => ({ manualRecoveryOnError: true, minRefreshIntervalMs: ms, recoveryStaleTimeMs: ms });
const QUERY = { refetchOnWindowFocus: false, refetchOnReconnect: false, retry: 1, staleTime: 30_000, refetchInterval: REFRESH_MS };
const todayInSaoPaulo = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const timeLabel = iso => (Number.isFinite(Date.parse(iso)) ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '—');
const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };
/** Selo de identidade visual do sistema (mesmo do Resumo diário e do menu). */
const Mark = ({ kind, name, category = 'management', size = 'sm' }) => <VisualIcon kind={kind} name={name} category={category}
  className={size === 'sm' ? 'size-7 rounded-lg' : 'size-9 rounded-xl'} iconClassName={size === 'sm' ? 'size-4' : 'size-5'} />;

function PanelState({ loading, error, empty, children }) {
  if (error) return <p role="alert" className="flex items-center gap-1.5 text-xs text-rose-600"><XCircle aria-hidden="true" className="h-3.5 w-3.5" />Não foi possível carregar agora. Use Atualizar.</p>;
  if (loading) return <p role="status" className="text-xs text-muted-foreground">Carregando…</p>;
  if (empty) return <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />{empty}</p>;
  return children;
}

function DataHealthPanel({ items, loading }) {
  return <ReferencePanel title="Confiabilidade dos números" icon={ShieldCheck}
    description="O que falta registrar para a central refletir a fábrica. Nenhum valor é estimado para cobrir a falta.">
    <PanelState loading={loading} empty={!items.length && 'Os dados de hoje estão completos.'}>
      <ul className="grid gap-2 md:grid-cols-2" aria-label="Pendências de dados">
        {items.map(item => {
          const body = <>
            <Mark kind={item.id} size="md" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-foreground">{item.title}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{item.detail}</p>
              {item.action && <span className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary">{item.action.label}<ArrowUpRight aria-hidden="true" className="h-3 w-3" /></span>}
            </div>
          </>;
          const tone = item.tone === 'rose' ? 'border-rose-500/30 bg-rose-500/[0.04]' : item.tone === 'amber' ? 'border-amber-500/30 bg-amber-500/[0.05]' : 'border-border/60';
          return <li key={item.id}>
            {item.action ? <Link to={item.action.path} className={`lf-shift-row flex gap-3 border px-3.5 py-3 ${tone}`}>{body}</Link>
              : <div className={`flex gap-3 rounded-xl border px-3.5 py-3 ${tone}`}>{body}</div>}
          </li>;
        })}
      </ul>
    </PanelState>
  </ReferencePanel>;
}

const EMPTY_FILTERS = { cell: '', lot: '', orderId: '', status: '', search: '' };
// Central = ação: o que fazer agora. A faixa de lotes e o resumo do turno ficam fixos no topo
// (os mesmos do Painel); os cards de meta, roteiro consolidado, ritmo, lotes, reposições e
// alertas que se repetiam viraram Atenção agora, Pedidos para separar e Bloqueios.
const SHIFT_PANEL_IDS = ['attention', 'separation', 'machines', 'blocks', 'handover', 'health'];
const SHIFT_GRID = {
  attention: { x: 0, y: 0, w: 6, h: 17 }, separation: { x: 6, y: 0, w: 6, h: 17 },
  blocks: { x: 0, y: 17, w: 12, h: 11 }, machines: { x: 0, y: 28, w: 12, h: 15 },
  handover: { x: 0, y: 43, w: 6, h: 13 }, health: { x: 6, y: 43, w: 6, h: 13 },
};
const SHIFT_LAYOUT = { profileField: 'shift_center_layout', layoutVersion: 2, normalWidth: 6, defaultHeight: 8, rowHeight: 27, gap: 16,
  defaultHalfPanels: ['attention', 'separation', 'handover', 'health'], initialGrid: SHIFT_GRID, defaultGrid: SHIFT_GRID };

function ShiftCenterContent({ scope, userId, user, authorizedCells = EMPTY }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const layout = useDashboardLayout(SHIFT_PANEL_IDS, SHIFT_LAYOUT);
  const today = todayInSaoPaulo();
  const [shiftChoice, setShift] = useState(null);
  const [periodValue, setPeriodValue] = useState('today');
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(timer); }, []);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const setFilter = (name, value) => setFilters(old => ({ ...old, [name]: value, ...(name === 'lot' && { orderId: '' }) }));
  const cellNames = useMemo(() => (scope.cellNames === undefined ? (authorizedCells || []).map(cell => cell.name) : scope.cellNames)
    .map(name => String(name).trim().replace(/\s+/g, ' ')).filter(Boolean), [scope.cellNames, authorizedCells]);
  const range = useMemo(() => shiftPeriod(periodValue, today), [periodValue, today]);
  const ranged = range.days > 1;
  const period = useMemo(() => ({ mode: 'range', valid: true, from: range.from, to: range.to }), [range]);
  const readOptions = { cellNames: scope.cellNames, period };
  const key = shiftCenterQueryKey(userId, scope.id, today);
  // Reusa o cadastro bruto do setor já autorizado. useCells aplica atribuições
  // operacionais individuais, que não delimitam a visão gerencial do setor.
  const cellConfiguration = useQuery({ queryKey: ['cells', userId, user?.permission_version], queryFn: getCells,
    staleTime: REFRESH_MS, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false, meta: budget(REFRESH_MS) });
  const configuredCells = useMemo(() => (cellConfiguration.data || EMPTY).filter(cell =>
    cell.active !== false && cellNames.some(name => sameName(name, cell.name))), [cellConfiguration.data, cellNames]);
  const can = {
    lots: canShowOperationalLotProgress(user), replacements: canUserViewRoute(user, '/reposicao'),
    alerts: canUserViewRoute(user, '/alertas-mes'), quality: canUserViewRoute(user, '/qualidade'),
  };
  // Cada período aguarda sua própria base completa. A atualização da mesma
  // consulta mantém o resultado anterior, sem atribuí-lo a um intervalo novo.
  const productionQuery = { ...QUERY, refetchInterval: ranged ? SLOW_REFRESH_MS : REFRESH_MS,
    meta: budget(ranged ? SLOW_REFRESH_MS : LIVE_REFRESH_MS) };
  const slowQuery = { ...QUERY, refetchInterval: SLOW_REFRESH_MS, meta: budget(SLOW_REFRESH_MS) };

  const production = useQuery({ queryKey: [...key, 'production', scope.cellNames, range.from], ...productionQuery,
    queryFn: ({ signal }) => fetchDashboardProductionEntries(today, ANNUAL_FILTER_DISABLED, { ...readOptions, signal }) });
  const goals = useQuery({ queryKey: [...key, 'goals', scope.cellNames, range.from], ...slowQuery,
    queryFn: ({ signal }) => fetchDashboardGoalContext(today, ANNUAL_FILTER_DISABLED, { ...readOptions, signal }) });
  const external = useQuery({ queryKey: [...key, 'external', scope.cellNames, range.from], ...slowQuery,
    queryFn: ({ signal }) => fetchDashboardExternalCompletionMetrics(today, ANNUAL_FILTER_DISABLED, { ...readOptions, dateRange: { from: range.from, to: range.to }, partitioned: true, signal }) });
  // Lotes, roteiros (até 2 leituras por vez, lote escolhido primeiro), pedidos, peças paradas e
  // máquinas: as mesmas chaves do Painel e do Modo TV.
  const flow = useShiftLotFlow({ userId, scope, today, lots: can.lots, withMachines: true, selectedLot: filters.lot });
  const summary = flow.summary;

  const shifts = useMemo(() => [...new Set([...(goals.data?.goals || []), ...(goals.data?.machineGoals || [])].map(goal => String(goal.shift || '').trim()).filter(Boolean))].sort(), [goals.data]);
  // Hoje a Central abre no turno do relógio (quando ele tem meta e já começou); o usuário pode trocar.
  const shift = shiftChoice ?? (ranged || !goals.data ? 'all' : defaultShiftFor(shifts, now));
  // O relógio segue o horário dos turnos da Capacidade e se refaz quando ele muda.
  const shiftWindows = useShiftWindows();
  const clock = useMemo(() => (ranged ? null : shiftClock(shift, { now, availableShifts: shifts })), [ranged, shift, now, shifts, shiftWindows]);
  const analysisStatus = production.isError || goals.isError || external.isError || cellConfiguration.error ? 'error'
    : production.data && goals.data && external.data && cellConfiguration.data && cellConfiguration.isFetched ? 'ready' : 'loading';
  const analysis = useMemo(() => {
    const physical = (production.data || []).filter(entry => !isAuditedCompletionEntry(entry));
    return buildShiftCenterGoalAnalysis([...physical, ...(external.data?.entries || [])], goals.data || {}, {
      period: { from: range.from, to: range.to }, filters: { cell: 'all', shift }, validCells: cellNames,
      cells: configuredCells, displayCell: filters.cell, status: analysisStatus,
    });
  }, [production.data, external.data, goals.data, range, shift, cellNames, analysisStatus, configuredCells, filters.cell]);
  const readyCells = analysisStatus === 'ready' ? analysis.cells : EMPTY;
  // Bipagens e última leitura são de hoje; em intervalos maiores ficam fora das linhas.
  const fullBoard = useMemo(() => buildCellBoard(readyCells, ranged ? [] : summary.data?.collection), [readyCells, ranged, summary.data]);
  const rankedLots = flow.ranked;
  const orderOptions = useMemo(() => (filters.lot ? (flow.orders.data || EMPTY).filter(order => order.batchId === filters.lot) : EMPTY), [filters.lot, flow.orders.data]);
  const selectedOrder = orderOptions.find(order => order.id === filters.orderId) || null;
  // Pedido e busca filtram os alertas no servidor (o resumo não traz pedido nem cliente).
  // A busca espera a digitação parar; cada consulta usa somente seu próprio resultado.
  const [typedSearch, setTypedSearch] = useState('');
  useEffect(() => { const timer = setTimeout(() => setTypedSearch(filters.search), SEARCH_DELAY_MS); return () => clearTimeout(timer); }, [filters.search]);
  const alertSearch = alertServerSearch({ lots: rankedLots, order: selectedOrder, search: typedSearch });
  const alerts = useQuery({ queryKey: [...key, 'alerts', alertSearch], ...QUERY, meta: budget(REFRESH_MS), enabled: can.alerts,
    queryFn: ({ signal }) => fetchMesAlerts(supabase, signal, { resolved: false, ...(alertSearch && { search: alertSearch }) }) });
  const view = useMemo(() => applyShiftFilters({ lots: rankedLots, replacements: summary.data?.replacements, alerts: alerts.data || null },
    { lot: filters.lot, order: selectedOrder, cell: filters.cell, status: filters.status, search: filters.search }),
  [rankedLots, summary.data, alerts.data, filters, selectedOrder]);
  const alertCauses = useMemo(() => (view.alerts ? groupAlertsByCause(view.alerts) : null), [view.alerts]);
  // Fluxo dos lotes visíveis no recorte (lote, situação e busca da tela).
  const visibleIds = useMemo(() => new Set([...view.lots.active, ...view.lots.done].map(lot => lot.batch_id)), [view.lots]);
  const todayEntries = useMemo(() => (production.data || []).filter(entry => entry.date === today), [production.data, today]);
  const flows = useMemo(() => (can.lots ? buildLotFlows({ lots: (summary.data?.lots || []).filter(lot => visibleIds.has(lot.batch_id)), routes: flow.routes,
    orders: flow.orders.data, entries: todayEntries, stalled: flow.stalled, now: now.getTime() }) : EMPTY),
  [can.lots, summary.data, visibleIds, flow.routes, flow.orders.data, todayEntries, flow.stalled, now]);
  const lotCodes = useMemo(() => new Map((summary.data?.lots || []).map(lot => [lot.batch_id, lot.code])), [summary.data]);
  const clockFor = useMemo(() => {
    if (ranged || shift !== 'all') return null;
    const map = new Map();
    for (const bucket of analysis.goalBuckets || []) if (bucket.target > 0 && bucket.shift) {
      const id = `${String(bucket.cell).trim().toLowerCase()}|${bucket.metric_unit}`;
      if (!map.has(id)) map.set(id, new Set());
      map.get(id).add(String(bucket.shift).trim());
    }
    return cell => { const shifts = map.get(`${String(cell.cell).trim().toLowerCase()}|${cell.metric_unit}`); return shifts?.size ? shiftClock('all', { now, availableShifts: [...shifts] }) : null; };
  }, [ranged, shift, analysis.goalBuckets, now, shiftWindows]);
  const stageCards = useMemo(() => (analysisStatus === 'ready' && !ranged ? buildStageCards({ cells: analysis.cells.filter(cell => !filters.cell || sameName(cell.cell, filters.cell)),
    entries: analysis.entries, clock, clockFor, lotCodes, now: now.getTime() }) : EMPTY), [analysisStatus, ranged, analysis, filters.cell, clock, clockFor, lotCodes, now]);
  // Células produtivas = as que têm meta ou produção hoje (ADM, almoxarifado etc. não entram na cobrança de bipagem).
  const productiveCells = useMemo(() => {
    const names = [...new Set(fullBoard.rows.map(row => row.cell))];
    return names.length ? names : cellNames;
  }, [fullBoard.rows, cellNames]);
  const health = useMemo(() => buildDataHealth({ summary: summary.data, board: fullBoard, cellNames: productiveCells, analysisStatus, missingTargets: analysis.missingTargets || 0 }),
    [summary.data, fullBoard, productiveCells, analysisStatus, analysis.missingTargets]);
  const replacements = view.replacements;
  const refreshing = [production, goals, external, summary, alerts].some(query => query.isFetching);
  const updatedAt = Math.max(production.dataUpdatedAt || 0, summary.dataUpdatedAt || 0);

  // Atualizar renova as leituras do turno; o roteiro dos lotes segue o próprio orçamento de 5 min
  // (só o lote selecionado é relido), para não disparar uma consulta pesada por lote a cada clique.
  const refresh = () => {
    void cellConfiguration.refetch?.();
    queryClient.invalidateQueries({ queryKey: key, predicate: query => query.queryKey[4] !== 'route' });
    if (filters.lot) queryClient.invalidateQueries({ queryKey: [...key, 'route', filters.lot] });
  };
  const mainLoading = analysisStatus === 'loading';
  // Qualquer link aberto daqui mantém os atalhos da central na página de destino.
  const rememberTrail = event => { if (event.target.closest?.('a[href]')) markShiftCenterTrail(userId); };
  const periodLabel = ranged ? `Últimos ${range.days} dias` : 'Hoje';
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const cellHref = cell => `/?cell=${encodeURIComponent(cell)}`;

  const machineRows = useMemo(() => (flow.machineSources.data ? buildMachineStatus({ ...flow.machineSources.data, now: now.getTime(), cellNames: filters.cell ? [filters.cell] : cellNames }).rows : null),
    [flow.machineSources.data, now, filters.cell, cellNames]);
  const stalled = flow.stalled;
  // Ritmo e projeção por célula no turno escolhido.
  const pace = analysisStatus === 'ready' ? buildCellPace(analysis.cells, clock) : EMPTY;
  const visiblePace = filters.cell ? pace.filter(row => sameName(row.cell, filters.cell)) : pace;
  const attention = [...buildAttentionItems({
    pace: visiblePace, clock, stalled: can.lots ? stalled : null, replacements: can.replacements ? replacements : null,
    alerts: can.alerts ? alertCauses : null, machines: machineRows, cellHref,
  }), ...(can.lots ? lotAttentionItems(flows, { now: now.getTime(), replacementAgeByLot: flow.replacementAgeByLot }) : [])]
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  const shiftSummary = buildShiftSummary({ cards: stageCards, flows, stalled: can.lots ? stalled : null, downtime: ranged ? null : summary.data?.downtime });
  const queue = useMemo(() => separationQueue(flows), [flows]);
  const unitsWithProjection = (analysis.displayUnits || []).map(row => ({ ...row, projection: clock?.projectable && row.target != null ? unitProjection(row, clock) : null }));
  // "Tudo em ordem" só depois de conferir todas as fontes; fonte com falha nunca vira ausência de problema.
  const attentionLoading = mainLoading || summary.isLoading || flow.machineSources.isLoading
    || (can.alerts && alerts.isLoading) || (can.lots && rankedLots.active.length > 0 && flow.stalledQuery.isLoading);
  const unchecked = [analysisStatus === 'error' && 'metas', summary.isError && 'lotes e reposições', flow.machineSources.isError && 'máquinas',
    can.alerts && alerts.isError && 'alertas', can.lots && flow.stalledQuery.isError && 'peças paradas', can.lots && flow.routeErrors > 0 && 'roteiro de lotes'].filter(Boolean);
  const handoverReady = !attentionLoading;
  const handover = handoverReady ? buildHandoverSummary({ sectorName: scope.name, date: today, period: ranged ? range : null, clock, units: unitsWithProjection, pace: visiblePace, attention,
    replacements: can.replacements ? replacements : null, alerts: can.alerts ? alertCauses : null, lots: can.lots ? flows : null, unchecked, generatedAt: now }) : null;
  // Capacidade abre já no recorte da Central: um dia só vira o dia do painel e um turno, o turno do painel.
  const coverageParams = new URLSearchParams({ from: range.from, to: range.to, sector: scope.id });
  for (const name of filters.cell ? [filters.cell] : cellNames) coverageParams.append('cell', name);
  if (shift !== 'all') coverageParams.append('shift', shift);
  const coverageSearch = coverageParams.toString();
  const ordersLoading = can.lots && (summary.isLoading || flow.orders.isLoading || (flows.length > 0 && flows.every(lot => !lot.loaded)));
  const panels = [
    { id: 'attention', title: 'Atenção agora', node: <AttentionPanel items={attention} loading={attentionLoading} unchecked={unchecked} /> },
    ...(can.lots ? [{ id: 'separation', title: 'Pedidos para separar', node: <SeparationQueuePanel queue={queue} loading={ordersLoading} /> }] : []),
    { id: 'machines', title: 'Máquinas agora', node: <ShiftMachineStatusPanel date={today} cellNames={filters.cell ? [filters.cell] : cellNames} queryKey={key} /> },
    ...(can.lots || can.replacements || can.alerts ? [{ id: 'blocks', title: 'Bloqueios', node: <BlocksPanel replacements={summary.data ? replacements : null}
      stalled={stalled} alerts={alertCauses} now={now.getTime()} canReplacements={can.replacements} canLots={can.lots} canAlerts={can.alerts} /> }] : []),
    { id: 'handover', title: 'Passagem de turno', node: <HandoverPanel summary={handover} ready={handoverReady} /> },
    { id: 'health', title: 'Confiabilidade dos números', node: <DataHealthPanel items={health} loading={summary.isLoading} /> },
  ];

  return <div className="mes-reference mes-dashboard lf-shift-center mx-auto max-w-[1700px]" data-reference-page="shift-center" onClickCapture={rememberTrail}>
    <header className="mes-dashboard-header">
      <div className="min-w-0"><h1>Central do Turno</h1>
        <p className="lf-shift-subtitle">{scope.name || 'Setor'} · {today.split('-').reverse().join('/')}{updatedAt ? ` · Atualizado às ${timeLabel(new Date(updatedAt).toISOString())}` : ''}</p>
        <ShiftClockStrip clock={clock} live={!ranged} ranged={ranged} /></div>
      <div className="mes-primary-filters">
        <label className="mes-period-control"><span>Período</span><CalendarDays aria-hidden="true" />
          <select aria-label="Período" value={periodValue} onChange={event => setPeriodValue(event.target.value)}>
            <option value="today">Hoje</option><option value="7d">Últimos 7 dias</option><option value="14d">Últimos 14 dias</option></select></label>
        <label><span className="sr-only">Célula</span><select aria-label="Célula" value={filters.cell} onChange={event => setFilter('cell', event.target.value)}>
          <option value="">Todas as células</option>{cellNames.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
        <label><span className="sr-only">Lote</span><select aria-label="Lote" value={filters.lot} disabled={!can.lots} onChange={event => setFilter('lot', event.target.value)}>
          <option value="">Todos os lotes</option>{[...rankedLots.active, ...rankedLots.done].map(lot => <option key={lot.batch_id} value={lot.batch_id}>Lote {lot.code}</option>)}</select></label>
        <DashboardLayoutSettings normalColumns={2} panels={panels} configuration={layout.configuration} onApply={layout.configure} disabled={!layout.ready} locked={layout.locked} saving={layout.saving} />
        <LayoutLockControl locked={layout.locked} standard={layout.standard} modified={layout.modified} disabled={!layout.ready} saving={layout.saving}
          onLockChange={layout.setLocked} onSaveStandard={layout.saveStandard} onRestoreStandard={layout.restoreStandard} />
        <Button variant="outline" onClick={refresh} disabled={refreshing} className="mes-refresh"><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} /> Atualizar</Button>
      </div>
    </header>
    {mainLoading && <p role="status" className="px-1 text-sm text-muted-foreground">Carregando produção e metas para {periodLabel.toLocaleLowerCase('pt-BR')}…</p>}
    <div className="mes-secondary-filters" aria-label="Filtros da Central do Turno">
      <label className="mes-search"><Search aria-hidden="true" /><span className="sr-only">Lote, pedido ou cliente</span>
        <input aria-label="Lote, pedido ou cliente" placeholder="Buscar por lote, pedido ou cliente…" value={filters.search} onChange={event => setFilter('search', event.target.value)} /></label>
      <label title={filters.lot ? undefined : 'Escolha um lote para filtrar por pedido.'}><span className="sr-only">Pedido</span>
        <select aria-label="Pedido" value={filters.orderId} disabled={!filters.lot || !orderOptions.length} onChange={event => setFilter('orderId', event.target.value)}>
          <option value="">{filters.lot ? flow.orders.isLoading ? 'Carregando pedidos…' : 'Todos os pedidos' : 'Todos os pedidos (escolha um lote)'}</option>
          {orderOptions.map(order => <option key={order.id} value={order.id}>{order.order || order.lotCode}{order.customer ? ` · ${order.customer}` : ''}</option>)}</select></label>
      <label><span className="sr-only">Situação dos lotes</span><select aria-label="Situação dos lotes" value={filters.status} onChange={event => setFilter('status', event.target.value)}>
        <option value="">Todas as situações</option><option value="active">Em produção</option><option value="done">Produção concluída</option></select></label>
      <label><span className="sr-only">Turno</span><select aria-label="Turno da central" value={shift} onChange={event => setShift(event.target.value)}>
        <option value="all">Dia inteiro</option>{shifts.map(item => <option key={item} value={item}>{item}{!ranged && item === currentShiftName(now) ? ' (agora)' : ''}</option>)}</select></label>
      <button type="button" className="lf-shift-clear" disabled={!activeFilters} onClick={() => setFilters(EMPTY_FILTERS)}><FilterX aria-hidden="true" />Limpar filtros{activeFilters > 0 && <span aria-label={`${activeFilters} filtro(s) aplicado(s)`}>{activeFilters}</span>}</button>
    </div>

    <ShiftCenterShortcuts user={user} pathname="/central-turno" searchByPath={{ '/capacidade-turno': coverageSearch }} />

    {can.lots && <LotFlowStrip flows={flows} loading={flow.loading} error={summary.isError} updatedAt={flow.updatedAt}
      routeNote={flow.routeErrors ? `${flow.routeErrors} lote(s) sem roteiro confirmado` : ''}
      onSelect={id => { markShiftCenterTrail(userId); navigate(`/?lote=${encodeURIComponent(id)}#roteiro-lote`); }} />}
    <ShiftSummaryStrip summary={shiftSummary} clock={clock} lotsAvailable={can.lots} />

    <section aria-label="Indicadores do turno">
      <SortablePanels panels={panels} order={layout.order} sizes={layout.sizes} grid={layout.grid} layoutOptions={SHIFT_LAYOUT}
        editable={layout.ready} locked={layout.locked} onReorder={layout.reorder} onToggleHide={layout.toggleHidden} onToggleSize={layout.toggleSize}
        onCommitGrid={layout.commitGrid} onResetSize={layout.resetSize} />
    </section>
  </div>;
}

function NoAuthorizedSector() {
  return <div className="space-y-2 p-8" role="status"><h1 className="text-xl font-semibold">Nenhum setor autorizado</h1><p className="text-muted-foreground">Solicite ao administrador a autorização para visualizar os indicadores do seu setor.</p></div>;
}

function LegacyCellsContent(props) {
  const { activeCells } = useCells();
  return <ShiftCenterContent {...props} authorizedCells={activeCells} />;
}

function LegacyShiftControlCenter({ user }) {
  const { sectors = [], isLoading, error, refetch, accessEnforced, isAdmin: serverAdmin } = useSectors();
  const isAdmin = serverAdmin === true && user?.active !== false;
  const scope = useMemo(() => resolveDashboardSectorScope({ sectors, isAdmin, enforced: accessEnforced }), [sectors, isAdmin, accessEnforced]);
  if (isLoading) return <div className="p-8" role="status">Verificando acesso aos setores…</div>;
  if (error) return <div className="space-y-3 p-8" role="alert"><p>Não foi possível confirmar seu acesso aos setores.</p><Button variant="outline" onClick={() => refetch()}>Tentar novamente</Button></div>;
  if (!user || user.active === false || !scope.allowed) return <NoAuthorizedSector />;
  if (scope.cellNames === undefined) return <LegacyCellsContent key={`${user.id}:${scope.id}`} scope={scope} userId={user.id} user={user} />;
  return <ShiftCenterContent key={`${user.id}:${scope.id}`} scope={scope} userId={user.id} user={user} />;
}

export default function ShiftControlCenter() {
  const { user } = useAuth();
  const workspace = useSectorWorkspace();
  const context = workspace?.context;
  const scope = useMemo(() => {
    if (!user?.id || user.active === false || !context || context.active !== true
      || typeof context.id !== 'string' || !context.id || context.accountId !== user.id
      || !Array.isArray(context.cells) || context.cells.some(cell => !cell || typeof cell.name !== 'string')) return null;
    const cells = context.cells.filter(cell => cell.active !== false);
    return { id: context.id, name: context.name, generation: context.generation, cells,
      cellNames: [...new Set(cells.map(cell => cell.name.trim().replace(/\s+/g, ' ')).filter(Boolean))].sort() };
  }, [context, user?.id, user?.active]);
  // The workspace already confirmed this actor/sector on the server and owns
  // revalidation, revocation and cache isolation. Never fall back if it is present
  // but invalid; only standalone legacy screens use their separate access hook.
  if (!workspace) return <LegacyShiftControlCenter user={user} />;
  if (!scope) return <NoAuthorizedSector />;
  return <ShiftCenterContent key={`${user.id}:${scope.id}:${scope.generation}:${user.permission_version || ''}`} scope={scope} userId={user.id} user={user} />;
}
