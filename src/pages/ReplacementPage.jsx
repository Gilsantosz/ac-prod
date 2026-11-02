import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight, CheckCircle2, CheckSquare, Download, Factory, FileText,
  History, LockKeyhole, Printer, RefreshCw, RotateCcw,
  Settings, ShieldCheck, Square, Users, Clock3, ClipboardList, CircleHelp, AlertTriangle, List, Trash2,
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
  cancelReplacement, getActiveReplacementOperators, getReplacementKpis,
  releaseReplacement,
} from '@/lib/replacementService';
import { getCanonicalReplacementOrders } from '@/lib/replacementCanonicalService';
import { replacementStatusMatchesTab, replacementTabStatuses } from '@/lib/replacementStatus.mjs';
import { generateReplacementPdfReport } from '@/lib/reports/replacementPdfReportService';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import { fetchReplacementReportRows } from '@/lib/reports/replacementReportData';
import { createReplacementReportDefinition } from '@/lib/reports/replacementReportDefinition';
import { useAuth } from '@/lib/AuthContext';
import { hasUserPermission } from '@/config/appRoutes';
import ReplacementOrderTable from '@/components/replacement/ReplacementOrderTable';
import ReplacementApproveModal from '@/components/replacement/ReplacementApproveModal';
import ReplacementLabelPreviewModal from '@/components/replacement/ReplacementLabelPreviewModal';
import ReplacementBatchPrintModal from '@/components/replacement/ReplacementBatchPrintModal';
import ReplacementHistoryModal from '@/components/replacement/ReplacementHistoryModal';
import LabelTemplateConfigModal from '@/components/replacement/LabelTemplateConfigModal';
import ReplacementForceCompleteModal from '@/components/replacement/ReplacementForceCompleteModal';
import '@/styles/operations-workspace.css';

export default function ReplacementPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState('active');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [deadlineFilter, setDeadlineFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [searchDraft, setSearchDraft] = useState('');
  const [searchMode, setSearchMode] = useState('all');
  const [page, setPage] = useState(0);
  const workspace = useSectorWorkspace();
  useEffect(() => { if (searchDraft.trim() === search) return; const timer = setTimeout(() => { setSearch(searchDraft.trim()); setPage(0); }, 350); return () => clearTimeout(timer); }, [searchDraft, search]);
  useEffect(() => { setPage(0); }, [activeTab, statusFilter, priorityFilter, deadlineFilter, searchMode, workspace?.context?.id]);
  const [approveOrderId, setApproveOrderId] = useState(null);
  const [labelModalOrder, setLabelModalOrder] = useState(null);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showConfigModal, setShowConfigModal] = useState(false);
  const [forceCompleteOrder, setForceCompleteOrder] = useState(null);
  const [cancelOrder, setCancelOrder] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);

  const userPermissions = {
    approve_replacements: hasUserPermission(user, 'manage_replacements') && hasUserPermission(user, 'approve_replacements'),
    force_complete_replacements: hasUserPermission(user, 'manage_replacements') && hasUserPermission(user, 'force_complete_replacements', 'approve_replacements'),
    manage_replacements: hasUserPermission(user, 'manage_replacements'),
    admin: user?.role === 'admin',
  };

  const { data: kpis, isError: kpisError, refetch: refetchKpis } = useQuery({
    queryKey: ['replacement-kpis', workspace?.context?.id, workspace?.context?.generation, user?.id, user?.permission_version],
    queryFn: ({ signal }) => getReplacementKpis({ signal }),
    staleTime: 30_000,
    refetchInterval: query => query.state.error ? false : 30_000,
    retry: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 30_000 },
  });

  const { data: activeOperators = [] } = useQuery({
    queryKey: ['replacement-active-operators'],
    queryFn: getActiveReplacementOperators,
    refetchInterval: 30_000,
  });

  const {
    data: ordersData = { orders: [], count: 0 },
    isLoading,
    isError,
    error: ordersError,
    refetch: refetchOrders,
  } = useQuery({
    queryKey: ['replacement-orders', workspace?.context?.id, workspace?.context?.generation, activeTab, statusFilter, priorityFilter, deadlineFilter, search, searchMode, page],
    queryFn: ({ signal }) => getCanonicalReplacementOrders({
      status: statusFilter !== 'all' ? statusFilter : null,
      priority: priorityFilter !== 'all' ? priorityFilter : null,
      delayedOnly: deadlineFilter === 'delayed',
      search: search.trim() || null,
      searchMode, signal,
      statuses: replacementTabStatuses(activeTab),
      limit: 24, offset: page * 24,
    }),
    refetchInterval: 30_000,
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
  const activeTotal = kpis?.active ?? '—';
  const closedTotal = kpis?.closed ?? '—';
  const selectTab = tab => { setActiveTab(tab); setStatusFilter('all'); setDeadlineFilter('all'); setPage(0); setSelectedIds([]); };
  const showDelayed = () => { selectTab('active'); setDeadlineFilter('delayed'); };

  const handleRefresh = () => {
    invalidateAllMesQueries(queryClient);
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
    const filters = { tab: activeTab, status: statusFilter, priority: priorityFilter, search, searchMode, delayedOnly: deadlineFilter === 'delayed' };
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

      <section className="lf-panel overflow-hidden border border-border/70 bg-card shadow-sm" data-testid="replacement-station-entry">
        <div className="flex flex-col gap-5 p-5 lg:flex-row lg:items-center lg:justify-between lg:p-6">
          <div className="flex min-w-0 items-start gap-4">
            <div className="rounded-2xl bg-amber-500/10 p-3 text-amber-600"><Factory className="h-7 w-7" /></div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-balance text-lg font-black">Posto de reposição</h2>
                <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                  {activeOperators.length ? `${activeOperators.length} operador(es) online` : 'Nenhum operador online'}
                </span>
              </div>
              <p className="mt-1 max-w-3xl text-pretty text-sm text-muted-foreground">
                Acesso por colaborador e célula autorizados.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {userPermissions.admin && (
              <Button variant="outline" className="rounded-xl" onClick={() => navigate('/operadores')}>
                <Users className="mr-2 h-4 w-4" /> Gerenciar acessos
              </Button>
            )}
            <Button className="rounded-xl font-bold" onClick={() => navigate('/reposicao/posto')}>
              Abrir posto <ArrowRight className="ml-2 h-4 w-4" />
            </Button>
          </div>
        </div>
        <details className="lf-station-help mx-4 mb-4 rounded-lg border border-border/60 bg-secondary/20 px-3 py-2.5 text-xs"><summary className="cursor-pointer font-semibold text-foreground"><CircleHelp className="mr-2 inline h-4 w-4 text-primary" />Como funciona</summary><div className="grid pt-2 sm:grid-cols-3">
          <StationDetail icon={LockKeyhole} title="Login restrito" text="Matrícula, usuário autenticado e liberação de reposição." />
          <StationDetail icon={ShieldCheck} title="Célula autorizada" text="Somente células e máquinas vinculadas ao colaborador." />
          <StationDetail icon={RefreshCw} title="Fila e sincronização" text="Sequência produtiva, Realtime e reconciliação offline." />
        </div></details>
      </section>

      <section aria-label="Visão geral das reposições" className="lf-panel space-y-3 border border-border/60 bg-card p-4 shadow-sm">
        <h2 className="text-lg font-bold">Visão geral</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <Kpi icon={ClipboardList} label="Solicitadas" value={kpis?.requested} caption="Aguardando análise" tone="text-amber-600" />
        <Kpi icon={CheckCircle2} label="Aprovadas" value={kpis?.approved} caption="Prontas para liberar" tone="text-blue-600" />
        <Kpi icon={Settings} label="Em produção" value={kpis?.inProduction} caption="No chão de fábrica" tone="text-cyan-600" />
        <Kpi icon={CheckCircle2} label="Concluídas" value={kpis?.completed} caption="Peças finalizadas" tone="text-emerald-600" />
        <Kpi icon={AlertTriangle} alert={kpis?.delayed > 0} label="Atrasadas" value={kpis?.delayed} caption="Mais de 24h abertas" tone="text-rose-600" />
        <Kpi icon={Clock3} label="Tempo médio" value={kpis ? formatAverageTime(kpis.avgHours) : '—'} caption="Solicitação até conclusão" />
        </div>
        {kpisError && <p role="alert" className="text-xs text-amber-800 dark:text-amber-200">Não foi possível atualizar os indicadores.{kpis ? ' Os totais exibidos são da última consulta confirmada.' : ' A fila e o histórico continuam disponíveis.'} <button type="button" className="font-semibold underline" onClick={() => refetchKpis()}>Atualizar indicadores</button></p>}
      </section>

      <section className="lf-panel space-y-4 border border-border/60 bg-card p-4 shadow-sm">
        <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <div className="lf-segmented flex flex-wrap text-sm font-bold">
            <TabButton active={activeTab === 'active'} onClick={() => selectTab('active')} icon={List}>
              Fila ativa ({activeTotal})
            </TabButton>
            <TabButton active={activeTab === 'completed'} onClick={() => selectTab('completed')} icon={CheckCircle2} completed>
              Histórico e concluídas ({closedTotal})
            </TabButton>
          </div>
          {kpis?.delayed > 0 && <button type="button" onClick={showDelayed} className="inline-flex w-fit items-center gap-2 rounded-lg bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-600"><AlertTriangle className="h-4 w-4" />{kpis.delayed} atrasadas · filtrar</button>}
        </div>
        <div className="lf-replacement-filters grid gap-3 text-xs xl:grid-cols-[minmax(0,2.8fr)_1fr_1fr_1fr]">
          <div className="min-w-0"><p className="mb-1.5 font-semibold text-muted-foreground">Pesquisar por</p><ReplacementSearch mode={searchMode} onModeChange={setSearchMode} value={searchDraft} onChange={setSearchDraft} /></div>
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
          {activeTab === 'active' && <label className="flex flex-col gap-1.5 font-semibold text-muted-foreground">Prazo<select aria-label="Prazo da reposição" value={deadlineFilter} onChange={event => { setDeadlineFilter(event.target.value); setPage(0); setSelectedIds([]); }} className="h-9 rounded-lg border border-input bg-background px-2 text-xs font-medium text-foreground"><option value="all">Todos os prazos</option><option value="delayed">Atrasadas · mais de 24h</option></select></label>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          {activeTab === 'active' ? <label className="flex cursor-pointer items-center gap-2 font-medium"><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={deadlineFilter === 'delayed'} onChange={event => { setDeadlineFilter(event.target.checked ? 'delayed' : 'all'); setPage(0); setSelectedIds([]); }} />Somente atrasadas</label> : <span />}
          <Button variant="link" size="sm" className="h-auto p-0 text-muted-foreground" onClick={() => { setSearchDraft(''); setSearch(''); setSearchMode('all'); setStatusFilter('all'); setPriorityFilter('all'); setDeadlineFilter('all'); setSelectedIds([]); setPage(0); }}>Limpar filtros</Button>
        </div>

      {activeTab === 'completed' && <p className="text-xs text-muted-foreground">As reposições concluídas e canceladas permanecem neste histórico vinculadas ao lote, inclusive enquanto houver peças pendentes.</p>}
      <div className="lf-selection-toolbar flex flex-col justify-between gap-3 rounded-lg border border-border/60 bg-secondary/15 px-3 py-2 text-xs xl:flex-row xl:items-center">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="ghost" size="sm" onClick={toggleAll} className="h-8 font-bold">
            {selectedIds.length === filteredOrders.length && filteredOrders.length
              ? <CheckSquare className="mr-2 h-4 w-4 text-primary" />
              : <Square className="mr-2 h-4 w-4" />}
            {selectedIds.length === filteredOrders.length && filteredOrders.length ? 'Desmarcar todos os visíveis' : 'Selecionar todos os visíveis'}
          </Button>
          <span className="font-semibold text-muted-foreground"><strong className="tabular-nums text-foreground">{selectedIds.length}</strong> selecionada(s)</span>
        </div>
          <div className="flex flex-wrap gap-2">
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
        <ReplacementOrderTable
          orders={filteredOrders} selectedIds={selectedIds} onToggleSelect={toggleOne}
          userPermissions={userPermissions}
          onApprove={(order) => setApproveOrderId(order.id)} onRelease={handleRelease}
          onComplete={setForceCompleteOrder}
          onCancel={(order) => { setCancelOrder(order); setCancelReason(''); }}
          onPrint={setLabelModalOrder}
          onReport={(singleOrder) => exportPdf({ singleOrder, reportType: 'individual' })}
          onHistory={() => setShowHistoryModal(true)}
        />
      )}
      </section>

      {approveOrderId && <ReplacementApproveModal open onOpenChange={(open) => !open && setApproveOrderId(null)} orderId={approveOrderId} onApproved={handleRefresh} />}
      {!isError && ordersData.count > 0 && <nav aria-label="Páginas de reposições" className="flex flex-wrap items-center justify-between gap-3 text-sm"><p className="text-muted-foreground">{page * 24 + 1}–{Math.min((page + 1) * 24, ordersData.count)} de {ordersData.count} reposições</p><div className="flex gap-2"><Button variant="outline" disabled={page === 0 || isLoading} onClick={() => setPage(value => value - 1)}>Anterior</Button><Button variant="outline" disabled={(page + 1) * 24 >= ordersData.count || isLoading} onClick={() => setPage(value => value + 1)}>Próxima</Button></div></nav>}
      {labelModalOrder && <ReplacementLabelPreviewModal open onOpenChange={(open) => !open && setLabelModalOrder(null)} order={labelModalOrder} userPermissions={userPermissions} />}
      {showBatchModal && <ReplacementBatchPrintModal open onOpenChange={setShowBatchModal} selectedOrders={selectedOrders.length ? selectedOrders : filteredOrders} userPermissions={userPermissions} />}
      {showHistoryModal && <ReplacementHistoryModal open onOpenChange={setShowHistoryModal} />}
      {showConfigModal && <LabelTemplateConfigModal open onOpenChange={setShowConfigModal} />}
      {forceCompleteOrder && <ReplacementForceCompleteModal order={forceCompleteOrder} open onOpenChange={(open) => !open && setForceCompleteOrder(null)} onSuccess={handleRefresh} />}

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

function StationDetail({ icon: Icon, title, text }) {
  return <div className="flex gap-3 border-border/60 p-4 sm:border-r sm:last:border-r-0"><Icon className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" /><div><p className="text-xs font-bold">{title}</p><p className="mt-0.5 text-xs text-muted-foreground">{text}</p></div></div>;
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

function TabButton({ active, onClick, icon: Icon, children }) {
  return <button type="button" aria-pressed={active} onClick={onClick} className={`flex items-center gap-2 rounded-lg px-4 py-2.5 ${active ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}><Icon className="h-4 w-4" />{children}</button>;
}

function OrderSkeleton() {
  return <div className="space-y-4 rounded-2xl border border-border/60 bg-card p-5"><div className="flex justify-between"><Skeleton className="h-8 w-52 rounded-xl" /><Skeleton className="h-7 w-28 rounded-xl" /></div><div className="grid gap-3 md:grid-cols-3"><Skeleton className="h-20 rounded-xl" /><Skeleton className="h-20 rounded-xl" /><Skeleton className="h-20 rounded-xl" /></div><Skeleton className="h-24 rounded-xl" /></div>;
}
