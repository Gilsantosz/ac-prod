import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight, CheckCircle2, CheckSquare, Download, FileText,
  History, Play, Printer, RefreshCw, RotateCcw,
  Settings, Square, Users, Clock3, ClipboardList, AlertTriangle, List, Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { invalidateAllMesQueries } from '@/config/queryKeys';
import { Button } from '@/components/ui/button';
import ReplacementSearch from '@/components/replacement/ReplacementSearch';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  cancelReplacement, getReplacementKpis, getReplacementYearTotals,
  releaseReplacement,
} from '@/lib/replacementService';
import { REPLACEMENT_MONTHS, replacementPlantYear } from '@/lib/replacementPeriod.mjs';
import ReplacementHistoryBackupPanel from '@/components/replacement/ReplacementHistoryBackupPanel';
import { getCanonicalReplacementOrders } from '@/lib/replacementCanonicalService';
import { replacementStatusMatchesTab, replacementTabStatuses } from '@/lib/replacementStatus.mjs';
import { generateReplacementPdfReport } from '@/lib/reports/replacementPdfReportService';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import { fetchReplacementReportRows } from '@/lib/reports/replacementReportData';
import { createReplacementReportDefinition } from '@/lib/reports/replacementReportDefinition';
import { useAuth } from '@/lib/AuthContext';
import { hasUserPermission } from '@/config/appRoutes';
import ReplacementOrderTable from '@/components/replacement/ReplacementOrderTable';
import ReplacementOrderCard from '@/components/replacement/ReplacementOrderCard';
import { releaseReplacementsInBulk, replacementBulkAction } from '@/lib/replacementBulkRelease';

// "Todas" mostra a fila inteira de uma vez; o histórico (dezenas de milhares)
// continua paginado em blocos de até 500 para a tela não travar.
const MAX_PAGE_LIMIT = 500;
const PAGE_SIZE_OPTIONS = [24, 50, 100, 200];
const pageLimitFor = size => (size === 'all' ? MAX_PAGE_LIMIT : Number(size) || 24);

// Phones and small tablets get one card per order; the wide table needs ~1000 px.
const COMPACT_QUERY = '(max-width: 1023px)';
const subscribeCompact = notify => { const query = typeof window !== 'undefined' ? window.matchMedia?.(COMPACT_QUERY) : null; query?.addEventListener?.('change', notify); return () => query?.removeEventListener?.('change', notify); };
const compactSnapshot = () => typeof window !== 'undefined' && window.matchMedia?.(COMPACT_QUERY)?.matches === true;
function useCompactLayout() { return useSyncExternalStore(subscribeCompact, compactSnapshot, () => false); }
import ReplacementApproveModal from '@/components/replacement/ReplacementApproveModal';
import ReplacementLabelPreviewModal from '@/components/replacement/ReplacementLabelPreviewModal';
import ReplacementBatchPrintModal from '@/components/replacement/ReplacementBatchPrintModal';
import ReplacementHistoryModal from '@/components/replacement/ReplacementHistoryModal';
import LabelTemplateConfigModal from '@/components/replacement/LabelTemplateConfigModal';
import ReplacementForceCompleteModal from '@/components/replacement/ReplacementForceCompleteModal';
import '@/styles/operations-workspace.css';

export default function ReplacementPage() {
  const compact = useCompactLayout();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState('active');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  // Links da Central do Turno: ?prazo=atrasadas e ?busca=<pedido>.
  const [entryParams] = useSearchParams();
  const entrySearch = String(entryParams.get('busca') || '').trim().slice(0, 80);
  const [deadlineFilter, setDeadlineFilter] = useState(() => (entryParams.get('prazo') === 'atrasadas' ? 'delayed' : 'all'));
  const [search, setSearch] = useState(entrySearch);
  const [searchDraft, setSearchDraft] = useState(entrySearch);
  const [searchMode, setSearchMode] = useState('all');
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(24);
  const pageLimit = pageLimitFor(pageSize);
  // History counts restart every January; earlier years stay reachable by year and month.
  const currentYear = replacementPlantYear();
  const [historyYear, setHistoryYear] = useState(currentYear);
  const [historyMonth, setHistoryMonth] = useState('all');
  const historyPeriod = { year: historyYear, month: historyMonth === 'all' ? null : Number(historyMonth) };
  const workspace = useSectorWorkspace();
  useEffect(() => { if (searchDraft.trim() === search) return; const timer = setTimeout(() => { setSearch(searchDraft.trim()); setPage(0); }, 350); return () => clearTimeout(timer); }, [searchDraft, search]);
  useEffect(() => { setPage(0); }, [activeTab, statusFilter, priorityFilter, deadlineFilter, searchMode, historyYear, historyMonth, pageSize, workspace?.context?.id]);
  const [approveOrder, setApproveOrder] = useState(null);
  const [labelModalOrder, setLabelModalOrder] = useState(null);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [forceCompleteOrder, setForceCompleteOrder] = useState(null);
  const [cancelOrder, setCancelOrder] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [confirmBulkRelease, setConfirmBulkRelease] = useState(false);
  const [bulkProgress, setBulkProgress] = useState(null);

  const userPermissions = {
    approve_replacements: hasUserPermission(user, 'manage_replacements') && hasUserPermission(user, 'approve_replacements'),
    force_complete_replacements: hasUserPermission(user, 'manage_replacements') && hasUserPermission(user, 'force_complete_replacements', 'approve_replacements'),
    manage_replacements: hasUserPermission(user, 'manage_replacements'),
    admin: user?.role === 'admin',
  };
  const canBackupHistory = ['admin', 'manager'].includes(user?.role);

  const { data: kpis, isError: kpisError, refetch: refetchKpis } = useQuery({
    queryKey: ['replacement-kpis', workspace?.context?.id, workspace?.context?.generation, user?.id, user?.permission_version],
    queryFn: ({ signal }) => getReplacementKpis({ signal }),
    staleTime: 30_000,
    refetchInterval: query => query.state.error ? false : 30_000,
    retry: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 30_000 },
  });

  const { data: yearTotals, isError: yearTotalsError } = useQuery({
    queryKey: ['replacement-year-totals', workspace?.context?.id, workspace?.context?.generation, user?.id, user?.permission_version, currentYear],
    queryFn: ({ signal }) => getReplacementYearTotals({ year: currentYear, signal }),
    staleTime: 60_000,
    refetchInterval: query => query.state.error ? false : 60_000,
    retry: false,
  });

  const {
    data: ordersData = { orders: [], count: 0 },
    isLoading,
    isError,
    error: ordersError,
    refetch: refetchOrders,
  } = useQuery({
    queryKey: ['replacement-orders', workspace?.context?.id, workspace?.context?.generation, activeTab, statusFilter, priorityFilter, deadlineFilter, search, searchMode, page, pageLimit, activeTab === 'completed' ? historyYear : null, activeTab === 'completed' ? historyMonth : null],
    queryFn: ({ signal }) => getCanonicalReplacementOrders({
      status: statusFilter !== 'all' ? statusFilter : null,
      priority: priorityFilter !== 'all' ? priorityFilter : null,
      delayedOnly: deadlineFilter === 'delayed',
      search: search.trim() || null,
      searchMode, signal,
      statuses: replacementTabStatuses(activeTab),
      closedPeriod: activeTab === 'completed' ? historyPeriod : null,
      limit: pageLimit, offset: page * pageLimit,
    }),
    // Páginas grandes consultam cada ordem; atualizam com menos frequência.
    refetchInterval: pageLimit > 50 ? 120_000 : 30_000,
    refetchOnWindowFocus: false,
  });

  const filteredOrders = useMemo(() => (ordersData.orders || []).filter((order) => {
    return replacementStatusMatchesTab(order.status, activeTab)
      && (statusFilter === 'all' || order.status === statusFilter);
  }), [activeTab, ordersData.orders, statusFilter]);

  useEffect(() => {
    setSelectedIds(current => {
      const next = current.filter(id => filteredOrders.some(order => order.id === id));
      return next.length === current.length ? current : next;
    });
  }, [filteredOrders]);

  const selectedOrders = filteredOrders.filter((order) => selectedIds.includes(order.id));
  const printableSelected = selectedOrders.filter((order) => order.status !== 'cancelled');
  const canBulkRelease = userPermissions.approve_replacements || userPermissions.manage_replacements || userPermissions.admin;
  const releasableSelected = selectedOrders.filter(order => replacementBulkAction(order, userPermissions));
  const bulkRunning = bulkProgress !== null;
  const activeTotal = kpis?.active ?? '—';
  const closedTotal = yearTotals?.closed ?? '—';
  const selectTab = tab => { setActiveTab(tab); setStatusFilter('all'); setDeadlineFilter('all'); setPage(0); setSelectedIds([]); };
  const showDelayed = () => { selectTab('active'); setDeadlineFilter('delayed'); };

  const handleRefresh = () => {
    invalidateAllMesQueries(queryClient);
    queryClient.invalidateQueries({ queryKey: ['replacement-year-totals'] });
    refetchKpis();
    refetchOrders();
  };

  const toggleAll = () => {
    setSelectedIds(selectedIds.length === filteredOrders.length && filteredOrders.length
      ? []
      : filteredOrders.map((order) => order.id));
  };

  const toggleOne = (id) => {
    setSelectedIds((current) => current.includes(id)
      ? current.filter((value) => value !== id)
      : [...current, id]);
  };

  const handleRelease = async (order) => {
    try {
      await releaseReplacement(order.id);
      toast.success('Ordem liberada para fabricação.');
      handleRefresh();
    } catch (error) {
      toast.error(error.message || 'Falha ao liberar a reposição.');
    }
  };

  const runBulkRelease = async () => {
    const orders = releasableSelected;
    setConfirmBulkRelease(false);
    if (!orders.length || bulkRunning) return;
    setBulkProgress({ done: 0, total: orders.length });
    const toastId = toast.loading(`Liberando 0 de ${orders.length} reposição(ões)...`);
    try {
      const result = await releaseReplacementsInBulk(orders, {
        permissions: userPermissions,
        onProgress: (done, total) => {
          setBulkProgress({ done, total });
          toast.loading(`Liberando ${done} de ${total} reposição(ões)...`, { id: toastId });
        },
      });
      const pending = [...result.failed.map(item => item.order), ...result.skipped];
      setSelectedIds(pending.map(order => order.id));
      if (!pending.length) {
        toast.success(`${result.released.length} reposição(ões) liberada(s) para a produção.`, { id: toastId });
      } else {
        const first = result.failed[0];
        const detail = first ? ` ${first.order.replacement_code || 'Reposição'}: ${first.message}` : '';
        const summary = result.released.length ? `${result.released.length} liberada(s); ` : '';
        toast.error(`${summary}${pending.length} não liberada(s) e continuam selecionadas.${detail}`, { id: toastId, duration: 10_000 });
      }
    } catch (error) {
      toast.error(error.message || 'Falha ao liberar as reposições selecionadas.', { id: toastId });
    } finally {
      setBulkProgress(null);
      handleRefresh();
    }
  };

  const confirmCancel = async () => {
    if (!cancelOrder || !cancelReason.trim()) return;
    setCancelling(true);
    try {
      await cancelReplacement(cancelOrder.id, cancelReason.trim());
      toast.success('Ordem de reposição cancelada com auditoria.');
      setCancelOrder(null);
      setCancelReason('');
      handleRefresh();
    } catch (error) {
      toast.error(error.message || 'Falha ao cancelar a reposição.');
    } finally {
      setCancelling(false);
    }
  };

  const exportPdf = async ({ orders = null, singleOrder = null, reportType }) => {
    if (!singleOrder && (!orders || orders.length === 0)) {
      toast.error('Selecione ao menos uma reposição para exportar.');
      return;
    }
    try {
      await generateReplacementPdfReport({
        orders,
        singleOrder,
        filters: { status: statusFilter, priority: priorityFilter, search, delayedOnly: deadlineFilter === 'delayed' },
        reportType,
        userName: user?.name || 'Operador MES',
      });
      toast.success('Relatório PDF gerado com sucesso.');
    } catch (error) {
      toast.error(error.message || 'Falha ao exportar o relatório PDF.');
    }
  };

  const loadReplacementReport = async () => {
    const filters = { tab: activeTab, status: statusFilter, priority: priorityFilter, search, searchMode, delayedOnly: deadlineFilter === 'delayed',
      period: activeTab === 'completed' ? historyPeriod : null };
    const result = await fetchReplacementReportRows(filters);
    return createReplacementReportDefinition({
      ...result,
      filters,
      generatedBy: user?.name || user?.email || '',
    });
  };

  return (
    <div className="lf-operations lf-replacement mx-auto max-w-[1700px] space-y-5 p-4 sm:p-6 lg:p-8">
      <header className="flex flex-col justify-between gap-4 xl:flex-row xl:items-center">
        <div>
          <h1 className="flex items-center gap-3 text-balance text-2xl font-black text-foreground">
            <span className="lf-heading-icon text-amber-500"><RotateCcw className="h-6 w-6" /></span>
            Reposição MES
          </h1>
          <p className="mt-1 max-w-3xl text-pretty text-sm text-muted-foreground">
            Acompanhe solicitações, aprovações e produção de peças.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportReportMenu getReport={loadReplacementReport} formats={['xlsx', 'csv']} className="h-10 rounded-xl font-bold" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="h-10 rounded-xl font-bold">
                <Printer className="mr-2 h-4 w-4" /> PDF / Etiquetas
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72 rounded-2xl p-1.5">
              <DropdownMenuItem onClick={() => exportPdf({ orders: filteredOrders, reportType: 'filtered' })} className="rounded-xl py-2">
                <FileText className="mr-2 h-4 w-4 text-blue-500" /> PDF da lista visível ({filteredOrders.length})
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!selectedOrders.length} onClick={() => exportPdf({ orders: selectedOrders, reportType: 'selected' })} className="rounded-xl py-2">
                <Download className="mr-2 h-4 w-4 text-emerald-500" /> PDF das selecionadas
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!printableSelected.length} onClick={() => setShowBatchModal(true)} className="rounded-xl py-2 font-bold">
                <Printer className="mr-2 h-4 w-4 text-amber-500" /> Imprimir {printableSelected.length} etiqueta(s)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setShowHistoryModal(true)} className="rounded-xl py-2">
                <History className="mr-2 h-4 w-4" /> Histórico de impressão
              </DropdownMenuItem>
              {userPermissions.admin && <DropdownMenuSeparator />}
              {userPermissions.admin && (
                <DropdownMenuItem onClick={() => setShowConfigModal(true)} className="rounded-xl py-2">
                  <Settings className="mr-2 h-4 w-4" /> Modelo da etiqueta
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button variant="outline" className="h-10 rounded-xl font-bold" onClick={handleRefresh}>
            <RefreshCw className="mr-2 h-4 w-4" /> Atualizar
          </Button>
        </div>
      </header>

      <div role="group" aria-label="Posto de reposição" className="flex flex-wrap gap-2" data-testid="replacement-station-entry">
        {userPermissions.admin && (
          <Button variant="outline" className="rounded-xl" onClick={() => navigate('/operadores')}>
            <Users className="mr-2 h-4 w-4" /> Gerenciar acessos
          </Button>
        )}
        <Button className="rounded-xl font-bold" onClick={() => navigate('/reposicao/posto')}>
          Abrir posto <ArrowRight className="ml-2 h-4 w-4" />
        </Button>
      </div>

      <section aria-label="Visão geral das reposições" className="lf-panel space-y-3 border border-border/60 bg-card p-4 shadow-sm">
        <h2 className="text-lg font-bold">Visão geral</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Kpi icon={ClipboardList} label="Solicitadas" value={kpis?.requested} caption="Aguardando análise" tone="text-amber-600" />
        <Kpi icon={CheckCircle2} label="Liberadas" value={kpis?.released} caption="Liberadas para reposição" tone="text-indigo-600" />
        <Kpi icon={Settings} label="Em produção" value={kpis?.inProduction} caption="No chão de fábrica" tone="text-cyan-600" />
        <Kpi icon={CheckCircle2} label="Concluídas" value={yearTotals?.completed} caption={`Peças finalizadas em ${currentYear}`} tone="text-emerald-600" />
        <Kpi icon={AlertTriangle} alert={kpis?.delayed > 0} label="Atrasadas" value={kpis?.delayed} caption="Mais de 24h abertas" tone="text-rose-600" />
        <Kpi icon={Clock3} label="Tempo médio" value={kpis ? formatAverageTime(kpis.avgHours) : '—'} caption="Solicitação até conclusão" />
        </div>
        {yearTotalsError && <p className="text-xs text-amber-800 dark:text-amber-200">Não foi possível confirmar a contagem de {currentYear}. <button type="button" className="font-semibold underline" onClick={() => queryClient.invalidateQueries({ queryKey: ['replacement-year-totals'] })}>Tentar de novo</button></p>}
        {kpisError && <p role="alert" className="text-xs text-amber-800 dark:text-amber-200">Não foi possível atualizar os indicadores.{kpis ? ' Os totais exibidos são da última consulta confirmada.' : ' A fila e o histórico continuam disponíveis.'} <button type="button" className="font-semibold underline" onClick={() => refetchKpis()}>Atualizar indicadores</button></p>}
      </section>

      <section className="lf-panel space-y-4 border border-border/60 bg-card p-4 shadow-sm">
        <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <div className="lf-segmented flex flex-wrap text-sm font-bold">
            <TabButton active={activeTab === 'active'} onClick={() => selectTab('active')} icon={List}>
              Fila ativa ({activeTotal})
            </TabButton>
            <TabButton active={activeTab === 'completed'} onClick={() => selectTab('completed')} icon={CheckCircle2} completed title={`Concluídas e canceladas em ${currentYear}. A contagem recomeça em 1º de janeiro.`}>
              Histórico e concluídas ({closedTotal})
            </TabButton>
          </div>
          {kpis?.delayed > 0 && <button type="button" onClick={showDelayed} className="inline-flex w-fit items-center gap-2 rounded-lg bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-700 dark:text-rose-300"><AlertTriangle className="h-4 w-4" />{kpis.delayed} atrasadas · filtrar</button>}
        </div>
        <div className={`lf-replacement-filters grid gap-3 text-xs ${activeTab === 'completed' ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} xl:grid-cols-[minmax(0,2.8fr)_1fr_1fr_1fr]`}>
          <div className="min-w-0 sm:col-span-full xl:col-span-1"><p className="mb-1.5 font-semibold text-muted-foreground">Pesquisar por</p><ReplacementSearch mode={searchMode} onModeChange={setSearchMode} value={searchDraft} onChange={setSearchDraft} /></div>
          <label className="flex flex-col gap-1.5 font-semibold text-muted-foreground">
            Status
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="h-9 rounded-lg border border-input bg-background px-2 text-xs font-medium text-foreground">
              <option value="all">Todos</option>
              {activeTab === 'active' ? <><option value="requested">Solicitadas</option><option value="under_review">Em análise</option><option value="approved">Aprovadas</option><option value="released">Liberadas</option><option value="in_production">Em produção</option></>
                : <><option value="completed">Concluídas</option><option value="cancelled">Canceladas</option></>}
            </select>
          </label>
          <label className="flex flex-col gap-1.5 font-semibold text-muted-foreground">
            Prioridade
            <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)} className="h-9 rounded-lg border border-input bg-background px-2 text-xs font-medium text-foreground">
              <option value="all">Todas</option><option value="normal">Normal</option><option value="high">Alta</option><option value="critical">Crítica</option>
            </select>
          </label>
          {activeTab === 'completed' && <div className="grid grid-cols-2 gap-2 sm:col-span-2 sm:grid-cols-[2fr_3fr] xl:col-span-1 xl:grid-cols-2">
            <label className="flex flex-col gap-1.5 font-semibold text-muted-foreground">Ano<select aria-label="Ano do histórico" value={historyYear} onChange={event => { setHistoryYear(Number(event.target.value)); setSelectedIds([]); }} className="h-9 rounded-lg border border-input bg-background px-2 text-xs font-medium text-foreground">{Array.from({ length: 6 }, (_, index) => currentYear - index).map(year => <option key={year} value={year}>{year}</option>)}</select></label>
            <label className="flex flex-col gap-1.5 font-semibold text-muted-foreground">Mês da produção<select aria-label="Mês da produção" value={historyMonth} onChange={event => { setHistoryMonth(event.target.value); setSelectedIds([]); }} className="h-9 rounded-lg border border-input bg-background px-2 text-xs font-medium text-foreground"><option value="all">Todos os meses</option>{REPLACEMENT_MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}</select></label>
          </div>}
          {activeTab === 'active' && <label className="flex flex-col gap-1.5 font-semibold text-muted-foreground">Prazo<select aria-label="Prazo da reposição" value={deadlineFilter} onChange={event => { setDeadlineFilter(event.target.value); setPage(0); setSelectedIds([]); }} className="h-9 rounded-lg border border-input bg-background px-2 text-xs font-medium text-foreground"><option value="all">Todos os prazos</option><option value="delayed">Atrasadas · mais de 24h</option></select></label>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          {activeTab === 'active' ? <label className="flex cursor-pointer items-center gap-2 font-medium"><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={deadlineFilter === 'delayed'} onChange={event => { setDeadlineFilter(event.target.checked ? 'delayed' : 'all'); setPage(0); setSelectedIds([]); }} />Somente atrasadas</label> : <span />}
          <Button variant="link" size="sm" className="h-auto p-0 text-muted-foreground" onClick={() => { setSearchDraft(''); setSearch(''); setSearchMode('all'); setStatusFilter('all'); setPriorityFilter('all'); setDeadlineFilter('all'); setHistoryYear(currentYear); setHistoryMonth('all'); setSelectedIds([]); setPage(0); }}>Limpar filtros</Button>
        </div>

      {activeTab === 'completed' && <p className="text-xs text-muted-foreground">As reposições concluídas e canceladas permanecem neste histórico vinculadas ao lote, inclusive enquanto houver peças pendentes. O mês é o da conclusão (ou do cancelamento); a contagem da aba considera {currentYear} e recomeça em 1º de janeiro.</p>}
      {canBackupHistory && <ReplacementHistoryBackupPanel currentYear={currentYear} visible={activeTab === 'completed'} />}
      <div className="lf-selection-toolbar flex flex-col justify-between gap-3 rounded-lg border border-border/60 bg-secondary/15 px-3 py-2 text-xs xl:flex-row xl:items-center">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="ghost" size="sm" onClick={toggleAll} className="h-8 font-bold">
            {selectedIds.length === filteredOrders.length && filteredOrders.length
              ? <CheckSquare className="mr-2 h-4 w-4 text-primary" />
              : <Square className="mr-2 h-4 w-4" />}
            {selectedIds.length === filteredOrders.length && filteredOrders.length ? 'Desmarcar todos os visíveis' : 'Selecionar todos os visíveis'}
          </Button>
          <span className="font-semibold text-muted-foreground"><strong className="tabular-nums text-foreground">{selectedIds.length}</strong> selecionada(s)</span>
          <label className="flex items-center gap-2 font-semibold text-muted-foreground">
            Exibir
            <select aria-label="Reposições por página" value={pageSize} onChange={event => { setPageSize(event.target.value === 'all' ? 'all' : Number(event.target.value)); setSelectedIds([]); }} className="h-8 rounded-lg border border-input bg-background px-2 text-xs font-medium text-foreground">
              {PAGE_SIZE_OPTIONS.map(size => <option key={size} value={size}>{size} por página</option>)}
              <option value="all">Todas (até {MAX_PAGE_LIMIT})</option>
            </select>
          </label>
        </div>
          <div className="flex flex-wrap gap-2">
            {canBulkRelease && <Button size="sm" disabled={!releasableSelected.length || bulkRunning} className="rounded-lg font-bold" onClick={() => setConfirmBulkRelease(true)}><Play className="mr-2 h-4 w-4" />{bulkRunning ? `Liberando ${bulkProgress.done} de ${bulkProgress.total}...` : `Liberar selecionadas para reposição (${releasableSelected.length})`}</Button>}
            <Button variant="outline" size="sm" disabled={!selectedOrders.length} className="rounded-lg" onClick={() => exportPdf({ orders: selectedOrders, reportType: 'selected' })}><FileText className="mr-2 h-4 w-4" /> PDF da seleção</Button>
            <Button variant="outline" size="sm" disabled={!printableSelected.length} className="rounded-lg" onClick={() => setShowBatchModal(true)}><Printer className="mr-2 h-4 w-4" /> Etiquetas da seleção ({printableSelected.length})</Button>
            <Button variant="outline" size="sm" className="rounded-lg" onClick={() => setShowHistoryModal(true)}><History className="mr-2 h-4 w-4" /> Histórico de impressão</Button>
            <Button variant="ghost" size="sm" disabled={!selectedIds.length} onClick={() => setSelectedIds([])}><Trash2 className="mr-2 h-4 w-4" />Limpar seleção</Button>
          </div>
      </div>

      {isLoading ? (
        <div className="space-y-4" aria-label="Carregando ordens de reposição"><OrderSkeleton /><OrderSkeleton /></div>
      ) : isError ? (
        <div className="rounded-2xl border border-rose-500/25 bg-rose-500/10 p-6 text-center">
          <p className="font-bold text-rose-700 dark:text-rose-300">Não foi possível carregar as reposições.</p>
          <p className="mt-1 text-sm text-muted-foreground">{ordersError?.message}</p>
          <Button variant="outline" className="mt-4" onClick={() => refetchOrders()}>Tentar novamente</Button>
        </div>
      ) : !filteredOrders.length ? (
        <div className="rounded-2xl border border-border/60 bg-card p-12 text-center shadow-sm">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-secondary/60"><RotateCcw className="h-6 w-6 text-muted-foreground" /></div>
          <h3 className="mt-3 text-base font-bold">Nenhuma Ordem de Reposição Encontrada</h3>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">Não há ordens registradas para os filtros selecionados nesta aba.</p>
        </div>
      ) : (
        compact ? <div className="grid gap-3" aria-label="Ordens de reposição">{filteredOrders.map(order => <ReplacementOrderCard key={order.id} order={order}
          userPermissions={userPermissions} isSelected={selectedIds.includes(order.id)} onToggleSelect={() => toggleOne(order.id)}
          onApprove={setApproveOrder} onRelease={handleRelease} onComplete={setForceCompleteOrder}
          onCancel={item => { setCancelOrder(item); setCancelReason(''); }} onOpenLabelModal={setLabelModalOrder}
          onOpenPdfReport={singleOrder => exportPdf({ singleOrder, reportType: 'individual' })} onOpenHistoryModal={() => setShowHistoryModal(true)} />)}</div> :
        <ReplacementOrderTable
          orders={filteredOrders} selectedIds={selectedIds} onToggleSelect={toggleOne}
          userPermissions={userPermissions}
          onApprove={setApproveOrder} onRelease={handleRelease}
          onComplete={setForceCompleteOrder}
          onCancel={(order) => { setCancelOrder(order); setCancelReason(''); }}
          onPrint={setLabelModalOrder}
          onReport={(singleOrder) => exportPdf({ singleOrder, reportType: 'individual' })}
          onHistory={() => setShowHistoryModal(true)}
        />
      )}
      </section>

      {approveOrder && <ReplacementApproveModal open onOpenChange={(open) => !open && setApproveOrder(null)} order={approveOrder} onApproved={handleRefresh} />}
      {!isError && ordersData.count > 0 && <nav aria-label="Páginas de reposições" className="flex flex-wrap items-center justify-between gap-3 text-sm"><p className="text-muted-foreground">{page * pageLimit + 1}–{Math.min((page + 1) * pageLimit, ordersData.count)} de {ordersData.count} reposições{pageSize === 'all' && ordersData.count > MAX_PAGE_LIMIT ? ` · "Todas" mostra até ${MAX_PAGE_LIMIT} por página` : ''}</p>{ordersData.count > pageLimit && <div className="flex gap-2"><Button variant="outline" disabled={page === 0 || isLoading} onClick={() => setPage(value => value - 1)}>Anterior</Button><Button variant="outline" disabled={(page + 1) * pageLimit >= ordersData.count || isLoading} onClick={() => setPage(value => value + 1)}>Próxima</Button></div>}</nav>}
      {labelModalOrder && <ReplacementLabelPreviewModal open onOpenChange={(open) => !open && setLabelModalOrder(null)} order={labelModalOrder} userPermissions={userPermissions} />}
      {showBatchModal && <ReplacementBatchPrintModal open onOpenChange={setShowBatchModal} selectedOrders={selectedOrders.length ? selectedOrders : filteredOrders} userPermissions={userPermissions} />}
      {showHistoryModal && <ReplacementHistoryModal open onOpenChange={setShowHistoryModal} />}
      {showConfigModal && <LabelTemplateConfigModal open onOpenChange={setShowConfigModal} />}
      {forceCompleteOrder && <ReplacementForceCompleteModal order={forceCompleteOrder} open onOpenChange={(open) => !open && setForceCompleteOrder(null)} onSuccess={handleRefresh} />}

      <AlertDialog open={confirmBulkRelease} onOpenChange={setConfirmBulkRelease}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Liberar {releasableSelected.length} reposição(ões) para a produção?</AlertDialogTitle>
            <AlertDialogDescription>
              As reposições selecionadas serão aprovadas e as peças substitutas irão para a fila do posto da primeira etapa, com registro na auditoria.
              {selectedOrders.length > releasableSelected.length && ` ${selectedOrders.length - releasableSelected.length} selecionada(s) ficam como estão, por já estarem liberadas, em produção ou encerradas.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Voltar</AlertDialogCancel>
            <AlertDialogAction disabled={!releasableSelected.length} onClick={(event) => { event.preventDefault(); runBulkRelease(); }}>
              Liberar {releasableSelected.length}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!cancelOrder} onOpenChange={(open) => !open && setCancelOrder(null)}>
        <AlertDialogContent className="rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle>Cancelar ordem de reposição?</AlertDialogTitle>
            <AlertDialogDescription>O cancelamento será registrado na auditoria e exige uma justificativa operacional.</AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} placeholder="Informe o motivo do cancelamento" rows={3} />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cancelling}>Voltar</AlertDialogCancel>
            <AlertDialogAction disabled={!cancelReason.trim() || cancelling} onClick={(event) => { event.preventDefault(); confirmCancel(); }} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {cancelling ? 'Cancelando...' : 'Confirmar cancelamento'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function formatAverageTime(hours = 0) {
  const minutes = Math.max(0, Math.round((Number(hours) || 0) * 60));
  const totalHours = Math.floor(minutes / 60);
  if (totalHours >= 24) return `${Math.floor(totalHours / 24)} d ${totalHours % 24} h`;
  return minutes % 60 ? `${totalHours} h ${minutes % 60} m` : `${totalHours} h`;
}

function Kpi({ icon: Icon, label, value, caption, tone = 'text-foreground', alert = false }) {
  return <div className={`lf-operation-kpi flex gap-3 rounded-lg border bg-card p-3 ${alert ? 'border-rose-400 bg-rose-500/5' : 'border-border/60'}`}><span className={`lf-kpi-icon ${tone}`}><Icon className="h-5 w-5" /></span><div className="min-w-0"><p className="text-xs font-semibold text-muted-foreground">{label}</p><p className="mt-1 whitespace-nowrap text-2xl font-black tabular-nums text-foreground">{value ?? '—'}</p><p className="mt-1 text-[11px] text-muted-foreground">{caption}</p></div></div>;
}

function TabButton({ active, onClick, icon: Icon, children, title }) {
  return <button type="button" aria-pressed={active} onClick={onClick} title={title} className={`flex items-center gap-2 rounded-lg px-4 py-2.5 ${active ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}><Icon className="h-4 w-4" />{children}</button>;
}

function OrderSkeleton() {
  return <div className="space-y-4 rounded-2xl border border-border/60 bg-card p-5"><div className="flex justify-between"><Skeleton className="h-8 w-52 rounded-xl" /><Skeleton className="h-7 w-28 rounded-xl" /></div><div className="grid gap-3 md:grid-cols-3"><Skeleton className="h-20 rounded-xl" /><Skeleton className="h-20 rounded-xl" /><Skeleton className="h-20 rounded-xl" /></div><Skeleton className="h-24 rounded-xl" /></div>;
}
