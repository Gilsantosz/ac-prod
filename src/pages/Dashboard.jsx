import { DismissibleDetails } from '@/components/ui/dismissible-details';
import AnnualProductionHistoryPanel from '@/components/dashboard/AnnualProductionHistoryPanel';
import ProductionOriginFilter from '@/components/reports/ProductionOriginFilter';
import { filterProductionOrigin, includesExternalProduction, normalizeProductionOrigin, productionOriginLabel } from '@/lib/productionOrigin';
import { isAuditedCompletionEntry } from '@/lib/productionMetrics';
import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient, isCancelledError } from '@tanstack/react-query';
import { dashboardActorKey, refreshDashboardSources, useDashboardQuerySchedule } from '@/hooks/useDashboardQuerySchedule';
import { format, subDays } from 'date-fns';
import { Monitor, Minimize2, Maximize2, Sun, Moon, ChevronLeft, ChevronRight, Pause, Play, RefreshCw, LogOut, Info, Layers3, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTheme } from '@/hooks/useTheme';
import { useAuth } from '@/lib/AuthContext';
import { useSectors } from '@/hooks/useSectors';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { resolveDashboardSectorScope } from '@/lib/dashboardSectorScope';
import SectorSelector from '@/components/dashboard/SectorSelector';
import ProductionMixChart from '@/components/dashboard/ProductionMixChart';
import DashboardProductivityPanel from '@/components/dashboard/DashboardProductivityPanel';
import DashboardExternalCompletionNotice from '@/components/dashboard/DashboardExternalCompletionNotice';
import '@/styles/dashboard-modern.css';

import ExecutiveDashboard, { ExecutiveGoalCoverage } from '@/components/reports/ExecutiveDashboard';
import { aggregateAnalysis } from '@/lib/operationalAnalysis';
import { buildDashboardGoalAnalysis, aggregateFlowTotals } from '@/lib/dashboardGoalAnalysis';
import { unitTotalLabel } from '@/lib/flowTotals';
import '@/components/reports/referenceReports.css';
import '@/components/dashboard/productivityReference.css';
import '@/styles/productivity-workspace.css';
import PeopleCoverageSummary from '@/components/people/PeopleCoverageSummary';
import TvBrandHeading from '@/components/dashboard/TvBrandHeading';
import TvClock from '@/components/dashboard/TvClock';
import { useKiosk } from '@/lib/KioskContext';
import { useCells } from '@/hooks/useCells';
import {
  isFullscreenActive,
  isFullscreenSupported,
  enterFullscreen,
  exitFullscreen
} from '@/lib/fullscreenService';
import KioskCellControl from '@/components/dashboard/KioskCellControl';
import HourlyChart from '@/components/dashboard/HourlyChart';
import ShiftCellPanel from '@/components/dashboard/ShiftCellPanel';
import DashboardFilters from '@/components/dashboard/DashboardFilters';
import ExportMenu from '@/components/dashboard/ExportMenu';
import CellReportButton from '@/components/dashboard/CellReportButton';
import { detectEfficiencyDrop, detectSustainedLowEfficiency } from '@/lib/productionMetrics';
import { useLowEfficiencyAlert } from '@/hooks/useLowEfficiencyAlert';
import LowEfficiencyAlertModal from '@/components/dashboard/LowEfficiencyAlertModal';
import GoalPeriodSummary from '@/components/dashboard/GoalPeriodSummary';
import SortablePanels from '@/components/dashboard/SortablePanels';
import { useDashboardLayout } from '@/hooks/useDashboardLayout';
import { usePerformanceAlert } from '@/hooks/usePerformanceAlert';
import { useEfficiencyDropAlert } from '@/hooks/useEfficiencyDropAlert';
import DashboardLayoutSettings from '@/components/dashboard/DashboardLayoutSettings';
import LayoutLockControl from '@/components/dashboard/LayoutLockControl';
import GeneralLotProgressPanel, { canShowOperationalLotProgress } from '@/components/dashboard/GeneralLotProgressPanel';
import AnnualProductionSummary from '@/components/dashboard/AnnualProductionSummary';
import {
  ANNUAL_FILTER_DISABLED,
  buildDashboardYearOptions,
  getDashboardPeriodRange,
  getDashboardWeekPeriod,
  resolveDashboardPeriod,
} from '@/lib/dashboardPeriod';
import {
  fetchDashboardProductionEntries,
  fetchDashboardYearBounds,
  fetchDashboardGoalContext,
  fetchDashboardQualityContext,
} from '@/lib/dashboardData';
import { fetchDashboardExternalCompletionMetrics } from '@/lib/dashboardExternalCompletion';
import { buildMachineGoalAnalysis, withMachineGoalFallback } from '@/lib/machineGoals';
import { oeeModel } from '@/lib/oeeMetrics';
import { fetchOeeFacts } from '@/lib/oeeFacts';
import { stopMinutes } from '@/lib/oeeEngine';
import MachineGoalPanel from '@/components/dashboard/MachineGoalPanel';
import { DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT, dashboardExternalCompletionRefreshOptions, dashboardExternalCompletionRanges } from '@/lib/dashboardExternalCompletionQuery';
import { REPORT_TIME_ZONE } from '@/lib/reports/reportDataUtils';
import { getUnitLabel } from '@/lib/productionUnitRules';
import { useShiftLotFlow } from '@/hooks/useShiftLotFlow';
import { buildLotFlows, buildShiftSummary, buildStageCards, buildStageHistory, lotAttentionItems } from '@/lib/lotFlow';
import { shiftClock } from '@/lib/shiftClock';
import { useShiftWindows } from '@/hooks/useShiftClockSync';
import { buildAttentionItems } from '@/lib/shiftCenterAttention';
import { buildMachineStatus } from '@/lib/shiftMachineStatus';
import { sameName } from '@/lib/shiftCenter';
import {
  LotFlowCard, LotFlowStrip, LotRoutePanel, LotStageMatrix, ShiftSummaryStrip, StageCard, StageHistoryTable, StageProductionGrid,
  TvAttentionList, TvLotPage,
} from '@/components/production/LotFlowPanels';

const PRIMARY_PANELS = ['cellChart', 'productionMix', 'shiftChart', 'hourly', 'generalLotProgress', 'weeklyTrend'];
// Dia: lotes × etapas, ritmo por hora e atingimento por etapa. Os demais painéis ficam para os períodos.
const PANEL_IDS = ['lotMatrix', 'hourly', 'stageHistory', 'goalTrend', ...PRIMARY_PANELS.filter(id => id !== 'hourly'), 'productivity', 'realtimeProgress', 'monthlyTracker', 'goalProgress'];
const DAY_GRID = { lotMatrix: { x: 0, y: 0, w: 12, h: 10 }, hourly: { x: 0, y: 10, w: 6, h: 11 }, stageHistory: { x: 6, y: 10, w: 6, h: 11 },
  goalTrend: { x: 0, y: 21, w: 12, h: 8 }, cellChart: { x: 0, y: 29, w: 3, h: 8 }, productionMix: { x: 3, y: 29, w: 3, h: 8 },
  shiftChart: { x: 6, y: 29, w: 3, h: 8 }, generalLotProgress: { x: 0, y: 37, w: 12, h: 8 } };
const TV_SECONDS = 15;
const CLOSED_DAY_CLOCK = Object.freeze({ started: true, ended: true, projectable: false, elapsedHours: 0, remainingHours: 0, totalHours: 0 });
const QUARTER_PANELS = ['cellChart', 'productionMix', 'shiftChart', 'hourly', 'weeklyTrend'];
const STANDARD_UNITS = ['pieces', 'sheets', 'meters'];
const DEFAULT_HIDDEN = ['weeklyTrend', 'productivity', 'realtimeProgress', 'monthlyTracker', 'goalProgress'];
const GOAL_REGISTRY_PATH = '/celulas-metas';
const productionDay = new Intl.DateTimeFormat('sv-SE', { timeZone: REPORT_TIME_ZONE });
const productionTime = new Intl.DateTimeFormat('pt-BR', { timeZone: REPORT_TIME_ZONE, hour: '2-digit', minute: '2-digit' });
const LAYOUT_OPTIONS = { layoutVersion: 2, initialGrid: DAY_GRID, presetVersion: 4, normalWidth: 3, defaultHeight: 8, defaultHalfPanels: QUARTER_PANELS, rowHeight: 27, gap: 16,
  // Produção × meta (7 dias) chegou na versão 4: entra no topo de quem já tinha layout salvo.
  insertedPanels: [{ id: 'goalTrend', version: 4, h: 8 }],
  legacyOrder: ['cellChart', 'productionMix', 'hourly', 'generalLotProgress', 'shiftChart', 'productivity', 'weeklyTrend', 'realtimeProgress', 'monthlyTracker', 'goalProgress'],
  defaultHidden: DEFAULT_HIDDEN,
  defaultGrid: DAY_GRID,
  previousPreset: {
    order: ['cellChart', 'productionMix', 'hourly', 'shiftChart', 'generalLotProgress', 'weeklyTrend', 'productivity', 'realtimeProgress', 'monthlyTracker', 'goalProgress'],
    normalWidth: 4, defaultHeight: 8, defaultHalfPanels: PRIMARY_PANELS, defaultHidden: DEFAULT_HIDDEN,
    defaultGrid: { cellChart: { x: 0, y: 0, w: 4, h: 8 }, productionMix: { x: 0, y: 8, w: 4, h: 8 },
      hourly: { x: 4, y: 0, w: 4, h: 16 }, generalLotProgress: { x: 8, y: 0, w: 4, h: 8 }, shiftChart: { x: 8, y: 8, w: 4, h: 8 } },
  },
};

export default function Dashboard({ kioskModeOverride = false }) {
  const { user } = useAuth();
  const actorRef = useRef(user); actorRef.current = user;
  const getActor = useCallback(() => actorRef.current, []);
  const { sectors = [], isLoading, error, refetch, accessEnforced, isAdmin: serverAdmin } = useSectors();
  const [searchParams, setSearchParams] = useSearchParams();
  const workspace = useSectorWorkspace();
  const selectedSector = workspace?.context?.id || searchParams.get('sector');
  const isAdmin = serverAdmin === true && user?.active !== false;
  const scope = useMemo(() => resolveDashboardSectorScope({ sectors, selectedId: selectedSector, isAdmin, enforced: accessEnforced }), [sectors, selectedSector, isAdmin, accessEnforced]);
  const selectSector = (id) => workspace ? workspace.changeSector(id) : setSearchParams((previous) => { const next = new URLSearchParams(previous); next.set('sector', id); return next; }, { replace: true });
  if (isLoading) return <div className="p-8" role="status">Verificando acesso aos setores…</div>;
  if (error) return <div className="space-y-3 p-8" role="alert"><p>Não foi possível confirmar seu acesso aos setores.</p><Button variant="outline" onClick={() => refetch()}>Tentar novamente</Button></div>;
  if (!user || !scope.allowed) return <div className="space-y-2 p-8" role="status"><h1 className="text-xl font-semibold">Nenhum setor autorizado</h1><p className="text-muted-foreground">Solicite ao administrador a autorização para visualizar os indicadores do seu setor.</p></div>;
  return <DashboardContent key={user.id} kioskModeOverride={kioskModeOverride} scope={scope} onSectorChange={selectSector} isAdmin={!workspace && isAdmin} sectorInHeader={Boolean(workspace)} userId={user.id} actorKey={dashboardActorKey(user)} getActor={getActor} canReadLots={canShowOperationalLotProgress(user)} />;
}

function DashboardContent({ kioskModeOverride, scope, onSectorChange, isAdmin, sectorInHeader = false, userId, actorKey, getActor, canReadLots }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [theme, setTheme] = useTheme();
  const [originParams] = useSearchParams();
  const [origin, setOrigin] = useState(() => normalizeProductionOrigin(originParams.get('origin')));
  const needsExternal = includesExternalProduction(origin);

  const [filters, setFilters] = useState(() => {
    const date = productionDay.format(new Date());
    return {
      date, month: date.slice(0, 7), from: date, to: date,
      year: ANNUAL_FILTER_DISABLED,
      shift: 'all',
      // ?cell= vem da Central do Turno; uma célula fora do setor volta a "todas".
      cell: String(originParams.get('cell') || '').trim() || 'all',
    };
  });
  const selectedPeriod = useMemo(() => resolveDashboardPeriod(filters), [filters]);
  const annualMode = selectedPeriod.mode === 'year';
  const dayMode = selectedPeriod.mode === 'day';
  const period = useMemo(() => selectedPeriod.valid ? { from: selectedPeriod.from, to: selectedPeriod.to }
    : { from: filters.date, to: filters.date }, [selectedPeriod, filters.date]);
  const periodOptions = useMemo(() => ({ cellNames: scope.cellNames, ...(dayMode || annualMode ? {} : { period: selectedPeriod }) }), [scope.cellNames, dayMode, annualMode, selectedPeriod]);
  const { order, hidden, sizes, grid, configuration, configure, reorder, toggleHidden, toggleSize, commitGrid, resetSize, ready: layoutReady, saving: layoutSaving,
    locked: layoutLocked, standard: layoutStandard, modified: layoutModified, setLocked: setLayoutLocked, saveStandard: saveLayoutStandard, restoreStandard: restoreLayoutStandard } = useDashboardLayout(PANEL_IDS, LAYOUT_OPTIONS);
  // Only the monthly panel needs the whole month of CSV completions; the card
  // sparklines read the six previous days and appear much sooner.
  const monthlyHistory = !hidden.includes('monthlyTracker');
  const externalRanges = useMemo(() => dashboardExternalCompletionRanges(selectedPeriod,
    getDashboardPeriodRange(filters.date, filters.year, selectedPeriod.valid ? selectedPeriod : undefined), { monthly: monthlyHistory }), [selectedPeriod, filters.date, filters.year, monthlyHistory]);

  const requestFingerprint = JSON.stringify([actorKey, scope.id, scope.cellNames, filters.date, filters.year, selectedPeriod.mode, selectedPeriod.from, selectedPeriod.to]);
  const queryIdentity = JSON.stringify([actorKey, scope.id, scope.cellNames]);
  const { run: scheduled, guard: captureRefreshGuard } = useDashboardQuerySchedule({
    fingerprint: requestFingerprint, actorKey, getActor, sectorId: scope.id,
    targets: {
      years: queryIdentity, lots: queryIdentity,
      external: JSON.stringify([queryIdentity, externalRanges.active]),
      history: JSON.stringify([queryIdentity, externalRanges.history]),
    },
  });
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const { data: all = [], isFetching: productionLoading, isFetched: productionFetched, isError: productionError, dataUpdatedAt, refetch: refetchProduction } = useQuery({
    queryKey: ['production', 'dashboard', userId, scope.id, scope.cellNames, filters.date, filters.year, selectedPeriod.mode, selectedPeriod.from, selectedPeriod.to],
    queryFn: ({ signal }) => scheduled('production', signal, assertScope => fetchDashboardProductionEntries(filters.date, filters.year, { ...periodOptions, signal, assertScope })),
    enabled: selectedPeriod.valid,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 10_000,
    refetchOnMount: true,
    // Realtime invalida mudanças; o watchdog compartilhado cobre eventos perdidos.
    refetchInterval: false,
    meta: { recoveryStaleTimeMs: annualMode ? 15 * 60_000 : 60_000 },
  });

  const { data: goalData, isFetching: goalsLoading, isError: goalsError,
    isFetched: goalsFetched, dataUpdatedAt: goalsUpdatedAt, refetch: refetchGoals } = useQuery({
    queryKey: ['dailyGoals', 'dashboard', userId, scope.id, scope.cellNames, filters.date, filters.year, selectedPeriod.mode, selectedPeriod.from, selectedPeriod.to],
    queryFn: ({ signal }) => scheduled('goals', signal, assertScope => fetchDashboardGoalContext(filters.date, filters.year, { ...periodOptions, signal, assertScope })),
    enabled: selectedPeriod.valid,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 30_000,
    refetchOnMount: true,
    refetchInterval: false,
    meta: { revisionTracked:true,recoveryStaleTimeMs: 5 * 60_000 },
  });
  const machineGoals = useMemo(() => goalData?.machineGoals || [], [goalData]);
  const calendar = goalData?.calendar || [];
  const mainFetched = productionFetched && goalsFetched;

  const { data: externalMetrics, isFetching: externalFetching, isFetched: externalFetched, error: externalError,
    dataUpdatedAt: externalUpdatedAt, refetch: refetchExternal } = useQuery({
    queryKey: [DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT, 'selected-period', userId, scope.id, scope.cellNames, externalRanges.active],
    queryFn: ({ signal }) => fetchDashboardExternalCompletionMetrics(filters.date, filters.year, { ...periodOptions, dateRange: externalRanges.active, signal,
      partitioned: true, runPartition: read => scheduled('external', signal, read) }),
    enabled: selectedPeriod.valid && mainFetched && needsExternal,
    ...dashboardExternalCompletionRefreshOptions({ annualMode }),
  });
  const { data: externalHistory, isError: historyError, dataUpdatedAt: historyUpdatedAt, refetch: refetchHistory } = useQuery({
    queryKey: [DASHBOARD_EXTERNAL_COMPLETION_QUERY_ROOT, 'history', userId, scope.id, scope.cellNames, externalRanges.history],
    queryFn: ({ signal }) => fetchDashboardExternalCompletionMetrics(filters.date, filters.year, { ...periodOptions, dateRange: externalRanges.history, signal,
      partitioned: true, runPartition: read => scheduled('history', signal, read) }),
    enabled: selectedPeriod.valid && mainFetched && needsExternal && Boolean(externalRanges.history) && externalUpdatedAt > 0,
    ...dashboardExternalCompletionRefreshOptions({ historical: true }),
  });
  const externalLoading = needsExternal && externalFetching;
  const physicalEntries = useMemo(() => filterProductionOrigin(all.filter((entry) => !isAuditedCompletionEntry(entry)), origin), [all, origin]);
  const volumeEntries = useMemo(() => [...physicalEntries, ...(needsExternal ? externalMetrics?.entries || [] : [])], [physicalEntries, externalMetrics, needsExternal]);
  const historyVolumeEntries = useMemo(() => [...volumeEntries, ...(needsExternal && externalRanges.history ? externalHistory?.entries || [] : [])], [volumeEntries, externalRanges.history, externalHistory, needsExternal]);

  const { data: qualityRecords = [], isError: qualityError, dataUpdatedAt: qualityUpdatedAt, refetch: refetchQuality } = useQuery({
    queryKey: ['dashboard-quality', userId, scope.id, scope.cellNames, filters.date, filters.year, selectedPeriod.mode, selectedPeriod.from, selectedPeriod.to],
    queryFn: ({ signal }) => scheduled('quality', signal, assertScope => fetchDashboardQualityContext(filters.date, filters.year, { ...periodOptions, signal, assertScope })),
    enabled: selectedPeriod.valid && mainFetched && (!needsExternal || externalFetched),
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 30_000,
    refetchInterval: false,
    meta: { recoveryStaleTimeMs: annualMode ? 15 * 60_000 : 60_000 },
  });
  const qualityStatus = qualityError ? 'error' : qualityUpdatedAt ? 'ready' : 'loading';
  const physicalAnalysisStatus = productionError || goalsError ? 'error'
    : !dataUpdatedAt || !goalsUpdatedAt ? 'loading' : 'ready';
  const analysisStatus = needsExternal ? externalError ? 'error' : !externalUpdatedAt ? 'loading' : physicalAnalysisStatus : physicalAnalysisStatus;
  const historyStatus = !needsExternal || !externalRanges.history ? analysisStatus : historyError ? 'error' : !historyUpdatedAt ? 'loading' : analysisStatus;

  const { data: yearBounds } = useQuery({
    queryKey: ['dashboard-production-year-bounds', userId, scope.id, scope.cellNames],
    queryFn: ({ signal }) => scheduled('years', signal, assertScope => fetchDashboardYearBounds({ cellNames: scope.cellNames, signal, assertScope })),
    enabled: selectedPeriod.valid && mainFetched && (!needsExternal || externalFetched),
    staleTime: 5 * 60 * 1000,
    meta: { recoveryStaleTimeMs: 30 * 60_000 },
  });

  const manualRequest = useRef(null);
  const lotScope = `${userId}:${scope.id}`;
  const refreshIndicators = async () => {
    if (manualRequest.current === requestFingerprint) return;
    const assertCurrent = captureRefreshGuard();
    manualRequest.current = requestFingerprint;
    setManualRefreshing(true);
    try {
      assertCurrent();
      const steps = [refetchProduction, refetchGoals, ...(needsExternal ? [refetchExternal] : [])];
      if (canReadLots && origin === 'all') {
        steps.push(options => queryClient.invalidateQueries({ queryKey: ['pcp-batches', 'dashboard', 'current', lotScope] }, options));
      }
      await refreshDashboardSources([...steps, ...(needsExternal && externalRanges.history ? [refetchHistory] : []), refetchQuality], assertCurrent);
    } catch (error) {
      if (!isCancelledError(error)) console.warn('Falha ao atualizar o painel:', error);
    } finally {
      try { assertCurrent(); manualRequest.current = null; setManualRefreshing(false); } catch { /* A new actor or target owns the next button. */ }
    }
  };
  useEffect(() => { manualRequest.current = null; setManualRefreshing(false); }, [requestFingerprint]);
  const lotQuerySchedule = useMemo(() => ({ enabled: selectedPeriod.valid && mainFetched && (!needsExternal || externalFetched), run: scheduled }), [selectedPeriod.valid, mainFetched, externalFetched, needsExternal, scheduled]);

  const availableYears = useMemo(
    () => buildDashboardYearOptions(yearBounds?.oldestDate, yearBounds?.newestDate),
    [yearBounds],
  );

  const { activeCells: authorizedCells } = useCells();
  // Dashboard authorization comes from the server's sector grants. Operational
  // station assignments (useCells) must not narrow explicitly authorized sectors.
  const activeCells = useMemo(() => scope.cellNames === undefined ? authorizedCells : (scope.cells || []).map((cell) => ({ ...cell, name: cell.name.trim().replace(/\s+/g, ' ') })), [authorizedCells, scope.cellNames, scope.cells]);
  const validCellNames = useMemo(() => activeCells.map(c => c.name.trim()), [activeCells]);
  // Meta da célula: própria ou soma das máquinas que produziram no turno (cells.goal_mode).
  const goals = useMemo(() => withMachineGoalFallback(goalData?.goals || [], machineGoals, goalData?.range, { cells: authorizedCells, entries: physicalEntries }), [goalData, machineGoals, authorizedCells, physicalEntries]);

  const cells = useMemo(() => validCellNames, [validCellNames]);


  const { kiosk: contextKiosk, toggleKiosk } = useKiosk();
  const kiosk = kioskModeOverride || contextKiosk;
  const [tvPage, setTvPage] = useState(0);
  const [tvCycling, setTvCycling] = useState(true);
  const [tvLayout, setTvLayout] = useState('standard');
  const [fullscreen, setFullscreen] = useState(isFullscreenActive);
  useEffect(() => {
    const update = () => setFullscreen(isFullscreenActive());
    document.addEventListener('fullscreenchange', update);
    document.addEventListener('webkitfullscreenchange', update);
    return () => { document.removeEventListener('fullscreenchange', update); document.removeEventListener('webkitfullscreenchange', update); };
  }, []);
  const toggleFullscreen = async () => {
    try { if (isFullscreenActive()) await exitFullscreen(); else await enterFullscreen(); }
    catch (error) { console.warn('Não foi possível alterar a tela cheia:', error); }
  };
  useEffect(() => {
    let previousDay = productionDay.format(new Date());
    const timer = setInterval(() => {
      const today = productionDay.format(new Date());
      if (previousDay === today) return;
      const yesterday = previousDay;
      previousDay = today;
      setFilters(previous => {
        if (!kiosk && (previous.date !== yesterday || (previous.periodMode || 'day') !== 'day')) return previous;
        return { ...previous, date: today, month: today.slice(0, 7) };
      });
    }, 60_000);
    return () => clearInterval(timer);
  }, [kiosk]);

  const handleOpenKiosk = () => {
    // A tela cheia é pedida no próprio clique, mas a TV abre mesmo se o
    // navegador negar ou nunca responder ao pedido.
    if (isFullscreenSupported()) {
      Promise.resolve().then(enterFullscreen).catch((error) => console.warn('Fullscreen bloqueado ou falhou:', error));
    }
    navigate(`/quiosque?sector=${encodeURIComponent(scope.id)}`);
  };

  const handleExitKiosk = async () => {
    try {
      if (isFullscreenActive()) {
        await exitFullscreen();
      }
    } catch (error) {
      console.warn('Erro ao sair de tela cheia:', error);
    }
    if (kioskModeOverride) {
      navigate(`/?sector=${encodeURIComponent(scope.id)}`);
    } else {
      toggleKiosk();
    }
  };

  const [kioskCell, setKioskCell] = useState('all');
  const [rotating, setRotating] = useState(false);

  // Garante uma célula válida selecionada ao entrar no quiosque
  // Inicia com 'all' para mostrar dados consolidados de todas as células
  useEffect(() => {
    if (kiosk && kioskCell !== 'all' && !cells.includes(kioskCell)) setKioskCell('all');
    if (!kiosk) { setKioskCell('all'); setRotating(false); }
  }, [kiosk, kioskCell, cells]);


  const requestedCell = kiosk ? kioskCell : filters.cell;
  const activeCell = requestedCell === 'all' || cells.includes(requestedCell) ? requestedCell : 'all';
  useEffect(() => {
    if (filters.cell !== 'all' && !cells.includes(filters.cell)) setFilters((previous) => ({ ...previous, cell: 'all' }));
  }, [cells, filters.cell]);
  const scopedQualityRecords = useMemo(() => activeCell === 'all' ? qualityRecords : qualityRecords.filter((record) => String(record.cell_name || '').trim() === activeCell.trim()), [qualityRecords, activeCell]);

  const [selectedUnit, setSelectedUnit] = useState('');
  const setKioskFilterCell = useCallback((cell) => { setKioskCell(cell); setSelectedUnit(''); }, []);
  const scopeFilters = useMemo(() => ({ ...filters, cell: activeCell, origin }), [filters, activeCell, origin]);
  const machineAnalysis = useMemo(() => buildMachineGoalAnalysis(physicalEntries, machineGoals, {
    period, calendar, cells: authorizedCells, filters: scopeFilters,
  }), [physicalEntries, machineGoals, period, calendar, authorizedCells, scopeFilters]);
  const allUnitAnalysis = useMemo(() => buildDashboardGoalAnalysis(volumeEntries, goals, {
    period, filters: scopeFilters, validCells: validCellNames, calendar, status: analysisStatus, includeInsights: false,
  }), [volumeEntries, goals, calendar, period, scopeFilters, validCellNames, analysisStatus]);
  const chartUnits = useMemo(() => {
    // Prioridade pela unidade medida em qualquer etapa; o total de peças em si conta só a última.
    const recorded = (unit, field) => allUnitAnalysis.cells.some((cell) => cell.metric_unit === unit.key && cell[field] > 0);
    const priority = (unit) => (unit.key === 'pieces' && recorded(unit, 'externalCount') ? 2 : 0) + Number(recorded(unit, 'count'));
    const result = [...allUnitAnalysis.units].sort((a, b) => priority(b) - priority(a)).map((u) => ({ key: u.key, unitLabel: u.unitLabel }));
    return result;
  }, [allUnitAnalysis, selectedUnit]);
  useEffect(() => setSelectedUnit(''), [scope.id]);
  const shownUnits = kiosk ? chartUnits : [...new Set([...STANDARD_UNITS, ...chartUnits.map(unit => unit.key)])]
    .map(key => ({ key, unitLabel: getUnitLabel(key) }));
  const chartUnit = selectedUnit ? { key: selectedUnit, unitLabel: getUnitLabel(selectedUnit) }
    : chartUnits[0] || { key: 'pieces', unitLabel: getUnitLabel('pieces') };
  const goalContext = useMemo(() => ({ goals, calendar, validCells: validCellNames, status: analysisStatus, includeInsights: false }), [goals, calendar, validCellNames, analysisStatus]);
  const analysis = useMemo(() => buildDashboardGoalAnalysis(volumeEntries, goals, {
    ...goalContext, period, filters: { ...scopeFilters, metric_unit: chartUnit?.key },
  }), [volumeEntries, goals, goalContext, period, scopeFilters, chartUnit?.key]);
  const physicalAnalysis = useMemo(() => buildDashboardGoalAnalysis(physicalEntries, goals, {
    ...goalContext, status: physicalAnalysisStatus, period, filters: { ...scopeFilters, metric_unit: chartUnit?.key },
  }), [physicalEntries, goals, goalContext, physicalAnalysisStatus, period, scopeFilters, chartUnit?.key]);
  // OEE igual ao da página OEE: todas as unidades e os registros de paradas, reprovas e máquinas. Em períodos
  // longos vale a leitura antiga, para não carregar um ano de registros no Painel.
  const oeeReady = selectedPeriod.valid && mainFetched && (new Date(period.to) - new Date(period.from)) / 86400000 <= 31;
  const { data: oeeFacts } = useQuery({
    queryKey: ['report', 'oee-facts', userId, scope.id, period.from, period.to],
    queryFn: ({ signal }) => fetchOeeFacts({ from: period.from, to: period.to, signal }),
    enabled: oeeReady, staleTime: 60_000, retry: false,
  });
  const oee = useMemo(() => {
    if (!oeeReady || !oeeFacts || physicalAnalysisStatus !== 'ready' || oeeFacts.unavailable.length) return null;
    const only = scopeFilters?.cell && scopeFilters.cell !== 'all' ? [scopeFilters.cell] : validCellNames;
    return oeeModel(physicalEntries, authorizedCells, { goals: goalData?.goals || [], calendar, facts: oeeFacts, period, cellNames: only,
      shifts: scopeFilters?.shift && scopeFilters.shift !== 'all' ? [scopeFilters.shift] : undefined });
  }, [oeeReady, oeeFacts, physicalAnalysisStatus, physicalEntries, authorizedCells, goalData, calendar, period, scopeFilters, validCellNames]);
  const chartEntries = analysis.entries;
  // No fabricated hourly target: the registry defines whole-shift goals.
  const byHour = useMemo(() => aggregateAnalysis(chartEntries, (e) => e.source === 'manual_daily_report' ? 'Sem hora no relatório' : e.hour)
    .map((r) => ({ ...r, target: null, efficiency: null })), [chartEntries]);
  const byShift = useMemo(() => aggregateFlowTotals(analysis.goalBuckets, (e) => e.shift)
    .map((r) => ({ ...r, efficiency: r.attainment })), [analysis]);
  const byCell = useMemo(() => analysis.cells.map((r) => ({ ...r, key: r.cell, efficiency: r.attainment })), [analysis]);
  const performers = useMemo(() => physicalAnalysisStatus !== 'ready' ? [] : physicalAnalysis.cells
    .filter((c) => c.attainment != null && c.attainment >= 100)
    .map((c) => ({ ...c, key: `${c.cell} · ${c.unitLabel}`, efficiency: Math.round(c.attainment) })), [physicalAnalysis, physicalAnalysisStatus]);
  const explicitHourlyEntries = useMemo(() => physicalAnalysis.entries.filter((e) => e.source !== 'manual_daily_report' && !e.client_event_id && !e._reportedUnit && e.target > 0), [physicalAnalysis]);
  const effDrop = useMemo(() => detectEfficiencyDrop(!dayMode || physicalAnalysisStatus !== 'ready' ? [] : explicitHourlyEntries, 3, 10), [dayMode, physicalAnalysisStatus, explicitHourlyEntries]);
  const historyAnalysis = useMemo(() => buildDashboardGoalAnalysis(historyVolumeEntries, goals, {
    ...goalContext, status: historyStatus, period: selectedPeriod.valid
      ? { from: getDashboardPeriodRange(filters.date, filters.year, selectedPeriod).startDate, to: period.to }
      : period,
    filters: { ...scopeFilters, metric_unit: chartUnit?.key },
  }), [historyVolumeEntries, goals, goalContext, historyStatus, filters.date, filters.year, selectedPeriod, period.to, scopeFilters, chartUnit?.key]);
  const monthAnalysis = useMemo(() => buildDashboardGoalAnalysis(historyVolumeEntries, goals, {
    ...goalContext, status: historyStatus, period: { from: dayMode ? period.from.slice(0, 7) + '-01' : period.from, to: period.to },
    filters: { ...scopeFilters, metric_unit: chartUnit?.key },
  }), [historyVolumeEntries, goals, goalContext, historyStatus, period, dayMode, scopeFilters, chartUnit?.key]);
  const weeklyTrend = useMemo(() => {
    const groups = aggregateFlowTotals(historyAnalysis.goalBuckets, (b) => b.date);
    const week = getDashboardWeekPeriod(filters.date) || getDashboardWeekPeriod(period.to);
    return Array.from({ length: 7 }, (_, i) => {
      const date = format(subDays(new Date(`${week.to}T12:00:00`), 6 - i), 'uuuu-MM-dd');
      const group = groups.find((g) => g.key === date);
      return { date, label: date.slice(8) + '/' + date.slice(5, 7), produced: group?.produced ?? null,
        target: group?.target ?? null, efficiency: group?.attainment ?? null, downtime: group?.downtime ?? null };
    }).filter((entry) => entry.date >= week.from);
  }, [historyAnalysis, filters.date, period.to]);
  const executiveTrend = dayMode && historyStatus === 'ready' ? {
    produced: weeklyTrend.map(day => day.produced),
    target: weeklyTrend.map(day => day.target),
    attainment: weeklyTrend.map(day => day.efficiency),
    downtime: weeklyTrend.map(day => day.downtime),
  } : null;
  // ---------- Fluxo dos lotes e produção por etapa (modo dia) ----------
  // Mesmas leituras e chaves da Central do Turno (cache e tempo real compartilhados).
  const today = productionDay.format(new Date());
  const isToday = dayMode && filters.date === today;
  // Dia anterior a hoje: cada etapa fecha como meta atingida ou não alcançada, sem projeção.
  const closedDay = dayMode && filters.date < today;
  const lotsVisible = canReadLots && origin === 'all';
  const linkedLot = String(originParams.get('lote') || '');
  const [selectedLot, setSelectedLot] = useState(linkedLot);
  useEffect(() => { if (linkedLot) setSelectedLot(linkedLot); }, [linkedLot]);
  const [selectedStage, setSelectedStage] = useState('');
  const [unitMode, setUnitMode] = useState('native');
  const [clockNow, setClockNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setClockNow(new Date()), 60_000); return () => clearInterval(timer); }, []);
  // Entra na mesma vez da antiga tabela de lotes (depois de produção, metas e baixas), sem disputar as fontes lentas do Painel.
  const flow = useShiftLotFlow({ userId, scope, today, enabled: dayMode && lotQuerySchedule.enabled, lots: lotsVisible && isToday, withMachines: kiosk, selectedLot });
  const shiftNames = useMemo(() => [...new Set([...(goalData?.goals || []), ...machineGoals].map(goal => String(goal.shift || '').trim()).filter(Boolean))].sort(), [goalData, machineGoals]);
  const shiftWindows = useShiftWindows();
  const clock = useMemo(() => (isToday ? shiftClock(filters.shift === 'all' ? 'all' : filters.shift, { now: clockNow, availableShifts: shiftNames }) : null),
    [isToday, filters.shift, clockNow, shiftNames, shiftWindows]);
  const lotCodes = useMemo(() => new Map((flow.summary.data?.lots || []).map(lot => [lot.batch_id, lot.code])), [flow.summary.data]);
  // Com "Todos os turnos", cada célula projeta sobre os turnos em que ela tem meta.
  const shiftsByCell = useMemo(() => {
    const map = new Map();
    for (const bucket of allUnitAnalysis.goalBuckets || []) {
      if (!(bucket.target > 0) || !bucket.shift) continue;
      const key = `${String(bucket.cell).trim().toLowerCase()}|${bucket.metric_unit}`;
      if (!map.has(key)) map.set(key, new Set());
      map.get(key).add(String(bucket.shift).trim());
    }
    return map;
  }, [allUnitAnalysis]);
  const clockFor = useCallback((cell) => {
    if (!isToday || filters.shift !== 'all') return null;
    const shifts = shiftsByCell.get(`${String(cell.cell).trim().toLowerCase()}|${cell.metric_unit}`);
    return shifts?.size ? shiftClock('all', { now: clockNow, availableShifts: [...shifts] }) : null;
  }, [isToday, filters.shift, shiftsByCell, clockNow, shiftWindows]);
  // Como os cards antigos: com dados lidos, os valores continuam na tela mesmo se uma fonte falhar
  // (a análise suspende só os percentuais e o aviso de nova tentativa aparece acima).
  const stageCards = useMemo(() => (dayMode && dataUpdatedAt > 0 && analysisStatus !== 'loading'
    ? buildStageCards({ cells: allUnitAnalysis.cells, entries: allUnitAnalysis.entries, clock: clock || (closedDay ? CLOSED_DAY_CLOCK : null), clockFor, lotCodes,
      now: clockNow.getTime(), available: analysisStatus === 'ready' }) : []),
  [dayMode, dataUpdatedAt, analysisStatus, allUnitAnalysis, clock, closedDay, clockFor, lotCodes, clockNow]);
  const todayEntries = useMemo(() => (isToday ? all.filter(entry => entry.date === today) : []), [isToday, all, today]);
  const flows = useMemo(() => (lotsVisible && isToday ? buildLotFlows({ lots: flow.summary.data?.lots, routes: flow.routes, orders: flow.orders.data,
    entries: todayEntries, stalled: flow.stalled, now: clockNow.getTime() }) : []), [lotsVisible, isToday, flow.summary.data, flow.routes, flow.orders.data, todayEntries, flow.stalled, clockNow]);
  const selectedFlow = flows.find(lot => lot.id === selectedLot) || flows.find(lot => lot.started) || flows[0] || null;
  const dayDowntime = useMemo(() => {
    if (isToday && flow.summary.data?.downtime) return flow.summary.data.downtime;
    const rows = physicalEntries.filter(entry => entry.date === filters.date && Number(entry.downtime) > 0);
    // Dia encerrado: as paradas da Coleta e de Ocorrências, as mesmas que entram no OEE.
    const stops = (oeeFacts?.stops || []).filter(stop => stop.date === filters.date && stopMinutes(stop) > 0
      && (filters.shift === 'all' || stop.shift === filters.shift) && (filters.cell === 'all' || String(stop.cell || '').trim() === filters.cell.trim()));
    return { occurrences: stops.length, occurrence_minutes: Math.round(stops.reduce((sum, stop) => sum + stopMinutes(stop), 0)), entries_with_downtime: rows.length, entry_minutes: rows.reduce((sum, entry) => sum + Number(entry.downtime), 0) };
  }, [isToday, flow.summary.data, physicalEntries, oeeFacts, filters.date, filters.shift, filters.cell]);
  const shiftSummary = useMemo(() => buildShiftSummary({ cards: stageCards, flows, stalled: lotsVisible && isToday ? flow.stalled : null, downtime: dayDowntime }),
    [stageCards, flows, lotsVisible, isToday, flow.stalled, dayDowntime]);
  const severityOf = card => ({ off_track: 0, missed: 0, at_risk: 1 }[card.status] ?? 2);
  // Sem etapa escolhida, o gráfico por hora abre a etapa mais crítica.
  const stageCard = stageCards.find(card => card.key === selectedStage) || [...stageCards].sort((a, b) => severityOf(a) - severityOf(b))[0] || null;
  // No dia, a etapa escolhida também define a unidade da exportação e do acumulado do mês (antes, as abas peças/metros/chapas).
  const selectStage = useCallback((key) => {
    setSelectedStage(key);
    const card = stageCards.find(item => item.key === key);
    if (card) setSelectedUnit(card.unit);
  }, [stageCards]);
  const stageHourly = useMemo(() => (!stageCard ? [] : aggregateAnalysis(allUnitAnalysis.entries.filter(entry => sameName(entry.cell, stageCard.cell) && entry.metric_unit === stageCard.unit),
    (entry) => entry.source === 'manual_daily_report' ? 'Sem hora no relatório' : entry.hour).map((row) => ({ ...row, target: null, efficiency: null }))), [stageCard, allUnitAnalysis]);
  const historyDates = useMemo(() => (dayMode ? Array.from({ length: 7 }, (_, index) => format(subDays(new Date(`${filters.date}T12:00:00`), 6 - index), 'uuuu-MM-dd')) : []), [dayMode, filters.date]);
  const stageHistory = useMemo(() => {
    if (!dayMode || historyStatus !== 'ready' || !historyDates.length) return { rows: [], dates: [] };
    const history = buildDashboardGoalAnalysis(historyVolumeEntries, goals, { ...goalContext, status: historyStatus,
      period: { from: historyDates[0], to: filters.date }, filters: scopeFilters });
    const rows = buildStageHistory(history.goalBuckets, { dates: historyDates });
    const dates = historyDates.filter(date => date === filters.date || rows.some(row => row.days.find(day => day.date === date)?.attainment != null));
    return { dates, rows: rows.map(row => ({ ...row, days: row.days.filter(day => dates.includes(day.date)) })) };
  }, [dayMode, historyStatus, historyDates, historyVolumeEntries, goals, goalContext, filters.date, scopeFilters]);
  const todayProjection = useMemo(() => new Map(isToday && clock?.projectable ? stageCards.filter(card => card.pace.projectedAttainment != null)
    .map(card => [card.key, Math.round(card.pace.projectedAttainment)]) : []), [isToday, clock, stageCards]);
  const openLot = useCallback((id) => {
    setSelectedLot(id);
    requestAnimationFrame(() => document.getElementById('roteiro-lote')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, []);
  useEffect(() => {
    if (!linkedLot || !selectedFlow?.loaded || window.location.hash !== '#roteiro-lote') return;
    document.getElementById('roteiro-lote')?.scrollIntoView({ block: 'start' });
  }, [linkedLot, selectedFlow?.loaded]);
  const machineRows = useMemo(() => (kiosk && flow.machineSources.data ? buildMachineStatus({ ...flow.machineSources.data, now: clockNow.getTime(),
    cellNames: activeCell === 'all' ? cells : [activeCell] }).rows : null), [kiosk, flow.machineSources.data, clockNow, activeCell, cells]);
  const tvAttention = useMemo(() => {
    if (!kiosk || !dayMode) return [];
    const rank = { critical: 0, high: 1, medium: 2, low: 3 };
    return [...buildAttentionItems({ pace: stageCards.map(card => ({ key: card.key, cell: card.cell, unitLabel: card.unitLabel, ...card.pace })), clock,
      stalled: lotsVisible ? flow.stalled : null, machines: machineRows }),
    ...lotAttentionItems(flows, { now: clockNow.getTime(), replacementAgeByLot: flow.replacementAgeByLot })].sort((a, b) => rank[a.severity] - rank[b.severity]);
  }, [kiosk, dayMode, stageCards, clock, lotsVisible, flow.stalled, machineRows, flows, clockNow, flow.replacementAgeByLot]);
  const flowTvPages = useMemo(() => {
    if (!kiosk || !dayMode || !selectedPeriod.valid) return null;
    const pages = [];
    const shown = flows.filter(lot => lot.started || !lot.loaded);
    for (let index = 0; index < shown.length; index += 4) {
      pages.push({ id: `tv-lots-${index}`, title: 'Lotes em produção', node: <div className="lf-flow-tv-lots">{shown.slice(index, index + 4).map(lot => <LotFlowCard key={lot.id} lot={lot} tv />)}</div> });
    }
    for (const lot of flows.filter(item => item.started && item.loaded)) pages.push({ id: `tv-lot-${lot.id}`, title: `Lote ${lot.code} · roteiro e pedidos`, node: <TvLotPage lot={lot} /> });
    pages.push({ id: 'tv-stages', title: 'Produção do dia por etapa', node: stageCards.length
      ? <div className="lf-flow-tv-stages">{stageCards.map(card => <StageCard key={card.key} card={card} tv />)}</div>
      : <p className="lf-flow-empty">{analysisStatus === 'ready' ? 'Nenhuma meta ou produção registrada hoje.' : 'Carregando produção e metas…'}</p> });
    if (flows.length) pages.push({ id: 'tv-matrix', title: 'Lotes × etapas', node: <section className="lf-flow-card lf-flow-panel"><LotStageMatrix flows={flows} /></section> });
    pages.push({ id: 'tv-attention', title: 'Atenção agora', node: <TvAttentionList items={tvAttention} loading={analysisStatus === 'loading'} /> });
    return pages;
  }, [kiosk, dayMode, selectedPeriod.valid, flows, stageCards, analysisStatus, tvAttention]);

  const alertPerformers = useMemo(() => !dayMode ? [] : performers, [dayMode, performers]);
  usePerformanceAlert(alertPerformers);
  useEfficiencyDropAlert(effDrop);

  // Monitora células com eficiência < 70% por 3h+ seguidas (sobre os dados do dia selecionado)
  const dayEntries = useMemo(
    () => !dayMode || physicalAnalysisStatus !== 'ready' ? [] : explicitHourlyEntries,
    [dayMode, physicalAnalysisStatus, explicitHourlyEntries]
  );
  const lowEffAlerts = useMemo(
    () => detectSustainedLowEfficiency(dayEntries, 70, 3),
    [dayEntries]
  );
  const lowEff = useLowEfficiencyAlert(lowEffAlerts);

  const chartsRef = useRef(null);

  const panels = useMemo(() => {
    const result = [
      { id: 'productivity', title: 'OEE produtivo e qualidade', node: <DashboardProductivityPanel oee={oee} analysis={physicalAnalysis} cells={activeCells} status={physicalAnalysisStatus} kiosk={kiosk} qualityRecords={scopedQualityRecords} qualityStatus={qualityStatus} /> },
    ];
    if (!dayMode) result.push({ id: 'productionMix', title: 'Distribuição por célula', node: <ProductionMixChart percentLegend grouped={byCell} unitLabel={chartUnit?.unitLabel} unitTotal={analysis.units[0]} /> });
    // No dia, a faixa de lotes e a matriz substituem a tabela de lotes; nos períodos ela continua.
    if (canReadLots && origin === 'all' && !dayMode) result.push({ id: 'generalLotProgress', title: 'Lotes PCP', node: <GeneralLotProgressPanel table operational scopeKey={lotScope} querySchedule={lotQuerySchedule} /> });

    if (dayMode) {
      // Painéis do dia: o que antes era volume por célula, turno e semana agora está nos cards por etapa.
      if (lotsVisible && isToday) result.push({ id: 'lotMatrix', title: 'Lotes × etapas', node: <section className="lf-flow-card lf-flow-panel lf-flow-grid-panel" aria-label="Lotes × etapas">
        <div className="lf-flow-panel-head"><h2>Lotes × etapas</h2></div><LotStageMatrix flows={flows} selectedId={selectedFlow?.id} onSelect={openLot} highlightStage={stageCard?.stageCode} /></section> });
      result.push(
        { id: 'hourly', title: 'Confirmações por hora', node: <HourlyChart variant="reference" compact title={`Confirmações por hora${stageCard ? ` · ${stageCard.cell}` : ''}`} grouped={stageHourly}
          unitLabel={stageCard?.unitLabel} subtitle={stageCard ? `Volume confirmado · ${stageCard.unitLabel} · toque em outra etapa para trocar` : 'Sem produção no recorte'} /> },
        { id: 'stageHistory', title: 'Atingimento por etapa', node: <section className="lf-flow-card lf-flow-panel lf-flow-grid-panel" aria-label="Atingimento por etapa nos últimos dias">
          <div className="lf-flow-panel-head"><h2>Atingimento por etapa nos últimos dias</h2></div>
          {historyStatus === 'loading' ? <p className="lf-flow-empty" role="status">Carregando o histórico…</p> : historyStatus === 'error' ? <p className="lf-flow-empty" role="status">Falha na consulta do histórico. O Painel tenta de novo.</p>
            : <StageHistoryTable rows={stageHistory.rows} dates={stageHistory.dates} todayDate={isToday ? filters.date : null} todayProjection={todayProjection} />}</section> },
      );
    } else {
      result.push(
        { id: 'cellChart', title: 'Comparativo por célula', node: <ShiftCellPanel variant="reference" title="Volume registrado por célula" subtitle={`Apontamentos e baixas confirmadas · ${chartUnit?.unitLabel || ''}`} grouped={byCell} unitLabel={chartUnit?.unitLabel} /> },
        { id: 'shiftChart', title: 'Comparativo por turno', node: <ShiftCellPanel variant="reference" title="Comparativo por turno" subtitle={`Baixas sem turno permanecem identificadas · ${unitTotalLabel(byShift.find((row) => row.totalStage), chartUnit?.unitLabel) || chartUnit?.unitLabel || ''}`} grouped={byShift} unitLabel={chartUnit?.unitLabel} /> },
      );
    }


    result.push({
      id: 'monthlyTracker',
      title: annualMode ? `Resumo Anual ${filters.year}` : 'Acompanhamento Mensal',
      node: annualMode
        ? <AnnualProductionSummary unitLabel={chartUnit?.unitLabel} entries={chartEntries} analysis={analysis} year={filters.year} chartRef={chartsRef} loading={productionLoading || externalLoading} />
        : <GoalPeriodSummary analysis={monthAnalysis} title={dayMode ? "Acumulado do mês até a data selecionada" : selectedPeriod.label} />,
    });

    return result;
  }, [historyStatus, annualMode, dayMode, selectedPeriod.label, filters.date, filters.cell, filters.year, monthAnalysis, weeklyTrend, performers, byHour, byShift, byCell, kiosk, kioskCell, productionLoading, externalLoading, analysis, physicalAnalysis, physicalAnalysisStatus, oee, chartEntries, chartUnit, filters.shift, activeCells, analysisStatus, origin, canReadLots, lotScope, scopedQualityRecords, qualityStatus, lotQuerySchedule, lotsVisible, isToday, flows, selectedFlow?.id, openLot, stageCard, stageHourly, stageHistory, todayProjection]);

  const visiblePanels = useMemo(() => order.map((id) => panels.find((panel) => panel.id === id)).filter((panel) => panel && !hidden.includes(panel.id)), [panels, order, hidden]);
  const hasFlowTvPages = Boolean(flowTvPages);
  const tvPages = useMemo(() => {
    // Dia: páginas do fluxo (lotes, roteiro de cada lote, etapas, matriz e atenção), uma por vez.
    if (flowTvPages) return flowTvPages.map((page) => [page]);
    if (tvLayout === 'all') return visiblePanels.length ? [visiblePanels] : [];
    const pages = [];
    visiblePanels.forEach((panel) => {
      const previous = pages.at(-1);
      if (tvLayout === 'standard' && sizes[panel.id] === 'half' && previous && previous.length < 4 && sizes[previous[0].id] === 'half') previous.push(panel);
      else pages.push([panel]);
    });
    return pages;
  }, [visiblePanels, sizes, tvLayout, flowTvPages]);
  const currentTvPage = tvPages.length ? tvPage % tvPages.length : 0;
  useEffect(() => {
    if (!kiosk || !tvCycling || tvPages.length < 2) return undefined;
    const timer = setInterval(() => setTvPage((page) => (page + 1) % tvPages.length), (hasFlowTvPages ? TV_SECONDS : 20) * 1000);
    return () => clearInterval(timer);
  }, [kiosk, tvCycling, tvPages.length, hasFlowTvPages]);
  const displayedPanels = !selectedPeriod.valid ? [] : kiosk ? tvPages[currentTvPage] || [] : visiblePanels;

  const unitModeToggle = <div className="productivity-unit-tabs lf-flow-unit-toggle" role="group" aria-label="Unidade dos cards por etapa">
    <button type="button" aria-pressed={unitMode === 'native'} onClick={() => setUnitMode('native')}>Unidade da etapa</button>
    <button type="button" aria-pressed={unitMode === 'pieces'} onClick={() => setUnitMode('pieces')}>Tudo em peças</button>
  </div>;
  const unitTabs = shownUnits.length > 0 && <div className="productivity-unit-tabs" role="group" aria-label="Unidade dos indicadores">
    {shownUnits.map(unit => <button type="button" key={unit.key} aria-pressed={unit.key === chartUnit.key} onClick={() => setSelectedUnit(unit.key)}>{unit.unitLabel}</button>)}
  </div>;
  const indicatorSupport = (
    <div className="productivity-meta">
      <p className="text-xs text-muted-foreground" role="status">
        {goalsLoading ? 'Consultando metas…' : goalsUpdatedAt ? `Metas consultadas às ${productionTime.format(goalsUpdatedAt)}.` : 'Aguardando metas.'}
        {needsExternal && externalRanges.history && (historyError ? ` Falha na consulta do histórico ${monthlyHistory ? 'mensal' : 'dos últimos 7 dias'}.` : !historyUpdatedAt ? ` Carregando histórico ${monthlyHistory ? 'mensal' : 'dos últimos 7 dias'}…` : '')}
      </p>
      {!kiosk && <details className="productivity-help"><summary>Como organizar</summary><p>Arraste as bordas ou os cantos para redimensionar; use a alça superior para mover. Pelo teclado, use Tab e as setas. O layout é salvo no seu perfil. Use Travar para guardar o layout como padrão e evitar mudanças sem querer.</p></details>}
      <ExecutiveGoalCoverage analysis={selectedPeriod.valid ? analysis : null} />
    </div>
  );
  const productionStatus = <p className="productivity-data-status" aria-live="polite">
    <Info aria-hidden="true" />
    <span>
      {dataUpdatedAt ? `Apontamentos às ${productionTime.format(dataUpdatedAt)}` : 'Consultando apontamentos…'}
      {needsExternal && ` · ${externalUpdatedAt ? `Baixas às ${productionTime.format(externalUpdatedAt)}` : 'Baixas aguardando confirmação'}`}
      {(productionLoading || externalLoading) && dataUpdatedAt > 0 && ' · Atualizando…'}
      {analysisStatus === 'ready' && !chartEntries.length && ' · Sem produção registrada no recorte'}
      {!kiosk && executiveTrend && ' · Minigráficos dos últimos 7 dias'}
    </span>
  </p>;

  return (
    <div className={`lf-reference-page report-dashboard dashboard-modern productivity-dashboard productivity-workspace ${kiosk ? 'dashboard-tv productivity-tv' : ''}`}
      data-tv-layout={kiosk ? tvLayout : undefined}>
      {!selectedPeriod.valid && <p role="alert" className="rounded-xl border border-destructive/40 p-4 text-destructive">{selectedPeriod.error}</p>}
      <LowEfficiencyAlertModal open={lowEff.open} alerts={lowEff.alerts} onDismiss={lowEff.dismiss} />
      {!kiosk && (
        <>
          <header className="productivity-header">
            <div className="productivity-heading"><h1>Painéis de Produtividade</h1></div>
            <div className="productivity-header-filters">
              <DashboardFilters filters={filters} setFilters={(update) => { const next = typeof update === 'function' ? update(filters) : update; if (next.cell !== filters.cell) setSelectedUnit(''); setFilters(next); }} cells={cells} years={availableYears} allowPeriods />
              <Button variant="outline" className="productivity-refresh" aria-label="Atualizar produção e metas" disabled={!selectedPeriod.valid || manualRefreshing} onClick={refreshIndicators}><RefreshCw className={manualRefreshing ? 'animate-spin' : ''} />Atualizar</Button>
            </div>
          </header>
          <div className="report-dashboard-toolbar productivity-toolbar">
            {/* Com o seletor de setor no topo do sistema, o daqui seria repetido. */}
            {!scope.preparation && !sectorInHeader && <SectorSelector sectors={scope.available} value={scope.id} onChange={onSectorChange} isAdmin={isAdmin} />}
            <DismissibleDetails className="productivity-origin"><summary><Layers3 aria-hidden="true" />{productionOriginLabel(origin)}<ChevronDown aria-hidden="true" /></summary><div className="productivity-support-popover"><ProductionOriginFilter value={origin} onChange={value => { setOrigin(value); setSelectedUnit(''); }} includeExternal quickButton />{indicatorSupport}</div></DismissibleDetails>
            {dayMode ? unitModeToggle : unitTabs}
            <div className="productivity-toolbar-actions">
            <CellReportButton
              primary
              cells={cells}
              allEntries={volumeEntries}
              goalContext={{ ...goalContext, status: selectedPeriod.valid ? goalContext.status : 'unavailable', period, filters: { ...scopeFilters, metric_unit: chartUnit?.key } }}
              date={dayMode ? filters.date : null}
              periodLabel={dayMode ? '' : selectedPeriod.label}
            />
            <ExportMenu entries={chartEntries} allEntries={volumeEntries} goalContext={goalContext} filters={{ ...filters, cell: activeCell, origin, metric_unit: chartUnit?.key }} chartsRef={chartsRef} />
            <DashboardLayoutSettings normalColumns={4} disabled={!layoutReady} locked={layoutLocked} saving={layoutSaving} panels={panels} configuration={configuration} onApply={configure} />
            <LayoutLockControl locked={layoutLocked} standard={layoutStandard} modified={layoutModified} disabled={!layoutReady} saving={layoutSaving}
              onLockChange={setLayoutLocked} onSaveStandard={saveLayoutStandard} onRestoreStandard={restoreLayoutStandard} />
            <Button
              variant="outline"
              className="gap-2 bg-card border-border/80 text-foreground hover:bg-secondary/60 rounded-full shadow-sm"
              onClick={handleOpenKiosk}
            >
              <Monitor className="w-4 h-4" /> Modo TV
            </Button>
            </div>
          </div>
        </>
      )}

      {kiosk && <header className="productivity-tv-header">
        <div className="productivity-tv-brand">
          <TvBrandHeading sectorName={scope.name} cellName={activeCell} />
          <TvClock />
          <Button variant="outline" size="icon" className="productivity-theme" onClick={() => setTheme(t => t === 'dark' ? 'light' : 'dark')}
            aria-label={theme === 'dark' ? 'Ativar Modo Claro' : 'Ativar Modo Escuro'} title={theme === 'dark' ? 'Ativar Modo Claro' : 'Ativar Modo Escuro'}>
            {theme === 'dark' ? <Sun /> : <Moon />}
          </Button>
        </div>
        <div className="productivity-tv-tools">
          <div className="productivity-tv-selectors">
            {!scope.preparation && <SectorSelector sectors={scope.available} value={scope.id} onChange={onSectorChange} isAdmin={isAdmin} />}
            <KioskCellControl compact cells={cells} active={kioskCell} setActive={setKioskFilterCell} rotating={rotating} setRotating={setRotating} />
            <div className="productivity-tv-layout">{!flowTvPages && <label>Layout<select aria-label="Layout do modo TV" value={tvLayout} onChange={event => { setTvLayout(event.target.value); setTvPage(0); }}><option value="standard">Padrão TV</option><option value="single">Um painel por página</option><option value="all">Todos os painéis</option></select></label>}<DashboardLayoutSettings compact normalColumns={4} disabled={!layoutReady} locked={layoutLocked} saving={layoutSaving} panels={panels} configuration={configuration} onApply={configure} /><DismissibleDetails className="productivity-tv-info"><summary aria-label="Informações dos indicadores" title="Informações dos indicadores"><Info aria-hidden="true" /></summary><div className="productivity-support-popover">{indicatorSupport}</div></DismissibleDetails></div>
          </div>
          <nav aria-label="Páginas do modo TV" className="productivity-tv-actions">
            <Button variant="outline" disabled={tvPages.length < 2} onClick={() => { setTvCycling(false); setTvPage((currentTvPage - 1 + tvPages.length) % tvPages.length); }}><ChevronLeft />Anterior</Button>
            <Button variant="outline" aria-label={tvCycling ? 'Pausar alternância' : `Alternar a cada ${flowTvPages ? TV_SECONDS : 20} s`} aria-pressed={tvCycling} disabled={tvPages.length < 2} onClick={() => setTvCycling(!tvCycling)}>{tvCycling ? <Pause /> : <Play />}{tvCycling ? 'Pausar' : 'Continuar'}</Button>
            <Button variant="outline" aria-label="Próximo" disabled={tvPages.length < 2} onClick={() => { setTvCycling(false); setTvPage((currentTvPage + 1) % tvPages.length); }}>Próxima<ChevronRight /></Button>
            <Button variant="outline" disabled={!isFullscreenSupported()} onClick={toggleFullscreen}>{fullscreen ? <Minimize2 /> : <Maximize2 />}{fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}</Button>
            <Button variant="outline" aria-label="Atualizar produção e metas" disabled={!selectedPeriod.valid || manualRefreshing} onClick={refreshIndicators}><RefreshCw className={manualRefreshing ? 'animate-spin' : ''} />Atualizar</Button>
            <Button className="productivity-tv-exit" onClick={handleExitKiosk}><LogOut />Sair do modo TV</Button>
          </nav>
        </div>
      </header>}

      {productionError && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">Não foi possível atualizar a produção. Os dados abaixo podem estar desatualizados.</p>}
      {goalsError && <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 text-sm">Não foi possível confirmar as metas ou o calendário. Isso não significa que não há metas cadastradas. Os percentuais estão suspensos.</div>}
      {kiosk && selectedPeriod.valid && <div className="productivity-data-row">
        {productionStatus}
        {!flowTvPages && chartUnits.length > 1 && unitTabs}
        <p className="productivity-tv-cycle" aria-live="polite" data-testid="tv-page-indicator">
          {flowTvPages && displayedPanels[0] ? <strong>{displayedPanels[0].title} · </strong> : null}Painel {tvPages.length ? currentTvPage + 1 : 0} de {tvPages.length} · {format(new Date(`${filters.date}T12:00:00`), 'dd/MM/yyyy')}
        </p>
      </div>}
      {selectedPeriod.valid && needsExternal && externalError && <DashboardExternalCompletionNotice metrics={externalMetrics} period={period} filters={scopeFilters} error={externalError} loading={externalLoading} />}

      {selectedPeriod.valid && dayMode && !kiosk && <div className="lf-flow-stack">
        {lotsVisible && isToday && <LotFlowStrip flows={flows} selectedId={selectedFlow?.id} onSelect={openLot} loading={flow.loading} error={flow.error}
          updatedAt={flow.updatedAt} routeNote={flow.routeErrors ? `${flow.routeErrors} lote(s) sem roteiro confirmado` : ''} />}
        <ShiftSummaryStrip summary={shiftSummary} clock={clock} closed={closedDay} lotsAvailable={lotsVisible && isToday} />
        {lotsVisible && isToday && selectedFlow && <LotRoutePanel lot={selectedFlow} />}
        <StageProductionGrid cards={stageCards} selected={stageCard?.key} onSelect={selectStage} unitMode={unitMode} loading={analysisStatus === 'loading'}
          error={analysisStatus === 'error' && !stageCards.length} title={isToday ? 'Produção do dia por etapa' : `Produção de ${format(new Date(`${filters.date}T12:00:00`), 'dd/MM/yyyy')} por etapa`} />
      </div>}
      {selectedPeriod.valid && dataUpdatedAt > 0 && !dayMode && <ExecutiveDashboard analysis={analysis} showCoverage={false} compact trend={executiveTrend} trendLoading={dayMode && historyStatus === 'loading' && analysisStatus !== 'error'} periodMode={selectedPeriod.mode} goalHref={kiosk ? undefined : GOAL_REGISTRY_PATH} />}
      <div key="sortable-panels" className="productivity-charts">
        {kiosk && flowTvPages ? <section className="lf-flow-tv-page" aria-label={displayedPanels[0]?.title}>{displayedPanels[0]?.node}</section>
          : <SortablePanels fillHeight={kiosk} layoutOptions={LAYOUT_OPTIONS} editable={layoutReady && !kiosk} locked={layoutLocked} panels={displayedPanels} order={order} sizes={sizes} grid={grid} onReorder={reorder} onToggleHide={toggleHidden} onToggleSize={toggleSize} onCommitGrid={commitGrid} onResetSize={resetSize} />}
        {selectedPeriod.valid && !displayedPanels.length && <p className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground">Nenhum gráfico visível. Selecione os painéis em Layout.</p>}
      </div>
      {/* Fora da grade de layout: não altera layouts salvos; aparece só com meta por máquina. */}
      {!kiosk && selectedPeriod.valid && machineGoals.length > 0 && <section aria-label="Atingimento por máquina" className="productivity-machine-goals"><MachineGoalPanel rows={machineAnalysis} loading={productionLoading} /></section>}
      {!kiosk && <div className="productivity-footer">
      {selectedPeriod.valid && productionStatus}
      <details className="report-support-context productivity-context"><summary>Outros indicadores<ChevronDown aria-hidden="true" /></summary><div className="space-y-4 pt-4">
      {!kiosk && selectedPeriod.valid && <PeopleCoverageSummary from={period.from} to={period.to} cells={activeCell && activeCell !== 'all' ? [activeCell] : []} compact />}
      {!kiosk && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/60 bg-card p-3"><p className="max-w-xl text-xs text-muted-foreground">{productionOriginLabel(origin)} · O volume selecionado usa as metas vigentes do período. Relatórios manuais não encerram peças rastreadas. <Button variant="link" className="h-auto p-0 text-xs" onClick={() => navigate('/resumo-diario?manual=1')}>Abrir lançamento manual</Button></p></div>}
      {!kiosk && <AnnualProductionHistoryPanel />}
      {!kiosk && selectedPeriod.valid && needsExternal && !externalError && <DashboardExternalCompletionNotice metrics={externalMetrics} period={period} filters={scopeFilters} loading={externalLoading} />}
      </div></details></div>}
    </div>
  );
}
