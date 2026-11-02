import '@/styles/settings-quality.css';
import '@/styles/admin-reference-v3.css';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';
import { BACKUP_PAGE_SIZE, readBackupFilesPage, formatBackupSize, googleDriveFileUrl } from '@/lib/backupFilesService';
import { auditLog, AUDIT_ACTIONS } from '@/lib/auditLog';
import { useAuth } from '@/lib/AuthContext';
import {
  fetchGoogleDriveArchiveStatus,
  saveGoogleDriveArchiveSettings,
  syncGoogleDriveArchive,
  downloadGoogleDriveBackup,
  connectGoogleDriveArchive,
} from '@/lib/googleDriveArchiveService';
import { toast } from 'sonner';
import { ReferencePageHeader as PageHeader, ReferenceMetric } from '@/components/design/ReferencePage';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import ScopedPcpResetDialog from '@/components/backups/ScopedPcpResetDialog';
import {
  HardDrive, Download, RefreshCw, FileText, FileJson, Archive,
  Shield, CheckCircle, Database, Cloud, CloudUpload,
  ExternalLink, Save, AlertOctagon, Search, ChevronLeft, ChevronRight, Info
} from 'lucide-react';
import { cn } from '@/lib/utils';

const EMPTY_DRIVE_STATUS={setting:{},totals:{total:0,pending:0,synced:0,archived:0,error:0,available:0},latestFiles:[]};

const FILE_TYPE_INFO = {
  xml:  { icon: FileText,  label: 'XML',  color: 'text-orange-600', bg: 'bg-orange-100 dark:bg-orange-900/30' },
  json: { icon: FileJson,  label: 'JSON', color: 'text-blue-600',   bg: 'bg-blue-100 dark:bg-blue-900/30' },
  pdf:  { icon: FileText,  label: 'PDF',  color: 'text-red-600',    bg: 'bg-red-100 dark:bg-red-900/30' },
  xlsx: { icon: FileText,  label: 'XLSX', color: 'text-green-600',  bg: 'bg-green-100 dark:bg-green-900/30' },
  zip:  { icon: Archive,   label: 'ZIP',  color: 'text-purple-600', bg: 'bg-purple-100 dark:bg-purple-900/30' },
  log:  { icon: Shield,    label: 'LOG',  color: 'text-slate-600',  bg: 'bg-slate-100 dark:bg-slate-800' },
};

export default function DownloadsBackups({ embedded = false }) {
  const { user } = useAuth();
  const scope = getWorkspaceContext();
  const [page, setPage] = useState(0);
  const [downloadingId, setDownloadingId] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [debouncedSearch,setDebouncedSearch] = useState('');
  useEffect(()=>{const timer=setTimeout(()=>{setDebouncedSearch(search);setPage(0);},300);return()=>clearTimeout(timer);},[search]);
  const [generating, setGenerating] = useState(false);
  const [driveEnabled, setDriveEnabled] = useState(false);
  const [driveFolderId, setDriveFolderId] = useState('');
  const [savingDrive, setSavingDrive] = useState(false);
  const [connectingDrive, setConnectingDrive] = useState(false);
  const [syncingDrive, setSyncingDrive] = useState(false);
  const [archivingDrive, setArchivingDrive] = useState(false);
  const requestedTab = searchParams.get(embedded ? 'backupTab' : 'tab');
  const activeTab = ['files', 'policies', 'drive'].includes(requestedTab) ? requestedTab : 'files';
  const isAdmin = user?.role === 'admin';

  const [resetDialogOpen, setResetDialogOpen] = useState(false);

  const { data: filePage, isLoading, isFetching, error: filesError, refetch } = useQuery({
    queryKey: ['backup-files', scope?.id, scope?.generation, user?.id, debouncedSearch, typeFilter, page],
    queryFn: ({ signal }) => readBackupFilesPage({ search: debouncedSearch, type: typeFilter, page, signal }),
    enabled: activeTab === 'files' && Boolean(scope?.id),
    staleTime: 30_000,
    retry: false,
  });
  const backupFiles = filePage?.rows || [];

  const { data: policies = [], isLoading: loadingPolicies, error: policiesError, refetch: refetchPolicies } = useQuery({
    queryKey: ['backup-policies', scope?.id, user?.id],
    queryFn: async () => {
      const { data, error } = await supabase.from('backup_policies').select('*').order('created_at');
      if (error) throw error;
      return data || [];
    },
    enabled: activeTab === 'policies' && Boolean(scope?.id),
    staleTime: 5 * 60_000,
  });

  const { data: driveStatus = EMPTY_DRIVE_STATUS, isFetched: driveStatusFetched, error: driveError, refetch: refetchDriveStatus } = useQuery({
    queryKey: ['google-drive-archive-status', scope?.id, user?.id],
    queryFn: fetchGoogleDriveArchiveStatus,
    enabled: Boolean(scope?.id),
    staleTime: 60_000,
    retry: false,
  });

  // ─── Download de arquivo ──────────────────────────────────────
  const downloadFile = async (file) => {
    if (downloadingId) return;
    setDownloadingId(file.id);
    try {
      const confirmScope = beginWorkspaceExport();
      let data;
      if (file.status === 'archived' && file.external_storage_provider === 'google_drive') {
        data = await downloadGoogleDriveBackup(file.id);
      } else {
        const result = await supabase.storage.from('productive-backups').download(file.storage_path);
        if (result.error) throw result.error;
        data = result.data;
      }
      confirmScope();
      if (!(data instanceof Blob)) throw new Error('O arquivo não foi recebido em um formato válido. Tente novamente.');

      await auditLog(AUDIT_ACTIONS.BACKUP_DOWNLOAD, 'backup_file', file.id, {
        fileName: file.file_name, path: file.storage_path,
      });
      confirmScope();
      const url = URL.createObjectURL(data);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.file_name;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`📥 Download iniciado: ${file.file_name}`);
    } catch (e) {
      toast.error(`Falha no download: ${e.message}`);
    } finally { setDownloadingId(null); }
  };

  // ─── Gerar backup manual de todas as OPs ─────────────────────
  const generateFullBackup = async () => {
    if (generating || !isAdmin) return;
    setGenerating(true);
    try {
      const resp = await supabase.functions.invoke('generate-productive-backup', {
        body: { type: 'full_snapshot', requestedBy: 'manual' },
      });
      if (resp.error) throw resp.error;
      if (resp.data?.success) {
        toast.success('✅ Backup completo gerado com sucesso!');
        refetch();
        refetchDriveStatus();
      } else {
        throw new Error(resp.data?.error || 'Falha ao gerar backup');
      }
    } catch (e) {
      toast.error(e.message);
    } finally {
      setGenerating(false);
    }
  };

  // Page measurements are explicitly labeled: there is no storage quota in the API.
  const totalSize = backupFiles.reduce((total, file) => total + (Number(file.file_size) || 0), 0);
  const formatSize = formatBackupSize;

  const getExpiredInDays = (expiresAt) => {
    if (!expiresAt) return null;
    const diff = new Date(expiresAt) - new Date();
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  };

  const handleTabChange = (value) => {
    setSearchParams(current => {
      const next = new URLSearchParams(current), key = embedded ? 'backupTab' : 'tab';
      if (value === 'files') next.delete(key); else next.set(key, value);
      return next;
    }, { replace: true });
  };

  const saveDriveSettings = async () => {
    if (savingDrive) return;
    if (!isAdmin) {
      toast.error('Apenas administradores podem alterar a integração Google Drive.');
      return;
    }
    setSavingDrive(true);
    try {
      const saved = await saveGoogleDriveArchiveSettings({
        enabled: driveEnabled,
        driveFolderId: driveFolderId.trim(),
      });
      setDriveEnabled(saved.enabled === true);
      setDriveFolderId(saved.drive_folder_id || saved.folder_path || '');
      toast.success('Configuração do Google Drive salva.');
      refetchDriveStatus();
    } catch (error) {
      toast.error(`Falha ao salvar Drive: ${error.message}`);
    } finally {
      setSavingDrive(false);
    }
  };

  const runDriveSync = async (archiveLocal = false) => {
    if (!isAdmin || syncingDrive || archivingDrive) return;
    if (!driveStatus.setting?.enabled) {
      toast.error('Ative o Google Drive antes de sincronizar.');
      return;
    }
    if (archiveLocal) setArchivingDrive(true);
    else setSyncingDrive(true);
    try {
      const result = await syncGoogleDriveArchive({ archiveLocal, limit: 50 });
      const failed = Math.max(0, Number(result.failed) || 0);
      if (failed > 0) {
        const synced = Math.max(0, Number(result.synced) || 0);
        toast.warning(`${synced} arquivo(s) sincronizados; ${failed} arquivo(s) falharam.`, {
          description: 'Os arquivos com falha continuam pendentes. Confira o erro da integração e tente novamente.',
        });
      } else {
        toast.success(result.message || 'Google Drive atualizado.');
      }
      refetch();
      refetchDriveStatus();
    } catch (error) {
      toast.error(`Falha no Google Drive: ${error.message}`);
    } finally {
      setSyncingDrive(false);
      setArchivingDrive(false);
    }
  };

  const openExternalFile = (url) => {
    const target = googleDriveFileUrl(url);
    if (!target) { toast.error('O link deste arquivo no Drive é inválido.'); return; }
    window.open(target, '_blank', 'noopener,noreferrer');
  };

  const driveBadge = (file) => {
    if (file.external_sync_status === 'error') return { label: 'Erro Drive', className: 'border-red-300 text-red-700 dark:text-red-400' };
    if (file.status === 'expired') return { label: 'Expirado', className: 'border-amber-300 text-amber-700 dark:text-amber-400' };
    if (file.status === 'archived' && file.external_storage_provider === 'google_drive') return { label: 'Arquivado Drive', className: 'border-emerald-300 text-emerald-700 dark:text-emerald-400' };
    if (file.external_storage_provider === 'google_drive') return { label: 'No Drive', className: 'border-blue-300 text-blue-700 dark:text-blue-400' };
    return { label: 'Local', className: 'border-muted-foreground/30 text-muted-foreground' };
  };

  useEffect(() => {
    const setting = driveStatus.setting || {};
    setDriveEnabled(setting.enabled === true);
    setDriveFolderId(setting.drive_folder_id || setting.folder_path || '');
  }, [driveStatus.setting]);

  const driveConfiguration = (<div className="bg-card border border-border/60 rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold text-foreground flex items-center gap-2">
                    <Cloud className="w-5 h-5 text-[#2d9c4a]" /> Integração com Google Drive
                  </h3>
                  <p className="text-sm text-muted-foreground mt-1">
                    Configure a pasta de destino para manter uma cópia dos arquivos produtivos no Google Drive.
                  </p>
                </div>
                <Badge variant="outline" className={cn(
                  'shrink-0',
                  driveStatus.setting?.enabled
                    ? 'border-emerald-300 text-emerald-700 dark:text-emerald-400'
                    : 'border-muted-foreground/30 text-muted-foreground'
                )}>
                  {driveStatus.setting?.enabled ? 'Ativo' : 'Inativo'}
                </Badge>
              </div>

              <div className="grid gap-3 items-end">
                <div className="space-y-1.5">
                  <label htmlFor="backup-drive-folder" className="text-xs font-semibold text-muted-foreground">
                    Pasta de destino
                  </label>
                  <input
                    id="backup-drive-folder"
                    value={driveFolderId}
                    onChange={(event) => setDriveFolderId(event.target.value)}
                    placeholder="ID, link ou Backups Leo Flow/Ordens de Produção"
                    disabled={!isAdmin}
                    className="w-full h-10 rounded-lg border border-input bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:opacity-60"
                  />
                  <p className="text-xs text-muted-foreground">
                    Aceita ID, link da pasta ou caminho. Se for caminho, a pasta será criada no Drive.
                  </p>
                </div>
                <Button
                  variant={driveEnabled ? 'default' : 'outline'}
                  onClick={() => setDriveEnabled((current) => !current)}
                  disabled={!isAdmin}
                  className={cn(driveEnabled && 'bg-[#2d9c4a] hover:bg-[#25813d] text-white')}
                >
                  {driveEnabled ? 'Ativo' : 'Ativar'}
                </Button>
              </div>

              <div className="grid gap-2">
                <Button disabled={!isAdmin || connectingDrive} onClick={async () => {
                  setConnectingDrive(true);
                  try { window.location.assign(await connectGoogleDriveArchive()); }
                  catch (error) { toast.error(error.message); setConnectingDrive(false); }
                }} className="gap-2">
                  {connectingDrive ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Cloud className="w-4 h-4" />}
                  Conectar Drive
                </Button>
                <Button onClick={saveDriveSettings} disabled={!isAdmin || savingDrive} className="gap-2">
                  {savingDrive ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  Salvar Configuração
                </Button>
                <Button variant="outline" onClick={() => runDriveSync(false)} disabled={!isAdmin || syncingDrive || archivingDrive} className="gap-2">
                  {syncingDrive ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CloudUpload className="w-4 h-4" />}
                  Sincronizar Pendentes
                </Button>
                <Button variant="outline" onClick={() => runDriveSync(true)} disabled className="gap-2 border-amber-300 text-amber-700 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/20">
                  {archivingDrive ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
                  Fechamento anual em preparação
                </Button>
              </div>

              {!isAdmin && (
                <p className="text-xs text-muted-foreground">
                  Somente administradores podem alterar ou executar o arquivamento externo.
                </p>
              )}
              {driveStatus.setting?.last_sync_error && (
                <div className="text-sm text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/60 rounded-lg p-3">
                  Última falha: {driveStatus.setting.last_sync_error}
                </div>
              )}
            </div>);

  return (
    <div className={embedded ? 'reference-page reference-backups space-y-4' : 'reference-page reference-backups p-4 sm:p-6 lg:p-8 max-w-[1700px] mx-auto space-y-4'}>
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <PageHeader
          title="Downloads & Backups"
          eyebrow="Configurações e dados"
          description="Consulte arquivos, políticas de retenção e cópias no Google Drive."
          icon={HardDrive}
        />
        <Button
          className="gap-2"
          onClick={generateFullBackup}
          disabled={generating || !isAdmin}
        >
          {generating
            ? <RefreshCw className="w-4 h-4 animate-spin" />
            : <Database className="w-4 h-4" />
          }
          Gerar Backup Agora
        </Button>
      </div>

      <div className="admin-backup-metrics">
        <ReferenceMetric icon={FileText} label={filePage?.total != null ? 'Total de arquivos' : 'Arquivos nesta página'} value={filesError ? '—' : filePage?.total ?? (isLoading ? '—' : backupFiles.length)} caption={search || typeFilter ? 'Nos filtros selecionados' : 'No setor selecionado'} tone="violet" />
        <ReferenceMetric icon={Database} label="Tamanho nesta página" value={filesError || isLoading ? '—' : formatSize(totalSize)} caption="Soma dos arquivos exibidos" tone="blue" />
        <ReferenceMetric icon={CheckCircle} label="Arquivos disponíveis" value={driveError || !driveStatusFetched ? '—' : driveStatus.totals.available} caption="Com cópia local disponível" tone="green" />
        <ReferenceMetric icon={Cloud} label="Google Drive" value={driveError ? 'Indisponível' : !driveStatusFetched ? 'Verificando…' : driveStatus.setting?.enabled ? 'Habilitado' : 'Não configurado'} valueProps={{ className: 'drive-connection-value' }} caption={driveStatus.setting?.last_sync_at ? `Última sincronização: ${new Date(driveStatus.setting.last_sync_at).toLocaleDateString('pt-BR')}` : 'Conecte sua conta para sincronizar'} tone="blue" />
      </div>
      {driveError && <div role="alert" className="admin-note rounded-xl border border-amber-300 p-3"><Info className="h-4 w-4" />Não foi possível consultar a integração com o Drive.<Button size="sm" variant="outline" onClick={() => refetchDriveStatus()}>Tentar novamente</Button></div>}

      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-5">
        <TabsList className="lf-reference-tabs backup-tab-strip">
          <TabsTrigger value="files" className="gap-2">
            <HardDrive className="w-4 h-4" /> Arquivos
          </TabsTrigger>
          <TabsTrigger value="policies" className="gap-2">
            <Shield className="w-4 h-4" /> Políticas
          </TabsTrigger>
          <TabsTrigger value="drive" className="gap-2">
            <Cloud className="w-4 h-4" /> Google Drive
          </TabsTrigger>
        </TabsList>

        {/* ── Aba: Arquivos ───────────────────────────────────── */}
        <TabsContent value="files" className="reference-backup-workspace"><section className="min-w-0 space-y-4" aria-label="Arquivos de backup">
          {/* Filtros */}
          <div className="backup-toolbar">
            <div className="relative flex-1 min-w-48">
              <Search aria-hidden="true" className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <input
                aria-label="Buscar arquivo de backup"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Buscar por arquivo, pedido, cliente…"
                className="w-full pl-3 pr-3 h-9 rounded-lg border border-input bg-card text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
              />
            </div>
            <select
              aria-label="Tipo do arquivo de backup"
              value={typeFilter}
              onChange={e => { setTypeFilter(e.target.value); setPage(0); }}
              className="h-9 px-3 rounded-lg border border-input bg-card text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="">Todos os tipos</option>
              {Object.entries(FILE_TYPE_INFO).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
            <Button variant="outline" disabled={isFetching} onClick={() => { refetch(); refetchDriveStatus(); }} className="gap-2"><RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} />Atualizar</Button>
          </div>

          {/* Lista de arquivos */}
          <div className="lf-reference-table-wrap">
            {filesError ? (
              <div role="alert" className="p-8 text-center space-y-3"><p>Não foi possível carregar os arquivos.</p><p className="text-sm text-muted-foreground">{filesError.message}</p><Button variant="outline" onClick={() => refetch()}>Tentar novamente</Button></div>
            ) : isLoading ? (
              <div className="flex items-center justify-center gap-3 py-12 text-muted-foreground">
                <RefreshCw className="w-5 h-5 animate-spin" /> Carregando arquivos…
              </div>
            ) : backupFiles.length === 0 ? (
              <div className="text-center py-16 text-muted-foreground">
                <HardDrive className="w-8 h-8 mx-auto mb-3 opacity-40" />
                <p>Nenhum arquivo de backup encontrado</p>
                <p className="text-xs mt-1">Os backups são gerados automaticamente ao importar ordens do Promob</p>
              </div>
            ) : (
              <div className="admin-table-scroll">
                <table className="w-full text-sm">
                  <thead className="bg-secondary/30 border-b border-border/60">
                    <tr>
                      {['Nome do arquivo', 'Tipo', 'Tamanho', 'Data', 'Situação', 'Ações'].map(h => (
                        <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {backupFiles.map(file => {
                      const typeInfo = FILE_TYPE_INFO[file.file_type] || FILE_TYPE_INFO.json;
                      const TypeIcon = typeInfo.icon;
                      const daysLeft = getExpiredInDays(file.expires_at);

                      return (
                        <tr key={file.id} className="hover:bg-secondary/20 transition-colors">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <div className={cn('w-7 h-7 rounded-lg flex items-center justify-center shrink-0', typeInfo.bg)}>
                                <TypeIcon className={cn('w-3.5 h-3.5', typeInfo.color)} />
                              </div>
                              <div>
                                <p className="text-xs font-semibold text-foreground backup-file-name">{file.file_name}</p>
                                <p className="backup-file-meta">{[file.production_orders?.order_code, file.production_orders?.customer_name, file.production_lots?.lot_code].filter(Boolean).join(" · ") || "Backup produtivo"}</p>

                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3"><span className={cn('backup-file-type', typeInfo.color, typeInfo.bg)}>{typeInfo.label}</span></td>
                          <td className="px-4 py-3 text-xs whitespace-nowrap">{formatSize(file.file_size)}</td>
                          <td className="px-4 py-3 text-xs whitespace-nowrap text-muted-foreground">{file.generated_at ? new Date(file.generated_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—'}
                            {daysLeft !== null && <p className="backup-file-meta">{daysLeft > 0 ? `Retenção: ${daysLeft} dias` : 'Prazo de retenção encerrado'}</p>}
                          </td>
                          <td className="px-4 py-3"><Badge variant="outline" className={cn('text-[11px] whitespace-nowrap', driveBadge(file).className)}>{driveBadge(file).label}</Badge></td>
                          <td className="px-4 py-3"><div className="flex items-center gap-2">
                            {(file.status === 'available' || (file.status === 'archived' && file.external_storage_provider === 'google_drive')) && <Button size="sm" variant="outline" className="gap-1.5 h-8" onClick={() => downloadFile(file)} disabled={Boolean(downloadingId)} aria-label={`Baixar ${file.file_name}`}>{downloadingId === file.id ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}Baixar</Button>}
                            {googleDriveFileUrl(file.external_web_url) && <Button size="sm" variant="outline" className="gap-1.5 h-8 whitespace-nowrap" onClick={() => openExternalFile(file.external_web_url)}><Cloud className="h-3.5 w-3.5 text-blue-500" />Abrir no Drive</Button>}
                          </div></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="admin-pagination text-xs text-muted-foreground">
            <span>{backupFiles.length ? `${page * BACKUP_PAGE_SIZE + 1}–${page * BACKUP_PAGE_SIZE + backupFiles.length}` : '0'}{filePage?.total != null ? ` de ${filePage.total}` : ''} arquivos</span>
            <div className="flex items-center gap-2"><Button variant="outline" size="sm" disabled={page === 0 || isFetching} onClick={() => setPage(value => value - 1)} aria-label="Página anterior de arquivos"><ChevronLeft className="h-4 w-4" /></Button><span aria-current="page">{page + 1}</span><Button variant="outline" size="sm" disabled={!filePage?.hasMore || isFetching} onClick={() => setPage(value => value + 1)} aria-label="Próxima página de arquivos"><ChevronRight className="h-4 w-4" /></Button></div>
          </div>
        </section><aside className="reference-backup-sidebar min-w-0" aria-label="Integração Google Drive">{driveConfiguration}</aside></TabsContent>

        {/* ── Aba: Google Drive ─────────────────────────────────── */}
        <TabsContent value="drive" className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-5">
            {driveConfiguration}
            <div className="grid grid-cols-2 gap-3">
              <StatCard icon={HardDrive} label="Arquivos locais" value={driveError ? '—' : driveStatus.totals.available} />
              <StatCard icon={Cloud} label="Sincronizados" value={driveError ? '—' : driveStatus.totals.synced} accent="blue" />
              <StatCard icon={Archive} label="Arquivados" value={driveError ? '—' : driveStatus.totals.archived} accent="green" />
              <StatCard icon={Shield} label="Pendentes" value={driveError ? '—' : driveStatus.totals.pending} />
            </div>
          </div>

          <div className="lf-reference-table-wrap">
            <div className="px-4 py-3 border-b border-border/60 flex items-center justify-between gap-3">
              <h4 className="font-semibold text-sm text-foreground">Últimos arquivos rastreados</h4>
              {driveStatus.setting?.last_sync_at && (
                <span className="text-xs text-muted-foreground">
                  Última sincronização: {new Date(driveStatus.setting.last_sync_at).toLocaleString('pt-BR')}
                </span>
              )}
            </div>
            {driveStatus.latestFiles.length === 0 ? (
              <div className="text-center py-12 text-muted-foreground">
                Nenhum backup encontrado para sincronizar.
              </div>
            ) : (
              <div className="divide-y divide-border/40">
                {driveStatus.latestFiles.map((file) => {
                  const badge = driveBadge(file);
                  return (
                    <div key={file.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">{file.file_name}</p>
                        <p className="text-xs text-muted-foreground truncate">{file.external_storage_path || file.storage_path}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge variant="outline" className={cn('text-[10px]', badge.className)}>{badge.label}</Badge>
                        {file.external_web_url && (
                          <Button size="sm" variant="ghost" className="h-8 gap-1.5" onClick={() => openExternalFile(file.external_web_url)}>
                            <ExternalLink className="w-3.5 h-3.5" /> Abrir
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </TabsContent>

        {/* ── Aba: Políticas ──────────────────────────────────── */}
        <TabsContent value="policies" className="space-y-4">
          {loadingPolicies ? <p className="p-6 text-muted-foreground">Carregando políticas…</p> : policiesError ? <div role="alert" className="p-6 space-y-3"><p>Não foi possível consultar as políticas de backup.</p><Button variant="outline" onClick={() => refetchPolicies()}>Tentar novamente</Button></div> : policies.length === 0 ? (
            <div className="text-center py-16 border border-dashed border-border/40 rounded-2xl text-muted-foreground">
              <Shield className="w-8 h-8 mx-auto mb-3 opacity-40" />
              <p>Nenhuma política de backup configurada</p>
            </div>
          ) : (
            <div className="space-y-3">
              {policies.map(policy => (
                <div key={policy.id} className="bg-card border border-border/60 rounded-2xl p-5 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h4 className="font-semibold text-foreground">{policy.name}</h4>
                      <p className="text-xs text-muted-foreground">{policy.backup_type} · {policy.frequency}</p>
                    </div>
                    <span className={cn(
                      'text-xs px-2 py-0.5 rounded-full',
                      policy.enabled
                        ? 'bg-green-100 text-green-700 dark:bg-green-900/30'
                        : 'bg-muted text-muted-foreground'
                    )}>
                      {policy.enabled ? '● Ativo' : '○ Inativo'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                    <span>Retenção: <strong>{policy.retention_years} anos</strong></span>
                    <span>Bucket: <strong>{policy.storage_bucket}</strong></span>
                    <span>XML: {policy.include_xml ? '✓' : '✗'}</span>
                    <span>JSON: {policy.include_json ? '✓' : '✗'}</span>
                    <span>Logs: {policy.include_logs ? '✓' : '✗'}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* ── Danger Zone / Zerar Sistema (Apenas Admin) ──────────────── */}
      {isAdmin && (
        <div className="bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/60 rounded-2xl p-5 space-y-3">
          <h3 className="font-bold text-red-700 dark:text-red-400 flex items-center gap-2">
            <AlertOctagon className="w-5 h-5 text-red-600" /> Zona de Perigo (Ações Administrativas)
          </h3>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-foreground">Excluir registros de lotes selecionados do PCP</p>
              <p className="text-xs text-muted-foreground mt-1">
                Escolha um ou mais lotes e confira as peças, leituras, apontamentos, reposições e relatórios vinculados antes da exclusão definitiva. Os demais lotes e os cadastros do sistema são preservados.
              </p>
            </div>
            <Button
              variant="destructive"
              className="shrink-0 gap-2 font-semibold"
              onClick={() => setResetDialogOpen(true)}
            >
              Selecionar lotes para exclusão
            </Button>
          </div>
        </div>
      )}

      {resetDialogOpen && <ScopedPcpResetDialog open onOpenChange={setResetDialogOpen} />}
    </div>
  );
}

function StatCard({ icon: Icon, label, value, accent }) {
  return (
    <ReferenceMetric icon={Icon} label={label} value={value ?? '—'} tone={accent === 'green' ? 'green' : 'blue'} />
  );
}
