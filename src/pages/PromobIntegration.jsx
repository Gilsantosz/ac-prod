import { parseReworkCode, REWORK_KINDS } from '@/lib/pcpRework.mjs';
import { DismissibleDetails } from '@/components/ui/dismissible-details';
import { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { deletePcpImportBatch, getPendingPcpCleanupBatchIds, refreshAfterPcpBatchDeletion, resumePcpBatchCleanup } from '@/lib/pcpBatchDeletionService';
import { useAuth } from '@/lib/AuthContext';
import { usePageAccess } from '@/hooks/usePageAccess';
import { Tabs, TabsContent } from '@/components/ui/tabs';
import { ReferencePageHeader } from '@/components/design/ReferencePage';
import '@/components/promob/pcpDesignRevision.css';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { supabase } from '@/lib/supabaseClient';
import { downloadBlob } from '@/lib/reportBranding';
import {
  Upload, Plug, History, FileText, Database, Shield, Settings, Download, Search,
  RefreshCw, Trash2, Check, Lock, Cloud, ImagePlus, Eye, Filter, ArrowUpDown, ChevronLeft, ChevronRight, LayoutGrid, MoreVertical, CheckCircle2, CircleAlert, Clock, ScanSearch
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

// ─── Sub-componentes ──────────────────────────────────────────
import AdminBatchCompletionControl from '@/components/pcp/AdminBatchCompletionControl';
import PcpImportTab from '@/components/promob/PcpImportTab';
import PcpHistoryImageStatus from '@/components/promob/PcpHistoryImageStatus';
import OriginalPcpDrawingThumbnail from '@/components/promob/OriginalPcpDrawingThumbnail';
import '@/styles/block2-history-search.css';
import { pcpImageHistoryQueryOptions } from '@/lib/pcpImageHistoryQuery';
import { loadPcpImportForResume, PCP_RESUMABLE_STATUSES } from '@/lib/pcpImportResume';
import ApiConfigTab from '@/components/promob/ApiConfigTab';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { pcpConsultationHref } from '@/lib/orderConsultationLifecycle.mjs';
import { postgrestSearchTerm } from '@/lib/postgrestSearchTerm';
import { batchCustomerLabel, fetchBatchCustomers } from '@/lib/pcpBatchCustomers';

const PcpHistoryLoadUploadDialog = lazy(() => import('@/components/promob/PcpHistoryLoadUploadDialog'));
import { getPcpLoadSummary, pcpLotProductionState } from '@/lib/pcpOrderLoadService';
const PcpHistoryImageUploadDialog = lazy(() => import('@/components/promob/PcpHistoryImageUploadDialog'));
const PcpDrawingAuditPanel = lazy(() => import('@/components/promob/PcpDrawingAuditPanel'));
const PCP_IMAGE_IMPORT_STATUSES = new Set(['processed', 'completed', 'imported']);
const needsHistoryImages = (batch, summary, unavailable) => PCP_IMAGE_IMPORT_STATUSES.has(batch.status)
  && Number(batch.total_parts) > 0 && (unavailable || !summary
    || Number(summary.missing_images) > 0 || Number(summary.saved_images) === 0);

export default function PromobIntegration({ historyOnly = false }) {
  const { canEdit } = usePageAccess('/pcp');
  const { canView: canConsult } = usePageAccess('/consulta-pedidos');
  const { user } = useAuth();
  const workspace = useSectorWorkspace();
  const queryClient = useQueryClient();
  const isAdmin = user?.role === 'admin';
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab') || (historyOnly ? 'history' : null);
  const allowedTabs = canEdit ? ['import', 'history', ...(isAdmin ? ['drawings'] : [])] : ['history'];
  const activeTab = allowedTabs.includes(requestedTab) ? requestedTab : canEdit ? 'import' : 'history';
  useEffect(() => {
    if (!requestedTab || requestedTab === activeTab) return;
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      if (activeTab === 'import') next.delete('tab'); else next.set('tab', activeTab);
      ['importId', 'planId', 'revisionId', 'orderPage'].forEach(key => next.delete(key));
      return next;
    }, { replace: true });
  }, [requestedTab, activeTab, setSearchParams]);
  const [preselectedPcpFile, setPreselectedPcpFile] = useState(null);
  const [preselectedPcpImport, setPreselectedPcpImport] = useState(null);
  const [preparingResume, setPreparingResume] = useState(null);
  const [imageUploadTarget, setImageUploadTarget] = useState(null);
  const [loadUploadTarget, setLoadUploadTarget] = useState(null);
  const imageUploadIdentity = JSON.stringify([user?.id, user?.permission_version, user?.active,
    canEdit, workspace?.context?.id, workspace?.context?.generation, workspace?.context?.accountId]);
  const currentImageUploadIdentity = useRef(imageUploadIdentity);
  currentImageUploadIdentity.current = imageUploadIdentity;
  const canUploadHistoryImages = canEdit && Boolean(user?.id) && user.active !== false
    && Boolean(workspace?.context?.id) && (!workspace.context.accountId || workspace.context.accountId === user.id);
  useEffect(() => { setImageUploadTarget(null); setLoadUploadTarget(null); }, [imageUploadIdentity, activeTab]);
  
  // Estados para o Histórico de Importações
  const [batches, setBatches] = useState([]);
  const [batchCustomers, setBatchCustomers] = useState({});
  const [batchesIdentity, setBatchesIdentity] = useState(null);
  const [batchesCount, setBatchesCount] = useState(0);
  const [batchPage, setBatchPage] = useState(0);
  const [batchSearch, setBatchSearch] = useState(() => searchParams.get('historySearch') || '');
  const [batchStatusFilter, setBatchStatusFilter] = useState('');
  const [batchPeriod, setBatchPeriod] = useState('');
  const [historyPageSize, setHistoryPageSize] = useState(8);
  const [historySort, setHistorySort] = useState({ field: 'created_at', ascending: false });
  const batchRequest = useRef(0);
  const [batchLoadError, setBatchLoadError] = useState('');
  const [loadingBatches, setLoadingBatches] = useState(false);
  const visibleBatches = batchesIdentity === imageUploadIdentity ? batches : [];
  const imageTargetBatch = imageUploadTarget?.identity === imageUploadIdentity
    ? visibleBatches.find(batch => batch.id === imageUploadTarget.batch.id && PCP_IMAGE_IMPORT_STATUSES.has(batch.status)) : null;
  const loadTargetBatch = loadUploadTarget?.identity === imageUploadIdentity
    ? visibleBatches.find(batch => batch.id === loadUploadTarget.id && PCP_IMAGE_IMPORT_STATUSES.has(batch.status)) : null;
  const imageHistory = useQuery(pcpImageHistoryQueryOptions({
    active: activeTab === 'history', user, context: workspace?.context, batches: visibleBatches,
  }));
  const imagesByBatch = new Map((imageHistory.data || []).map(item => [item.batch_id, item]));
  // Quantos pedidos de cada lote visível já têm carga vinculada: o botão mostra que a carga foi carregada.
  const loadBatchIds = visibleBatches.filter(batch => batch.general_lot_code && PCP_IMAGE_IMPORT_STATUSES.has(batch.status)).map(batch => batch.id);
  const loadSummary = useQuery({
    queryKey: ['pcp-load-summary', imageUploadIdentity, workspace?.context?.id, loadBatchIds],
    queryFn: ({ signal }) => getPcpLoadSummary(loadBatchIds, signal),
    enabled: activeTab === 'history' && canUploadHistoryImages && loadBatchIds.length > 0,
    staleTime: 30000, retry: false,
  });

  // Estados para Exclusão de Lotes de Importação
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [batchToDelete, setBatchToDelete] = useState(null);
  const [deletePassword, setDeletePassword] = useState('');
  const [isDeletingBatch, setIsDeletingBatch] = useState(false);
  const [pendingCleanupIds, setPendingCleanupIds] = useState([]);
  const [cleanupBusy, setCleanupBusy] = useState(null);
  const deleteLock = useRef(false);
  const deleteMounted = useRef(true);
  const deleteIdentity = `${user?.id}:${user?.permission_version}:${workspace?.context?.id}:${workspace?.context?.generation}`;
  const pendingCleanupIdentity = useRef(deleteIdentity);
  const visiblePendingCleanupIds = pendingCleanupIdentity.current === deleteIdentity ? pendingCleanupIds : [];
  const currentDeleteIdentity = useRef(deleteIdentity);
  currentDeleteIdentity.current = deleteIdentity;
  useEffect(() => {
    deleteMounted.current = true;
    return () => { deleteMounted.current = false; };
  }, []);
  useEffect(() => {
    pendingCleanupIdentity.current = deleteIdentity;
    setPendingCleanupIds(canEdit && ['admin', 'manager'].includes(user?.role)
      ? getPendingPcpCleanupBatchIds({ userId: user?.id, sectorId: workspace?.context?.id }) : []);
  }, [canEdit, deleteIdentity, user?.id, user?.role, workspace?.context?.id]);

  // Estados para as Ordens de Produção Geradas
  const [orders, setOrders] = useState([]);
  const [ordersCount, setOrdersCount] = useState(0);
  const [orderPage, setOrderPage] = useState(0);
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('');
  const [loadingOrders, setLoadingOrders] = useState(false);

  // Estados para os Logs de Importação
  const [pcpLogs, setPcpLogs] = useState([]);
  const [logsCount, setLogsCount] = useState(0);
  const [logPage, setLogPage] = useState(0);
  const [logSeverityFilter, setLogSeverityFilter] = useState('');
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Estados para Backups e Retenção
  const [backups, setBackups] = useState([]);
  const [backupsCount, setBackupsCount] = useState(0);
  const [backupPage, setBackupPage] = useState(0);
  const [loadingBackups, setLoadingBackups] = useState(false);
  const [verifyingIntegrity, setVerifyingIntegrity] = useState({});

  // Estados para Configurações de Integração
  const [integrationSettings, setIntegrationSettings] = useState([]);
  const [loadingSettings, setLoadingSettings] = useState(false);

  const PAGE_SIZE = 10;
  const handleTabChange = (value) => {
    if (!allowedTabs.includes(value)) return;
    setSearchParams(previous => { const next = new URLSearchParams(previous); if (value === 'import' && !historyOnly) next.delete('tab'); else next.set('tab', value); return next; }, { replace: true });
  };

  // ─── Efeitos de carregamento de dados e Realtime ────────────────
  useEffect(() => {
    if (activeTab === 'history') fetchBatches();
    if (activeTab === 'orders') fetchOrders();
    if (activeTab === 'logs') fetchPcpLogs();
    if (activeTab === 'backup') fetchBackups();
    if (activeTab === 'settings') fetchSettings();
  }, [activeTab, batchPage, batchSearch, batchStatusFilter, batchPeriod, historyPageSize, historySort, orderPage, orderSearch, orderStatusFilter, logPage, logSeverityFilter, backupPage, imageUploadIdentity]);

  // Atualiza o histórico em tempo real somente enquanto ele estiver aberto.
  useEffect(() => {
    if (activeTab !== 'history') return;
    const channel = supabase
      .channel('realtime-pcp-dashboard')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'promob_import_batches' }, () => {
        fetchBatches();
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [activeTab, imageUploadIdentity]);

  // ─── 1. Histórico de Importações ────────────────────────────────
  const fetchBatches = async ({ strict = false } = {}) => {
    const identity = imageUploadIdentity;
    const requestId = ++batchRequest.current;
    setLoadingBatches(true);
    setBatchLoadError('');
    try {
      let query = supabase
        .from('promob_import_batches')
        .select('*', { count: 'exact' })
        .order(historySort.field, { ascending: historySort.ascending })
        .order('id', { ascending: false })
        .range(batchPage * historyPageSize, (batchPage + 1) * historyPageSize - 1);

      if (batchPeriod) {
        const since = new Date(); since.setDate(since.getDate() - Number(batchPeriod));
        query = query.gte('created_at', since.toISOString());
      }

      if (batchStatusFilter) {
        query = query.eq('status', batchStatusFilter);
      }
      const batchTerm = postgrestSearchTerm(batchSearch);
      if (batchTerm) {
        query = query.or(`file_name.ilike.%${batchTerm}%,customer_name.ilike.%${batchTerm}%,order_code.ilike.%${batchTerm}%,general_lot_code.ilike.%${batchTerm}%`);
      }

      const { data, count, error } = await query;
      if (!deleteMounted.current || currentImageUploadIdentity.current !== identity || batchRequest.current !== requestId) return;
      if (error) throw error;
      setBatches(data || []);
      // O rótulo "Múltiplos clientes" é conferido nos pedidos do lote, sem segurar a lista.
      void fetchBatchCustomers(data || []).then((customers) => {
        if (deleteMounted.current && batchRequest.current === requestId) setBatchCustomers(customers);
      });
      setBatchesIdentity(identity);
      setBatchesCount(count || 0);
      const lastPage = Math.max(0, Math.ceil((count || 0) / historyPageSize) - 1);
      if (batchPage > lastPage) setBatchPage(lastPage);
      return { rows: data || [], count: count || 0 };
    } catch (err) {
      if (!deleteMounted.current || currentImageUploadIdentity.current !== identity || batchRequest.current !== requestId) return;
      if (strict) throw err;
      setBatchLoadError(err.message || 'Consulta indisponível');
      toast.error(`Erro ao carregar histórico: ${err.message}`);
    } finally {
      if (deleteMounted.current && currentImageUploadIdentity.current === identity && batchRequest.current === requestId) setLoadingBatches(false);
    }
  };

  const resolveOriginalFilePath = async ({ storagePath, batchId }) => {
    if (storagePath) {
      return { storagePath };
    }

    if (!batchId) {
      return { storagePath: null };
    }

    const { data, error } = await supabase
      .from('backup_files')
      .select('storage_path, file_name')
      .eq('import_batch_id', batchId)
      .eq('status', 'available')
      .order('generated_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw error;
    }

    return {
      storagePath: data?.storage_path || null,
      fileName: data?.file_name || null,
    };
  };

  const downloadOriginalFile = async ({ storagePath, fileName, batchId }) => {
    let resolved;
    try {
      resolved = await resolveOriginalFilePath({ storagePath, batchId });
    } catch (err) {
      toast.error(`Falha ao localizar arquivo arquivado: ${err.message}`);
      return;
    }

    const finalPath = resolved.storagePath;
    const finalName = fileName || resolved.fileName || 'arquivo-original';

    if (!finalPath) {
      toast.error('Arquivo original não foi arquivado nesta importação. Reimporte o arquivo para habilitar o download.');
      return;
    }

    try {
      const { data, error } = await supabase.storage
        .from('productive-backups')
        .download(finalPath);
      
      if (error) throw error;

      downloadBlob(data, finalName);
      toast.success('Arquivo baixado com sucesso!');
    } catch (err) {
      toast.error(`Falha ao baixar arquivo: ${err.message}`);
    }
  };

  const requestBatchDelete = (batch) => {
    if (deleteLock.current) return;
    const isAuthorized = canEdit && (user?.role === 'admin' || user?.role === 'manager');
    if (!isAuthorized) {
      toast.error('Apenas usuários com perfil de Administrador ou Gestor podem excluir importações.');
      return;
    }
    setBatchToDelete(batch);
    setDeletePassword('');
    setIsDeleteModalOpen(true);
  };

  const prepareImportResume = async (batch) => {
    if (!canEdit || preparingResume) return;
    const identity = deleteIdentity;
    const assertCurrent = () => {
      if (!deleteMounted.current || currentDeleteIdentity.current !== identity) throw new Error('A conta ou o setor mudou. Selecione novamente a importação no Histórico.');
    };
    setPreparingResume(batch.id);
    try {
      const resumed = await loadPcpImportForResume(supabase, batch.id, {
        accountId: user?.id, sectorId: workspace?.context?.id, generation: workspace?.context?.generation,
      }, assertCurrent);
      assertCurrent();
      setPreselectedPcpImport(resumed.import);
      setPreselectedPcpFile(resumed.file);
      handleTabChange('import');
    } catch (error) {
      if (deleteMounted.current && currentDeleteIdentity.current === identity) toast.error(`Não foi possível preparar a retomada: ${error.message}`);
    } finally { if (deleteMounted.current) setPreparingResume(null); }
  };

  const confirmBatchDelete = async (e) => {
    e.preventDefault();
    if (deleteLock.current) return;
    if (!canEdit || !['admin', 'manager'].includes(user?.role)) {
      toast.error('A exclusão do PCP não está autorizada.'); return;
    }
    if (!batchToDelete) return;
    if (!deletePassword) {
      toast.error('Por favor, digite sua senha para confirmar.'); return;
    }
    const identity = deleteIdentity;
    const scope = { userId: user?.id, sectorId: workspace?.context?.id, sectorGeneration: workspace?.context?.generation };
    deleteLock.current = true;
    setIsDeletingBatch(true);
    try {
      const { data: authentication, error: authErr } = await supabase.auth.signInWithPassword({
        email: user.email, password: deletePassword,
      });
      if (authErr || authentication?.user?.id !== user.id) throw new Error('Não foi possível confirmar sua senha e identidade. Ação negada.');
      if (!deleteMounted.current || currentDeleteIdentity.current !== identity) return;
      setDeletePassword('');
      const result = await deletePcpImportBatch(batchToDelete.id, scope);
      if (!deleteMounted.current || currentDeleteIdentity.current !== identity) return;
      setPendingCleanupIds(getPendingPcpCleanupBatchIds(scope));
      setIsDeleteModalOpen(false); setBatchToDelete(null);
      // The committed operation is complete. Analytics refresh independently
      // so an unrelated dashboard timeout cannot hold this task or the next one.
      void Promise.resolve().then(() => refreshAfterPcpBatchDeletion(queryClient)).then(refreshed => {
        if (!refreshed && deleteMounted.current && currentDeleteIdentity.current === identity) toast.warning('A operação foi concluída. Alguns indicadores precisam ser atualizados novamente.');
      }).catch(() => {
        if (deleteMounted.current && currentDeleteIdentity.current === identity) toast.warning('A operação foi concluída. Use Atualizar para conferir os indicadores.');
      });
      let historyRefreshed = true;
      try { await fetchBatches({ strict: true }); }
      catch { historyRefreshed = false; }
      if (!deleteMounted.current || currentDeleteIdentity.current !== identity) return;
      if (result.verified) {
        toast.success(result.mode === 'cancelled_preserving_history'
          ? 'Importação cancelada. As coletas, o histórico produtivo e os arquivos originais foram preservados.'
          : result.had_production
            ? 'Importação excluída do banco, com lotes, peças, bipagens, apontamentos e demais dados vinculados.'
            : 'Importação e dados vinculados foram excluídos.');
      }
      if (result.warnings.length) toast.warning(result.warnings.join(' '));
      if (!historyRefreshed) toast.warning('A operação foi respondida pelo servidor, mas o histórico não foi atualizado por completo. Use Atualizar histórico para conferir o estado salvo.');
    } catch (err) {
      if (deleteMounted.current && currentDeleteIdentity.current === identity) toast.error(`Falha ao excluir importação: ${err.message}`);
    } finally {
      deleteLock.current = false;
      if (deleteMounted.current) { setIsDeletingBatch(false); setDeletePassword(''); }
    }
  };

  const resumeCleanup = async (batchId) => {
    if (deleteLock.current || !canEdit || !['admin', 'manager'].includes(user?.role)) return;
    const identity = deleteIdentity;
    const scope = { userId: user?.id, sectorId: workspace?.context?.id, sectorGeneration: workspace?.context?.generation };
    deleteLock.current = true;
    setCleanupBusy(batchId);
    try {
      const result = await resumePcpBatchCleanup(batchId, scope);
      if (!deleteMounted.current || currentDeleteIdentity.current !== identity) return;
      setPendingCleanupIds(getPendingPcpCleanupBatchIds(scope));
      if (result.verified && !result.storage.pending && !getPendingPcpCleanupBatchIds(scope).includes(batchId)) toast.success('Limpeza de arquivos da importação já excluída concluída.');
      if (result.warnings.length) toast.warning(result.warnings.join(' '));
      if (!result.verified) toast.warning('Não foi possível conferir o recibo da importação já excluída. Nenhum arquivo adicional foi removido.');
    } catch (err) {
      if (deleteMounted.current && currentDeleteIdentity.current === identity) toast.error(`Não foi possível concluir a limpeza: ${err.message}`);
    } finally {
      deleteLock.current = false;
      if (deleteMounted.current) setCleanupBusy(null);
    }
  };

  // ─── 2. Ordens de Produção ──────────────────────────────────────
  const fetchOrders = async () => {
    setLoadingOrders(true);
    try {
      let query = supabase
        .from('production_orders')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(orderPage * PAGE_SIZE, (orderPage + 1) * PAGE_SIZE - 1);

      if (orderStatusFilter) {
        query = query.eq('status', orderStatusFilter);
      }
      const orderTerm = postgrestSearchTerm(orderSearch);
      if (orderTerm) {
        query = query.or(`order_code.ilike.%${orderTerm}%,customer_name.ilike.%${orderTerm}%,promob_project_name.ilike.%${orderTerm}%`);
      }

      const { data, count, error } = await query;
      if (error) throw error;
      setOrders(data || []);
      setOrdersCount(count || 0);
    } catch (err) {
      toast.error(`Erro ao carregar ordens: ${err.message}`);
    } finally {
      setLoadingOrders(false);
    }
  };

  // ─── 3. Logs do PCP ─────────────────────────────────────────────
  const fetchPcpLogs = async () => {
    setLoadingLogs(true);
    try {
      let query = supabase
        .from('pcp_import_logs')
        .select('*, promob_import_batches(file_name)')
        .order('created_at', { ascending: false })
        .range(logPage * PAGE_SIZE, (logPage + 1) * PAGE_SIZE - 1);

      if (logSeverityFilter) {
        query = query.eq('severity', logSeverityFilter);
      }

      const { data, count, error } = await query;
      if (error) throw error;
      setPcpLogs(data || []);
      setLogsCount(count || 0);
    } catch (err) {
      toast.error(`Erro ao carregar logs: ${err.message}`);
    } finally {
      setLoadingLogs(false);
    }
  };

  // ─── 4. Backups e Retenção ──────────────────────────────────────
  const fetchBackups = async () => {
    setLoadingBackups(true);
    try {
      const { data, count, error } = await supabase
        .from('backup_files')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(backupPage * PAGE_SIZE, (backupPage + 1) * PAGE_SIZE - 1);

      if (error) throw error;
      setBackups(data || []);
      setBackupsCount(count || 0);
    } catch (err) {
      toast.error(`Erro ao carregar backups: ${err.message}`);
    } finally {
      setLoadingBackups(false);
    }
  };

  const verifyIntegrityAction = async (backupId, storagePath) => {
    setVerifyingIntegrity(prev => ({ ...prev, [backupId]: true }));
    try {
      // Tenta fazer um download parcial (head) ou checar a existência do arquivo no Storage
      const { error } = await supabase.storage
        .from('productive-backups')
        .download(storagePath, { transform: { width: 1 } }); // apenas cabeçalho de existência

      if (error) {
        // Se der erro de transform mas baixar o arquivo, significa que ele existe
        if (error.message.includes('transform')) {
          toast.success('Integridade verificada: Arquivo disponível.');
          return;
        }
        throw error;
      }
      toast.success('Integridade verificada: Arquivo disponível.');
    } catch (err) {
      toast.error(`Erro de integridade do storage: ${err.message}`);
    } finally {
      setVerifyingIntegrity(prev => ({ ...prev, [backupId]: false }));
    }
  };

  const deleteExpiredBackups = async () => {
    if (!canEdit) { toast.error('A edição do PCP não está autorizada.'); return; }
    const confirm = window.confirm('Deseja realmente excluir todos os arquivos com retenção expirada?');
    if (!confirm) return;

    try {
      // Busca arquivos expirados
      const { data: expiredFiles, error: fetchErr } = await supabase
        .from('backup_files')
        .select('id, storage_path')
        .lt('expires_at', new Date().toISOString())
        .eq('status', 'available');

      if (fetchErr) throw fetchErr;

      if (!expiredFiles || expiredFiles.length === 0) {
        toast.info('Nenhum arquivo de backup expirado encontrado.');
        return;
      }

      // Exclui arquivos do storage e atualiza status no banco
      let successCount = 0;
      for (const file of expiredFiles) {
        const { error: storageErr } = await supabase.storage
          .from('productive-backups')
          .remove([file.storage_path]);
        
        if (!storageErr) {
          await supabase
            .from('backup_files')
            .update({ status: 'expired' })
            .eq('id', file.id);
          successCount++;
        }
      }

      toast.success(`${successCount} arquivos de backup expirados foram arquivados/removidos.`);
      fetchBackups();
    } catch (err) {
      toast.error(`Erro ao remover backups: ${err.message}`);
    }
  };

  // ─── 5. Configurações de Integração ────────────────────────────
  const fetchSettings = async () => {
    setLoadingSettings(true);
    try {
      const { data, error } = await supabase
        .from('pcp_integration_settings')
        .select('*')
        .order('created_at', { ascending: true });

      if (error) throw error;
      setIntegrationSettings(data || []);
    } catch (err) {
      toast.error(`Erro ao carregar configurações: ${err.message}`);
    } finally {
      setLoadingSettings(false);
    }
  };

  const toggleSettingEnabled = async (id, currentVal, type) => {
    if (!isAdmin) {
      toast.error('Apenas administradores podem alterar configurações de integração.');
      return;
    }
    try {
      // Usa .select() para detectar quando RLS bloqueia silenciosamente (0 linhas)
      const { data: updated, error } = await supabase
        .from('pcp_integration_settings')
        .update({ enabled: !currentVal })
        .eq('id', id)
        .select('id, enabled')
        .single();

      if (error) throw error;
      if (!updated) throw new Error('Sem permissão para alterar esta configuração.');

      const typeLabel = type.replace(/_/g, ' ').toUpperCase();
      if (!currentVal) {
        toast.success(`Integração via ${typeLabel} ativada.`);
        if (type !== 'manual_upload') {
          toast.info(
            `Integração via ${typeLabel} ativada. Sincronizações automáticas serão implementadas na Fase 2.`,
            { duration: 5000 }
          );
        }
      } else {
        toast.success(`Integração via ${typeLabel} desativada.`);
      }
      // Atualiza estado local imediatamente (feedback instantâneo)
      setIntegrationSettings(prev =>
        prev.map(s => s.id === id ? { ...s, enabled: !currentVal } : s)
      );
    } catch (err) {
      const isRlsBlock = err.code === 'PGRST116' || err.message?.includes('single') || err.message?.includes('no rows');
      const message = isRlsBlock
        ? 'Acesso negado: apenas administradores podem alterar configurações de integração (bloqueado por RLS).'
        : err.message;
      toast.error(`Erro ao atualizar configuração: ${message}`);
    }
  };

  // Badge helpers
  const getBatchStatusBadge = (status) => {
    const styles = {
      pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-950/30 dark:text-yellow-400',
      parsed: 'bg-blue-100 text-blue-800 dark:bg-blue-950/30 dark:text-blue-400',
      processed: 'bg-green-100 text-green-800 dark:bg-green-950/30 dark:text-green-400',
      completed: 'bg-green-100 text-green-800 dark:bg-green-950/30 dark:text-green-400',
      imported: 'bg-green-100 text-green-800 dark:bg-green-950/30 dark:text-green-400',
      error: 'bg-red-100 text-red-800 dark:bg-red-950/30 dark:text-red-400',
      duplicated: 'bg-amber-100 text-amber-800 dark:bg-amber-950/30 dark:text-amber-400',
      validated_success: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-400',
      validated_warnings: 'bg-orange-100 text-orange-800 dark:bg-orange-950/30 dark:text-orange-400',
      failed_validation: 'bg-red-100 text-red-800 dark:bg-red-950/30 dark:text-red-400',
      cancelled: 'bg-gray-100 text-gray-800 dark:bg-gray-950/30 dark:text-gray-400'
    };
    return styles[status] || styles.pending;
  };

  const getOrderStatusBadge = (status) => {
    const styles = {
      imported: 'bg-blue-100 text-blue-800 dark:bg-blue-950/30 dark:text-blue-400',
      released: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-400',
      in_production: 'bg-orange-100 text-orange-800 dark:bg-orange-950/30 dark:text-orange-400',
      blocked: 'bg-red-100 text-red-800 dark:bg-red-950/30 dark:text-red-400',
      completed: 'bg-green-100 text-green-800 dark:bg-green-950/30 dark:text-green-400',
      cancelled: 'bg-gray-100 text-gray-800 dark:bg-gray-950/30 dark:text-gray-400'
    };
    return styles[status] || styles.imported;
  };

  const getLogSeverityBadge = (severity) => {
    const styles = {
      info: 'bg-blue-100 text-blue-800 dark:bg-blue-950/20 dark:text-blue-400',
      warning: 'bg-amber-100 text-amber-800 dark:bg-amber-950/20 dark:text-amber-400',
      error: 'bg-red-100 text-red-800 dark:bg-red-950/20 dark:text-red-400',
      critical: 'bg-purple-100 text-purple-800 dark:bg-purple-950/20 dark:text-purple-400'
    };
    return styles[severity] || styles.info;
  };

  return (
    <div className={cn("lf-reference-page lf-pcp-page", activeTab === 'history' && "lf-block2-pcp-history")}>
      <ReferencePageHeader
        title={activeTab === 'history' ? 'Histórico de importações' : 'PCP / Retaguarda'}
        eyebrow={activeTab === 'history' ? 'PCP / Retaguarda' : 'Planejamento da produção'}
        description={activeTab === 'history' ? undefined : 'Importe arquivos e consulte o histórico dos lotes'}
        icon={activeTab === 'history' ? LayoutGrid : Plug}
        filters={activeTab === 'history' && <><select aria-label="Período das importações" value={batchPeriod} onChange={event => { setBatchPeriod(event.target.value); setBatchPage(0); }}><option value="">Todo o período</option><option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option><option value="90">Últimos 90 dias</option><option value="365">Último ano</option></select><select aria-label="Turno das importações" disabled title="O arquivo de importação não possui turno vinculado"><option>Todos os turnos</option></select></>}
      />
      <nav aria-label="Seções do PCP" className="pcp-section-tabs">
        {[
          ['import', Upload, 'Importar arquivos', 'Planos de corte'],
          ['history', History, 'Histórico', 'Originais e origem'],
          ['drawings', ScanSearch, 'Conferir desenhos', 'Leitor do 3D'],
        ].filter(([tab]) => allowedTabs.includes(tab)).map(([tab, Icon, label, description]) => (
          <button key={tab} type="button" aria-current={activeTab === tab ? 'page' : undefined}
            onClick={() => handleTabChange(tab)}
            className={cn('pcp-section-tab', activeTab === tab && 'pcp-section-tab-active')}>
            <Icon className="size-4" aria-hidden="true" /><span><strong>{label}</strong><small>{description}</small></span>
          </button>
        ))}
      </nav>

      <Tabs defaultValue="import" value={activeTab} onValueChange={handleTabChange} className="space-y-6">

        {/* ── 1. Entrada / Importação do PCP ─────────────────────────── */}
        <TabsContent value="import" className="space-y-6 outline-none">
          {canEdit && <PcpImportTab preselectedFile={preselectedPcpFile} preselectedImport={preselectedPcpImport} clearPreselected={() => { setPreselectedPcpFile(null); setPreselectedPcpImport(null); }} />}
          <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div><h3 className="text-sm font-semibold">Já importou o arquivo?</h3><p className="mt-1 text-xs text-muted-foreground">Consulte os lotes e os arquivos originais no Histórico.</p></div>
            <Button variant="outline" onClick={() => handleTabChange('history')}><History className="mr-2 h-4 w-4" />Abrir Histórico</Button>
          </Card>
        </TabsContent>

        {/* ── 2. Histórico de Importações ────────────────────────── */}
        <TabsContent value="history" className="pcp-history-panel space-y-5 outline-none">
          <div className="lf-pcp-history-utility"><Button variant="outline" size="sm" disabled={loadingBatches || imageHistory.isFetching} onClick={() => { fetchBatches(); imageHistory.refetch({ cancelRefetch: false }); }}><RefreshCw className="mr-2 h-4 w-4" />Atualizar histórico</Button>{canEdit && <Button variant="outline" size="sm" onClick={() => handleTabChange('import')}><Upload className="mr-2 h-4 w-4" />Importar arquivos</Button>}</div>
          {batchLoadError && <p role="alert" className="text-sm text-destructive">Não foi possível consultar o histórico. {batchLoadError}</p>}
          {imageHistory.error && <p role="alert" className="text-xs text-red-600">Não foi possível consultar as imagens dos lotes. Use Atualizar histórico para tentar novamente.</p>}
          {canEdit && ['admin', 'manager'].includes(user?.role) && visiblePendingCleanupIds.length > 0 && <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3" aria-label="Limpezas de arquivos pendentes">
            <div><h3 className="text-sm font-semibold">Arquivos de importações já excluídas aguardam limpeza</h3><p className="mt-1 text-xs text-muted-foreground">A baixa no banco já foi concluída. Cada tentativa confere o recibo autorizado do servidor e remove somente os arquivos ainda pendentes. Não exclui uma importação ativa.</p></div>
            {visiblePendingCleanupIds.slice(0, 10).map(batchId => <div key={batchId} className="flex flex-wrap items-center justify-between gap-2 text-xs"><span className="break-all font-mono">{batchId}</span><Button size="sm" variant="outline" disabled={Boolean(cleanupBusy) || isDeletingBatch} onClick={() => resumeCleanup(batchId)}>{cleanupBusy === batchId ? <><RefreshCw className="mr-2 h-3.5 w-3.5 animate-spin" />Concluindo limpeza…</> : 'Tentar concluir limpeza'}</Button></div>)}
            {visiblePendingCleanupIds.length > 10 && <p className="text-xs text-muted-foreground">Exibindo 10 de {visiblePendingCleanupIds.length} pendências. As próximas aparecerão após concluir estas.</p>}
          </div>}
          <div className="lf-pcp-history-filters">
            <div className="lf-pcp-history-search"><Search aria-hidden="true" /><Input aria-label="Buscar importações" value={batchSearch} onChange={event => { setBatchSearch(event.target.value); setBatchPage(0); }} placeholder="Buscar por lote, arquivo, cliente ou pedido..." /></div>
            <select aria-label="Status das importações" value={batchStatusFilter} onChange={event => { setBatchStatusFilter(event.target.value); setBatchPage(0); }}><option value="">Todos os status</option>{[['pending','Pendente'],['parsed','Lido (parsed)'],['processed','Processado'],['completed','Concluído'],['imported','Importado'],['validated_success','Validado'],['validated_warnings','Com pendências'],['failed_validation','Falha na validação'],['duplicated','Duplicado'],['error','Erro'],['cancelled','Cancelado']].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select>
            <Button variant="outline" onClick={() => { setBatchSearch(''); setBatchStatusFilter(''); setBatchPeriod(''); setBatchPage(0); }}><Filter aria-hidden="true" />Limpar filtros</Button>
          </div>

          <Card className="border border-border/60 overflow-hidden shadow-sm">
            {/* relative: os textos só para leitor de tela (sr-only) ficam presos à rolagem da tabela e não empurram a página para o lado no celular. */}
            <div className="relative overflow-x-auto">
              {loadingBatches ? (
                <div className="flex items-center justify-center gap-3 py-16 text-muted-foreground">
                  <RefreshCw className="w-5 h-5 animate-spin" /> Carregando histórico...
                </div>
              ) : visibleBatches.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground space-y-2">
                  <History className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p>Nenhum registro encontrado</p>
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-secondary/30 border-b border-border/60">
                    <tr>
                      {[['Data/Hora','created_at'],['Arquivo','file_name'],['Lote','general_lot_code'],['Cliente/Projeto','customer_name'],['Pedido','order_code'],['Peças','total_parts'],['Status do arquivo','status'],['Imagens do lote',null],['Retenção (12 meses)','retention_until'],['Ações',null]].map(([label,field]) => <th key={label} scope="col" aria-sort={historySort.field === field ? historySort.ascending ? 'ascending' : 'descending' : undefined}>{field ? <button type="button" aria-label={`Ordenar por ${label}`} onClick={() => { setHistorySort(current => ({field,ascending:current.field === field ? !current.ascending : true})); setBatchPage(0); }}>{label}<ArrowUpDown aria-hidden="true" /></button> : label}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {visibleBatches.map(batch => (
                      <tr key={batch.id} className="hover:bg-secondary/20 transition-colors">
                        <td className="px-4 py-3 whitespace-nowrap text-xs text-muted-foreground">
                          <span>{new Date(batch.created_at).toLocaleDateString('pt-BR')}</span><span className="lf-pcp-history-time">{new Date(batch.created_at).toLocaleTimeString('pt-BR', {hour:'2-digit',minute:'2-digit'})}</span>
                        </td>
                        <td className="px-4 py-3 max-w-[180px] truncate">
                          <p className="font-semibold text-foreground text-xs">{batch.file_name || 'Sem nome'}</p>
                          {Number.isFinite(Number(batch.file_size)) && <span className="sr-only">{(batch.file_size / 1024).toFixed(1)} KB</span>}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-xs font-mono font-bold">
                          {batch.general_lot_code ? (() => {
                            const state = pcpLotProductionState(batch);
                            return <span className="lf-pcp-lot" data-lot-state={state?.key || 'none'}>
                              <strong>{batch.general_lot_code}</strong>
                              {parseReworkCode(batch.general_lot_code) && <span className="pcp-rework-badge" data-kind={parseReworkCode(batch.general_lot_code).kind}>{REWORK_KINDS[parseReworkCode(batch.general_lot_code).kind].short}</span>}
                              {state && <small><i aria-hidden="true" />{state.label}{state.key === 'running' && state.progress != null ? ` · ${state.progress}%` : ''}</small>}
                            </span>;
                          })() : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <p className="text-foreground font-medium" title={batchCustomerLabel(batch, batchCustomers).title}>{batchCustomerLabel(batch, batchCustomers).label}</p>
                          <p className="text-muted-foreground text-[10px]">{batch.promob_project_name || '—'}</p>
                        </td>
                        <td className="px-4 py-3 text-xs font-medium text-foreground">
                          {batch.order_code || '—'}
                        </td>
                        <td className="px-4 py-3 text-xs text-foreground font-semibold">
                          {batch.total_parts != null && Number.isFinite(Number(batch.total_parts)) ? Number(batch.total_parts).toLocaleString('pt-BR') : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <Badge data-import-status={batch.status} variant="outline" className={cn('text-[10px] py-0.5 px-2 font-medium', getBatchStatusBadge(batch.status))}>
                            {['processed','completed','imported','validated_success'].includes(batch.status) ? <CheckCircle2 aria-hidden="true" /> : ['error','failed_validation','validated_warnings','duplicated'].includes(batch.status) ? <CircleAlert aria-hidden="true" /> : <Clock aria-hidden="true" />}{({pending:'Pendente',parsed:'Lido',processed:'Importado',completed:'Concluído',imported:'Importado',validated_success:'Validado',validated_warnings:'Com pendências',failed_validation:'Falha na validação',duplicated:'Duplicado',error:'Erro na importação',cancelled:'Cancelado'})[batch.status] || batch.status || 'Não informado'}
                          </Badge>
                          {(batch.production_archived === true || batch.production_closed_at) && <Badge variant="outline" className="ml-1 text-[10px]">{batch.production_closed_at ? 'Produção encerrada' : 'Produção concluída'}</Badge>}
                          {Number(batch.documented_missing_parts) > 0 && !batch.production_closed_at && <Badge variant="outline" className="ml-1 border-amber-500/30 text-[10px] text-amber-700 dark:text-amber-300">{Number(batch.documented_missing_parts).toLocaleString('pt-BR')} faltante(s) no CSV</Badge>}
                        </td>
                        <td className="px-4 py-3 text-[10px] text-muted-foreground">
                          <DismissibleDetails className="lf-pcp-history-image-details"><summary aria-label={`Situação das imagens do lote ${batch.general_lot_code || batch.file_name}`}><OriginalPcpDrawingThumbnail batchId={batch.id} savedImages={imagesByBatch.get(batch.id)?.saved_images} lastUploadedAt={imagesByBatch.get(batch.id)?.last_uploaded_at} /></summary><div><PcpHistoryImageStatus summary={imagesByBatch.get(batch.id)} loading={imageHistory.isPending} failed={Boolean(imageHistory.error)} /></div></DismissibleDetails>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 empty:hidden">
                            {canUploadHistoryImages && batch.general_lot_code && PCP_IMAGE_IMPORT_STATUSES.has(batch.status) && (
                              (() => {
                                const linked = loadSummary.data?.get(batch.id) || 0;
                                return <Button size="sm" variant="outline" className={cn('h-7 lf-pcp-load-button', linked > 0 && 'lf-pcp-load-linked')} data-load-state={linked > 0 ? 'linked' : 'empty'}
                                  aria-label={linked > 0 ? `Cargas vinculadas ao lote ${batch.general_lot_code}: ${linked} pedido(s). Atualizar cargas` : `Vincular cargas do lote ${batch.general_lot_code}`}
                                  title={linked > 0 ? `${linked.toLocaleString('pt-BR')} pedido(s) com carga vinculada. Clique para atualizar com outra planilha.` : 'Nenhuma carga vinculada a este lote ainda'}
                                  onClick={() => setLoadUploadTarget({ id: batch.id, identity: imageUploadIdentity })}>
                                  {linked > 0 ? <><CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />Cargas vinculadas<span className="lf-pcp-load-count">{linked.toLocaleString('pt-BR')}</span></> : 'Vincular cargas'}
                                </Button>;
                              })()
                            )}
                            {canUploadHistoryImages && batchesIdentity === imageUploadIdentity && needsHistoryImages(batch, imagesByBatch.get(batch.id), Boolean(imageHistory.error)) && (
                              <Button size="icon" variant="outline" className="size-7 shrink-0" aria-label={`Carregar imagens do lote ${batch.general_lot_code || batch.file_name}`}
                                onClick={() => setImageUploadTarget({ batch, identity: imageUploadIdentity })}>
                                <ImagePlus className="h-4 w-4" /><span className="sr-only">Carregar imagens</span>
                              </Button>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-[10px] text-muted-foreground">
                          {batch.retention_until ? new Date(batch.retention_until).toLocaleDateString('pt-BR') : '—'}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-right space-x-1">
                          {canConsult && pcpConsultationHref('general_lot', batch) && <Button asChild size="sm" variant="outline">
                            <Link to={pcpConsultationHref('general_lot', batch)} aria-label={`Consultar lote ${batch.general_lot_code}`}><Eye className="h-4 w-4" /><span className="sr-only">Consultar lote</span></Link>
                          </Button>}
                          {user?.role === 'admin' && user.active !== false && <DismissibleDetails className="lf-pcp-history-extra-actions"><summary aria-label={`Mais ações do lote ${batch.general_lot_code || batch.file_name}`}><MoreVertical className="h-4 w-4" /></summary><AdminBatchCompletionControl user={user} context={workspace?.context} batch={batch} onCompleted={async () => { if (deleteMounted.current && currentDeleteIdentity.current === deleteIdentity) await fetchBatches({ strict: true }); }} /></DismissibleDetails>}
                          {canEdit && PCP_RESUMABLE_STATUSES.has(batch.status) && batch.raw_xml_storage_path && (
                            <Button size="sm" variant="outline" disabled={Boolean(preparingResume)} aria-label={`Retomar importação ${batch.general_lot_code || batch.file_name}`}
                              onClick={() => prepareImportResume(batch)}><RefreshCw className={cn('h-4 w-4', preparingResume === batch.id && 'animate-spin')} /><span className="sr-only">{preparingResume === batch.id ? 'Preparando…' : 'Retomar'}</span></Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            id={`btn-download-${batch.id}`}
                            aria-label={`Baixar original ${batch.file_name || 'da importação'}`}
                            className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground inline-flex items-center justify-center"
                            onClick={() => downloadOriginalFile({
                              storagePath: batch.raw_xml_storage_path,
                              fileName: batch.file_name,
                              batchId: batch.id,
                            })}
                          >
                            <Download className="w-4 h-4" />
                          </Button>
                          {canEdit && (user?.role === 'admin' || user?.role === 'manager') && (
                            <Button
                              variant="ghost"
                              size="sm"
                              id={`btn-delete-${batch.id}`}
                              className="h-8 w-8 p-0 text-red-500 hover:text-red-700 hover:bg-red-50/50 inline-flex items-center justify-center"
                              onClick={() => requestBatchDelete(batch)}
                              title="Excluir importação"
                              aria-label={`Excluir importação ${batch.file_name || batch.general_lot_code || batch.id}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="lf-pcp-history-pagination">
              <p>Exibindo {batchesCount ? batchPage * historyPageSize + 1 : 0}–{Math.min((batchPage + 1) * historyPageSize, batchesCount)} de {batchesCount} registros</p>
              <div><Button size="sm" variant="outline" id="btn-batch-prev" aria-label="Página anterior" onClick={() => setBatchPage(page => Math.max(0, page - 1))} disabled={batchPage === 0 || loadingBatches}><ChevronLeft /></Button>{Array.from({length: Math.min(7,Math.ceil(batchesCount / historyPageSize))},(_,index) => Math.max(0,Math.min(batchPage - 3,Math.ceil(batchesCount/historyPageSize)-7)) + index).map(page => <button key={page} aria-label={`Página ${page + 1}`} aria-current={batchPage === page ? 'page' : undefined} disabled={loadingBatches} onClick={() => setBatchPage(page)}>{page + 1}</button>)}<Button size="sm" variant="outline" id="btn-batch-next" aria-label="Próxima página" onClick={() => setBatchPage(page => page + 1)} disabled={(batchPage + 1) * historyPageSize >= batchesCount || loadingBatches}><ChevronRight /></Button></div>
              <select aria-label="Registros por página" value={historyPageSize} onChange={event => { setHistoryPageSize(Number(event.target.value)); setBatchPage(0); }}>{[8,10,25,50].map(size => <option key={size} value={size}>{size} por página</option>)}</select>
            </div>
          </Card>
        </TabsContent>

        {/* ── Conferência dos desenhos (administrador, somente leitura) ─── */}
        {allowedTabs.includes('drawings') && (
          <TabsContent value="drawings" className="space-y-6 outline-none">
            {activeTab === 'drawings' && (
              <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando a conferência…</p>}>
                <PcpDrawingAuditPanel sectorId={workspace?.context?.id || ''} sectorName={workspace?.context?.name || ''} />
              </Suspense>
            )}
          </TabsContent>
        )}

        {/* ── 3. Ordens de Produção ──────────────────────────────── */}
        <TabsContent value="orders" className="space-y-6 outline-none">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="relative col-span-2">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <Input
                value={orderSearch}
                onChange={e => { setOrderSearch(e.target.value); setOrderPage(0); }}
                placeholder="Buscar por código da OP, lote, cliente ou projeto..."
                className="pl-9"
              />
            </div>
            <select
              value={orderStatusFilter}
              onChange={e => { setOrderStatusFilter(e.target.value); setOrderPage(0); }}
              className="h-9 px-3 rounded-lg border border-input bg-card text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring w-full"
            >
              <option value="">Todos os status</option>
              <option value="imported">Importada</option>
              <option value="released">Liberada</option>
              <option value="in_production">Em Produção</option>
              <option value="completed">Concluída</option>
              <option value="cancelled">Cancelada</option>
            </select>
          </div>

          <Card className="border border-border/60 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              {loadingOrders ? (
                <div className="flex items-center justify-center gap-3 py-16 text-muted-foreground">
                  <RefreshCw className="w-5 h-5 animate-spin" /> Carregando ordens...
                </div>
              ) : orders.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground space-y-2">
                  <FileText className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p>Nenhuma ordem de produção encontrada</p>
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-secondary/30 border-b border-border/60">
                    <tr>
                      {['Data Criada', 'Código OP', 'Cliente', 'Projeto / Lote', 'Andamento do Pedido', 'Entrega', 'Status', 'Ações'].map(h => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {orders.map(order => (
                      <tr key={order.id} className="hover:bg-secondary/20 transition-colors">
                        <td className="px-4 py-3 whitespace-nowrap text-xs text-muted-foreground">
                          {new Date(order.created_at).toLocaleDateString('pt-BR')}
                        </td>
                        <td className="px-4 py-3 font-semibold text-foreground text-xs">
                          {order.order_code}
                        </td>
                        <td className="px-4 py-3 text-xs text-foreground font-medium">
                          {order.customer_name || '—'}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground truncate max-w-[170px]">
                          <p className="text-foreground font-medium truncate">{order.promob_project_name || '—'}</p>
                          {order.lotCode && order.lotCode !== order.order_code && (
                            <p className="text-[10px] text-[#2d9c4a] font-mono font-bold">Lote: {order.lotCode}</p>
                          )}
                        </td>
                        <td className="px-4 py-3 min-w-[200px]">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-bold text-foreground">
                                {order.percent || 0}% concluído
                              </span>
                              <span className="text-muted-foreground text-[10px]">
                                {order.completedOps || 0}/{order.totalOps || order.totalPieces || 0} ops
                              </span>
                            </div>
                            <div className="w-full h-2 rounded-full bg-secondary overflow-hidden">
                              <div
                                className="h-full bg-[#2d9c4a] transition-all duration-300"
                                style={{ width: `${order.percent || 0}%` }}
                              />
                            </div>
                            {order.currentStage && (
                              <p className="text-[10px] text-muted-foreground flex items-center gap-1 mt-0.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#2d9c4a] inline-block animate-pulse" />
                                Etapa atual: <span className="font-semibold text-foreground capitalize">{order.currentStage}</span>
                              </p>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                          {order.delivery_date ? new Date(order.delivery_date).toLocaleDateString('pt-BR') : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="outline" className={cn('text-[10px] py-0.5 px-2 font-medium', getOrderStatusBadge(order.status))}>
                            {order.status}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-xs space-x-1.5 whitespace-nowrap">
                          {canConsult && pcpConsultationHref('order', order) && <Button asChild variant="outline" size="sm" className="h-7 text-[10px]">
                            <Link to={pcpConsultationHref('order', order)} aria-label={`Consultar pedido ${order.order_number || order.order_code}`}><Search className="mr-1 h-3 w-3" />Consultar pedido</Link>
                          </Button>}
                          <Button asChild variant="outline" size="sm" className="h-7 text-[10px]">
                            <Link to="/rastreabilidade?tab=kanban">Kanban</Link>
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Paginação */}
            <div className="px-4 py-3 border-t border-border/60 flex items-center justify-between gap-3 bg-secondary/10">
              <p className="text-xs text-muted-foreground">
                Total de {ordersCount} ordens de produção
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" id="btn-order-prev" onClick={() => setOrderPage(p => Math.max(0, p-1))} disabled={orderPage === 0}>
                  Anterior
                </Button>
                <Button size="sm" variant="outline" id="btn-order-next" onClick={() => setOrderPage(p => p+1)} disabled={(orderPage + 1) * PAGE_SIZE >= ordersCount}>
                  Próxima
                </Button>
              </div>
            </div>
          </Card>
        </TabsContent>

        {/* ── 4. Logs do PCP ─────────────────────────────────────── */}
        <TabsContent value="logs" className="space-y-6 outline-none">
          <h2 className="text-lg font-bold">Eventos de importação</h2>
          <div className="flex justify-between items-center flex-wrap gap-3">
            <div className="flex items-center gap-2">
              <Label htmlFor="logSeverity" className="text-xs text-muted-foreground shrink-0">Filtrar por Gravidade:</Label>
              <select
                id="logSeverity"
                value={logSeverityFilter}
                onChange={e => { setLogSeverityFilter(e.target.value); setLogPage(0); }}
                className="h-9 px-3 rounded-lg border border-input bg-card text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring w-40"
              >
                <option value="">Todas</option>
                <option value="info">Info</option>
                <option value="warning">Warning</option>
                <option value="error">Error</option>
                <option value="critical">Critical</option>
              </select>
            </div>
          </div>

          <Card className="border border-border/60 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              {loadingLogs ? (
                <div className="flex items-center justify-center gap-3 py-16 text-muted-foreground">
                  <RefreshCw className="w-5 h-5 animate-spin" /> Carregando logs PCP...
                </div>
              ) : pcpLogs.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground space-y-2">
                  <Database className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p>Nenhum log operacional registrado</p>
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-secondary/30 border-b border-border/60">
                    <tr>
                      {['Data/Hora', 'Ação', 'Mensagem', 'Gravidade', 'Arquivo PCP'].map(h => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {pcpLogs.map(log => (
                      <tr key={log.id} className="hover:bg-secondary/20 transition-colors">
                        <td className="px-4 py-3 whitespace-nowrap text-xs text-muted-foreground">
                          {new Date(log.created_at).toLocaleString('pt-BR')}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-foreground whitespace-nowrap">
                          {log.action}
                        </td>
                        <td className="px-4 py-3 text-xs text-foreground max-w-sm">
                          {log.message}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="outline" className={cn('text-[10px] py-0.5 px-2 font-medium', getLogSeverityBadge(log.severity))}>
                            {log.severity}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground truncate max-w-[150px]">
                          {log.promob_import_batches?.file_name || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Paginação */}
            <div className="px-4 py-3 border-t border-border/60 flex items-center justify-between gap-3 bg-secondary/10">
              <p className="text-xs text-muted-foreground">
                Total de {logsCount} logs de importação do PCP
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" id="btn-log-prev" onClick={() => setLogPage(p => Math.max(0, p-1))} disabled={logPage === 0}>
                  Anterior
                </Button>
                <Button size="sm" variant="outline" id="btn-log-next" onClick={() => setLogPage(p => p+1)} disabled={(logPage + 1) * PAGE_SIZE >= logsCount}>
                  Próxima
                </Button>
              </div>
            </div>
          </Card>
        </TabsContent>

        {/* ── 5. Backup e Retenção ──────────────────────────────── */}
        <TabsContent value="backup" className="space-y-6 outline-none">
          <div className="flex items-start justify-between flex-wrap gap-4 border-b border-border/60 pb-4">
            <div className="space-y-1">
              <h3 className="font-semibold text-foreground flex items-center gap-2">
                <Shield className="w-5 h-5 text-[#2d9c4a]" /> Políticas de Backup & Retenção
              </h3>
              <p className="text-xs text-muted-foreground">
                O Portal PCP implementa retenção de 12 meses para os arquivos detalhados e preserva os números consolidados no histórico anual.
              </p>
            </div>
            <div className="flex gap-2 shrink-0">
              <Button asChild variant="outline" size="sm" className="gap-2">
                <Link to="/configuracoes?tab=backups&backupTab=drive">
                  <Cloud className="w-3.5 h-3.5" /> Google Drive
                </Link>
              </Button>
              <Button variant="destructive" size="sm" className="gap-2" disabled={!canEdit} onClick={deleteExpiredBackups}>
                <Trash2 className="w-3.5 h-3.5" /> Excluir Expirados
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card className="p-4 border border-border/60 shadow-sm space-y-3">
              <h4 className="font-semibold text-sm text-foreground">Configuração da Política de Retenção</h4>
              <div className="grid grid-cols-2 gap-3 text-xs pt-1">
                <div>
                  <p className="text-muted-foreground">Retenção de Arquivo</p>
                  <p className="font-bold text-foreground">12 meses</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Bucket de Storage</p>
                  <p className="font-bold text-foreground">productive-backups</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Proteção de Exclusão</p>
                  <p className="font-bold text-green-600 dark:text-green-400">Ativa (Admin Only)</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Cópia de Segurança</p>
                  <p className="font-bold text-foreground">XML + JSON Estruturado</p>
                </div>
              </div>
            </Card>

            <Card className="p-4 border border-border/60 shadow-sm flex flex-col justify-between">
              <div className="space-y-1">
                <h4 className="font-semibold text-sm text-foreground">Métricas de Cobertura</h4>
                <p className="text-xs text-muted-foreground">Total de arquivos indexados para recuperação de desastre.</p>
              </div>
              <div className="flex items-baseline gap-2 pt-2">
                <span className="text-2xl font-bold text-foreground">{backupsCount}</span>
                <span className="text-xs text-muted-foreground">arquivos indexados</span>
              </div>
            </Card>
          </div>

          <Card className="border border-border/60 overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              {loadingBackups ? (
                <div className="flex items-center justify-center gap-3 py-16 text-muted-foreground">
                  <RefreshCw className="w-5 h-5 animate-spin" /> Carregando backups...
                </div>
              ) : backups.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground space-y-2">
                  <Shield className="w-8 h-8 mx-auto mb-2 opacity-40" />
                  <p>Nenhum backup indexado no banco</p>
                </div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-secondary/30 border-b border-border/60">
                    <tr>
                      {['Data Backup', 'Nome do Arquivo', 'Tipo', 'Tamanho', 'Vence em', 'Status', 'Ações'].map(h => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {backups.map(file => (
                      <tr key={file.id} className="hover:bg-secondary/20 transition-colors">
                        <td className="px-4 py-3 whitespace-nowrap text-xs text-muted-foreground">
                          {new Date(file.created_at).toLocaleString('pt-BR')}
                        </td>
                        <td className="px-4 py-3 max-w-[200px] truncate font-medium text-foreground text-xs">
                          {file.file_name}
                        </td>
                        <td className="px-4 py-3 text-xs text-foreground uppercase font-bold">
                          {file.file_type}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {file.file_size ? `${(file.file_size / 1024).toFixed(1)} KB` : '0 KB'}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {file.expires_at ? new Date(file.expires_at).toLocaleDateString('pt-BR') : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant="outline" className={cn(
                            'text-[10px] py-0.5 px-2 font-medium',
                            file.status === 'available' && 'bg-green-100 text-green-800 dark:bg-green-950/20 dark:text-green-400',
                            file.status === 'expired' && 'bg-gray-100 text-gray-800 dark:bg-gray-950/20 dark:text-gray-400',
                            file.status === 'error' && 'bg-red-100 text-red-800 dark:bg-red-950/20 dark:text-red-400'
                          )}>
                            {file.status === 'available' ? 'disponível' : file.status === 'expired' ? 'expirado' : 'erro'}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-xs">
                          <div className="flex gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 text-xs gap-1.5"
                              disabled={verifyingIntegrity[file.id]}
                              onClick={() => verifyIntegrityAction(file.id, file.storage_path)}
                            >
                              {verifyingIntegrity[file.id] ? (
                                <><RefreshCw className="w-3 animate-spin" /> Checando</>
                              ) : (
                                'Verificar Integridade'
                              )}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-8 w-8 p-0 text-muted-foreground hover:text-foreground"
                              onClick={() => downloadOriginalFile({
                                storagePath: file.storage_path,
                                fileName: file.file_name,
                              })}
                            >
                              <Download className="w-4 h-4" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Paginação */}
            <div className="px-4 py-3 border-t border-border/60 flex items-center justify-between gap-3 bg-secondary/10">
              <p className="text-xs text-muted-foreground">
                Total de {backupsCount} backups disponíveis
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" id="btn-backup-prev" onClick={() => setBackupPage(p => Math.max(0, p-1))} disabled={backupPage === 0}>
                  Anterior
                </Button>
                <Button size="sm" variant="outline" id="btn-backup-next" onClick={() => setBackupPage(p => p+1)} disabled={(backupPage + 1) * PAGE_SIZE >= backupsCount}>
                  Próxima
                </Button>
              </div>
            </div>
          </Card>
        </TabsContent>

        {/* ── 6. Configurações ────────────────────────────────────── */}
        <TabsContent value="settings" className="space-y-6 outline-none">
          <div className="space-y-1">
            <h3 className="font-semibold text-foreground flex items-center gap-2">
              <Settings className="w-5 h-5 text-[#2d9c4a]" /> Configurações de Integração de Entrada
            </h3>
            <p className="text-xs text-muted-foreground">
              Prepare a estrutura para sincronizações automáticas com Google Drive, FTP ou APIs do Promob.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {loadingSettings ? (
              <div className="col-span-2 text-center py-10 text-muted-foreground">
                <RefreshCw className="w-5 h-5 animate-spin mx-auto mb-2" /> Carregando configurações...
              </div>
            ) : (
              integrationSettings.map(setting => {
                const isManual = setting.integration_type === 'manual_upload';
                return (
                  <Card key={setting.id} className="p-5 border border-border/60 shadow-sm relative overflow-hidden flex flex-col justify-between space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Badge className="capitalize text-xs font-bold bg-[#76FB91]/10 text-[#2d9c4a] border border-[#76FB91]/25">
                          {setting.integration_type.replace('_', ' ')}
                        </Badge>
                        {setting.enabled ? (
                          <span className="text-[10px] text-green-500 font-semibold flex items-center gap-1">
                            <Check className="w-3.5 h-3.5" /> {isManual ? 'Padrão Ativo' : 'Ativo (Fase 2)'}
                          </span>
                        ) : (
                          <span className="text-[10px] text-muted-foreground font-semibold flex items-center gap-1">
                            {isManual ? (
                              <span className="text-amber-500 font-semibold flex items-center gap-1">Inativo</span>
                            ) : (
                              <>
                                <Lock className="w-3 h-3" /> Integração Futura
                              </>
                            )}
                          </span>
                        )}
                      </div>
                      
                      <h4 className="font-bold text-foreground text-sm">
                        {setting.integration_type === 'manual_upload' && 'Upload Manual do PCP (XML/CSV)'}
                        {setting.integration_type === 'google_drive' && 'Sincronização Google Drive'}
                        {setting.integration_type === 'promob_api' && 'Integração Direta com API Promob'}
                        {setting.integration_type === 'local_watch_folder' && 'Diretório Monitorado Local'}
                        {setting.integration_type === 'ftp' && 'Servidor FTP Compartilhado'}
                        {setting.integration_type === 's3' && 'Bucket AWS S3/Compatível'}
                      </h4>
                      
                      <p className="text-xs text-muted-foreground">
                        {setting.integration_type === 'manual_upload' && 'Permite carregar arquivos do PCP de forma manual via arrastar e soltar na interface.'}
                        {setting.integration_type === 'google_drive' && 'Sincroniza planos de corte de uma pasta monitorada no Google Drive automaticamente.'}
                        {setting.integration_type === 'promob_api' && 'Puxa as OPs automaticamente a partir do endpoint de ERP da Promob.'}
                        {setting.integration_type === 'local_watch_folder' && 'Monitoramento de pasta em rede local usando agente watchfolder.'}
                        {setting.integration_type === 'ftp' && 'Verifica periodicamente arquivos em um servidor FTP.'}
                        {setting.integration_type === 's3' && 'Importações assíncronas via buckets compatíveis.'}
                      </p>
                    </div>

                    <div className="flex justify-between items-center pt-2 border-t border-border/40">
                      <span className="text-xs text-muted-foreground">
                        {setting.last_sync_at ? `Última sincronização: ${new Date(setting.last_sync_at).toLocaleString()}` : 'Nunca sincronizado'}
                      </span>
                      <div className="flex flex-col items-end gap-1">
                        {setting.integration_type === 'google_drive' && (
                          <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-xs gap-1.5">
                            <Link to="/configuracoes?tab=backups&backupTab=drive">
                              <Cloud className="w-3.5 h-3.5" /> Configurar Drive
                            </Link>
                          </Button>
                        )}
                        {!isAdmin && (
                          <span className="text-[10px] text-muted-foreground">Requer perfil Admin</span>
                        )}
                        <Button
                          variant={setting.enabled ? 'default' : 'outline'}
                          size="sm"
                          onClick={() => toggleSettingEnabled(setting.id, setting.enabled, setting.integration_type)}
                          disabled={!isAdmin}
                          className={cn(
                            setting.enabled && isAdmin && 'bg-[#2d9c4a] hover:bg-[#25813d] text-white',
                            !isAdmin && 'opacity-50 cursor-not-allowed'
                          )}
                        >
                          {setting.enabled ? 'Ativo' : 'Ativar'}
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })
            )}
          </div>

          {/* Configuração de APIs ativas e webhook integrando ApiConfigTab */}
          <div className="pt-6 border-t border-border/60">
            <h4 className="font-bold text-sm text-foreground mb-3">Configurador de APIs e Sincronização Dinâmica (Promob API)</h4>
            <ApiConfigTab />
          </div>
        </TabsContent>
      </Tabs>

      {activeTab === 'history' && canUploadHistoryImages && loadTargetBatch && (
        <Suspense fallback={<p role="status">Preparando a planilha de carga…</p>}>
          <PcpHistoryLoadUploadDialog key={`${imageUploadIdentity}:${loadTargetBatch.id}`}
            batch={loadTargetBatch} scopeKey={imageUploadIdentity} onClose={() => { setLoadUploadTarget(null); queryClient.invalidateQueries({ queryKey: ['pcp-load-summary'] }); }} />
        </Suspense>
      )}
      {activeTab === 'history' && canUploadHistoryImages && imageTargetBatch && (
        <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Preparando o carregamento de imagens…</p>}>
          <PcpHistoryImageUploadDialog key={`${imageUploadIdentity}:${imageTargetBatch.id}`}
            batch={imageTargetBatch} onClose={() => setImageUploadTarget(null)} />
        </Suspense>
      )}

      {/* Dialog de Confirmação de Exclusão com Senha */}
      <Dialog open={isDeleteModalOpen} onOpenChange={open => { if (!deleteLock.current) { setIsDeleteModalOpen(open); if (!open) setDeletePassword(''); } }}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle className="text-red-600 flex items-center gap-2">
              <Trash2 className="w-5 h-5" /> Excluir Importação PCP
            </DialogTitle>
            <DialogDescription>
              A importação será excluída do banco de dados junto com tudo o que está ligado a ela: lotes, peças, etiquetas, bipagens, apontamentos, embalagem, expedição, reposições e arquivos originais. Os números dela saem dos indicadores. Esta ação não pode ser desfeita.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={confirmBatchDelete} className="space-y-4 py-2">
            <div className="space-y-2">
              <div className="text-xs font-semibold text-muted-foreground">
                Arquivo a ser excluído:
              </div>
              <div className="bg-secondary/40 p-2.5 rounded-lg border border-border/40 text-xs break-all font-mono">
                {batchToDelete?.file_name}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="delete-password">Sua Senha de Confirmação</Label>
              <Input
                id="delete-password"
                type="password"
                required
                placeholder="Digite sua senha para autorizar"
                value={deletePassword}
                onChange={e => setDeletePassword(e.target.value)}
                autoComplete="current-password"
              />
              <p className="text-[10px] text-muted-foreground">
                Apenas usuários Admins ou Gestores podem autorizar esta exclusão.
              </p>
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsDeleteModalOpen(false)}
                disabled={isDeletingBatch}
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={isDeletingBatch}
                className="gap-2"
              >
                {isDeletingBatch ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" /> Excluindo...
                  </>
                ) : (
                  'Confirmar Exclusão'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
