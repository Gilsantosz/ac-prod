import '@/styles/settings-quality.css';
import '@/styles/admin-reference-v3.css';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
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
  Shield, Database, Cloud,
  ExternalLink, Save, AlertOctagon, Search, LayoutGrid, Info, MoreVertical, ArrowUpDown, Plus, Building2
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { canUserEditRoute } from '@/config/appRoutes';
import { RecordsPager, formatRecordDate } from '@/components/records/RecordsPager';
import GoogleDriveMark from '@/components/backups/GoogleDriveMark';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import '@/styles/records-reference.css';
import RecordDateInput from '@/components/records/RecordDateInput';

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
  const [fileDate, setFileDate] = useState('');
  const [fileStatus,setFileStatus] = useState('');
  const [ascending,setAscending] = useState(false);
  const [selection,setSelection] = useState(null);
  const selectedFile = selection?.scopeId === scope?.id && selection?.generation === scope?.generation ? selection?.file : null;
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
    queryKey: ['backup-files', scope?.id, scope?.generation, user?.id, user?.permission_version, debouncedSearch, typeFilter, fileDate, fileStatus, ascending, page],
    queryFn: ({ signal }) => readBackupFilesPage({ search: debouncedSearch, type: typeFilter, date:fileDate, status:fileStatus, ascending, page, signal }),
    enabled: activeTab === 'files' && Boolean(scope?.id),
    staleTime: 30_000,
    retry: false,
  });
  const backupFiles = filePage?.rows || [];

  const { data: policies = [], isLoading: loadingPolicies, error: policiesError, refetch: refetchPolicies } = useQuery({
    queryKey: ['backup-policies', scope?.id, scope?.generation, user?.id, user?.permission_version],
    queryFn: async () => {
      const { data, error } = await supabase.from('backup_policies').select('*').order('created_at');
      if (error) throw error;
      return data || [];
    },
    enabled: activeTab === 'policies' && Boolean(scope?.id),
    staleTime: 5 * 60_000,
  });

  const { data: driveStatus = EMPTY_DRIVE_STATUS, isFetched: driveStatusFetched, error: driveError, refetch: refetchDriveStatus } = useQuery({
    queryKey: ['google-drive-archive-status', scope?.id, scope?.generation, user?.id, user?.permission_version],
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
    if (file.external_sync_status === 'pending') return {label:'Pendente',className:'border-amber-300 text-amber-700'};
    if (file.external_storage_provider === 'google_drive' && (!file.external_sync_status || file.external_sync_status === 'synced')) return { label: 'No Drive', className: 'border-blue-300 text-blue-700 dark:text-blue-400' };
    return { label: file.status === 'available' ? 'Local' : (file.status === 'archived' ? 'Arquivado' : 'Não confirmado'), className: 'border-muted-foreground/30 text-muted-foreground' };
  };

  useEffect(() => {
    const setting = driveStatus.setting || {};
    setDriveEnabled(setting.enabled === true);
    setDriveFolderId(setting.drive_folder_id || setting.folder_path || '');
  }, [driveStatus.setting]);

  const hasFileFilters = Boolean(search || typeFilter || fileStatus || fileDate);
  const fullSlice = !hasFileFilters && page === 0 && filePage?.total != null && filePage.total === backupFiles.length;
  const measuredSize = backupFiles.every(file => file.file_size != null && Number.isFinite(Number(file.file_size)));
  const driveLabel = driveError ? 'Indisponível' : !driveStatusFetched ? 'Verificando…' : driveStatus.setting?.enabled ? 'Habilitado' : driveStatus.setting?.id ? 'Desativado' : 'Não configurado';
  const connectDrive = async () => {
    if (!isAdmin || connectingDrive) return;
    setConnectingDrive(true);
    try { window.location.assign(await connectGoogleDriveArchive()); }
    catch (error) { toast.error(error.message); setConnectingDrive(false); }
  };
  const driveConfiguration = <section className="records-drive-card">
    <header><GoogleDriveMark/><div><h2>Integração com Google Drive</h2><p>Configure a pasta de destino para manter uma cópia dos arquivos produtivos no Drive.</p></div></header>
    <label className="records-field" htmlFor="backup-drive-folder">Pasta de destino<input id="backup-drive-folder" value={driveFolderId} onChange={event=>setDriveFolderId(event.target.value)} placeholder="ID, link ou caminho da pasta" disabled={!isAdmin || savingDrive} /></label>
    <label className="records-drive-enabled"><input type="checkbox" checked={driveEnabled} disabled={!isAdmin || savingDrive} onChange={event=>setDriveEnabled(event.target.checked)}/>Habilitar sincronização</label>
    <Button disabled={!isAdmin || connectingDrive} onClick={connectDrive}>{connectingDrive && <RefreshCw className="size-4 animate-spin"/>}Conectar Drive</Button>
    <Button variant="outline" disabled={!isAdmin || savingDrive} onClick={saveDriveSettings}><Save className="size-4"/>{savingDrive ? 'Salvando…' : 'Salvar Configuração'}</Button>
    <Button variant="outline" disabled={!isAdmin || !driveStatus.setting?.enabled || syncingDrive || archivingDrive} onClick={()=>runDriveSync(false)}><RefreshCw className={cn('size-4',syncingDrive && 'animate-spin')}/>Sincronizar Pendentes</Button>
    {driveStatus.setting?.last_sync_error && <p role="alert">Última falha: {driveStatus.setting.last_sync_error}</p>}
    {!isAdmin && <p>Somente administradores podem configurar a integração.</p>}
    <div className="records-drive-note"><Info/><div><strong>Fechamento anual</strong><p>Em preparação. O arquivamento anual ainda não está disponível.</p></div></div>
  </section>;

  return (
    <div className={`records-screen reference-page reference-backups ${embedded ? 'records-embedded' : ''}`}>
      <PageHeader title="Downloads & Backups" eyebrow="Configurações e dados" icon={LayoutGrid} actions={<>
        <span className="records-sector" title="Setor de trabalho autorizado"><Building2/>{scope?.name || 'Setor atual'}</span>
        {activeTab === 'files' && <><RecordDateInput className="records-backup-date" label="Data dos arquivos" value={fileDate} empty="Todas as datas" clearLabel="Limpar data dos arquivos" onChange={value=>{setFileDate(value);setPage(0);}}/><select className="records-head-control" aria-label="Situação dos arquivos" value={fileStatus} onChange={event=>{setFileStatus(event.target.value);setPage(0);}}><option value="">Todas as situações</option><option value="available">Disponíveis</option><option value="archived">Arquivados</option><option value="expired">Expirados</option></select></>}
      </>}/>
      <div className="admin-backup-metrics">
        <ReferenceMetric icon={FileText} label={hasFileFilters ? 'Arquivos no filtro' : 'Total de arquivos'} value={filesError ? '—' : (hasFileFilters ? filePage?.total : (driveStatusFetched && !driveError ? driveStatus.totals.total : filePage?.total)) ?? '—'} caption="arquivos" tone="violet"/>
        <ReferenceMetric icon={Database} label={fullSlice ? 'Tamanho dos arquivos' : 'Tamanho nesta página'} value={activeTab !== 'files' || filesError || isLoading || !measuredSize ? '—' : formatSize(totalSize)} caption={fullSlice ? 'Total dos arquivos do setor' : 'Soma dos arquivos exibidos'} tone="blue"/>
        <ReferenceMetric icon={Database} label="Espaço disponível" value="—" caption="Cota de armazenamento não informada" tone="green"/>
        <ReferenceMetric icon={GoogleDriveMark} label="Google Drive" value={driveLabel} caption={driveStatus.setting?.last_sync_at ? `Última sincronização: ${formatRecordDate(driveStatus.setting.last_sync_at)}` : 'Sem sincronização registrada'} className="records-drive-metric" tone="slate">
          {activeTab !== 'drive' && <button type="button" onClick={()=>handleTabChange('drive')}>Configurar Drive</button>}
        </ReferenceMetric>
      </div>
      {driveError && <div role="alert" className="admin-note rounded-xl border border-amber-300 p-3"><Info className="h-4 w-4" />Não foi possível consultar a integração com o Drive.<Button size="sm" variant="outline" onClick={() => refetchDriveStatus()}>Tentar novamente</Button></div>}

      <Tabs value={activeTab} onValueChange={handleTabChange} className="records-backup-tabs">
        <TabsList className="lf-reference-tabs backup-tab-strip">
          <TabsTrigger value="files" className="gap-2">
            <HardDrive className="w-4 h-4" /> Arquivos
          </TabsTrigger>
          <TabsTrigger value="policies" className="gap-2">
            <Shield className="w-4 h-4" /> Políticas
          </TabsTrigger>
          <TabsTrigger value="drive" className="gap-2">
            <GoogleDriveMark className="w-4 h-4" /> Google Drive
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
                placeholder="Buscar por arquivo, pedido ou cliente…"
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
            {canUserEditRoute(user, '/pcp/importar') && <Button asChild><Link to="/pcp/importar" title="Abrir a importação produtiva do PCP" aria-label="Enviar arquivo pelo importador do PCP"><Plus className="size-4"/>Enviar arquivo</Link></Button>}

          </div>

          {/* Lista de arquivos */}
          <div className="lf-reference-table-wrap">
            {filesError ? (
              <div role="alert" className="p-8 text-center space-y-3"><p>Não foi possível carregar os arquivos.</p><p className="text-sm text-muted-foreground">{filesError.message}</p><Button variant="outline" onClick={() => refetch()}>Tentar novamente</Button></div>
            ) : isLoading ? (
              <div className="flex items-center justify-center gap-3 py-12 text-muted-foreground">
                <RefreshCw className="w-5 h-5 animate-spin" /> Carregando arquivos…
              </div>
            ) : (
              <div className="admin-table-scroll">
                <table className="w-full text-sm">
                  <thead className="bg-secondary/30 border-b border-border/60">
                    <tr>
                      {['Nome do arquivo', 'Tipo', 'Tamanho', 'Data', 'Situação', 'Ações'].map(h => (
                        <th key={h} aria-sort={h === 'Data' ? (ascending ? 'ascending' : 'descending') : undefined} className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                          {h === 'Data' ? <button type="button" className="records-sort" aria-label={ascending ? 'Ordenar arquivos mais recentes' : 'Ordenar arquivos mais antigos'} onClick={()=>{setAscending(!ascending);setPage(0);}}>{h}<ArrowUpDown/></button> : h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/40">
                    {backupFiles.length === 0 && <tr><td colSpan={6}><div className="records-empty" role="status"><HardDrive aria-hidden="true"/><p>Nenhum arquivo de backup encontrado</p><span>{hasFileFilters ? 'Nenhum arquivo corresponde aos filtros selecionados.' : 'Os arquivos de backup registrados para este setor aparecerão aqui.'}</span>
                      {hasFileFilters && <Button size="sm" variant="outline" onClick={()=>{setSearch('');setDebouncedSearch('');setTypeFilter('');setFileDate('');setFileStatus('');setPage(0);}}>Limpar filtros dos arquivos</Button>}
                    </div></td></tr>}
                    {backupFiles.map(file => {
                      const typeInfo = FILE_TYPE_INFO[String(file.file_type || '').toLowerCase()] || {icon:FileText,label:String(file.file_type || 'Arquivo').toUpperCase(),color:'text-muted-foreground',bg:'bg-secondary'};
                      const driveUrl = googleDriveFileUrl(file.external_web_url);
                      const canDownload = file.status === 'available' || (file.status === 'archived' && file.external_storage_provider === 'google_drive');
                      const TypeIcon = typeInfo.icon;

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
                          <td className="px-4 py-3 text-xs whitespace-nowrap">{file.file_size == null ? '—' : formatSize(file.file_size)}</td>
                          <td className="px-4 py-3 text-xs whitespace-nowrap text-muted-foreground"><time dateTime={file.generated_at}>{formatRecordDate(file.generated_at)}</time></td>
                          <td className="px-4 py-3"><span className="records-file-status" data-state={driveBadge(file).label}>{driveBadge(file).label}</span></td>
                          <td className="px-4 py-3"><div className="records-file-actions">
                            {driveUrl ? <Button size="sm" variant="outline" onClick={()=>openExternalFile(driveUrl)}><GoogleDriveMark className="size-4"/>Abrir no Drive</Button> : canDownload ? <Button size="sm" variant="outline" onClick={()=>downloadFile(file)} disabled={Boolean(downloadingId)} aria-label={`Baixar ${file.file_name}`}>{downloadingId === file.id ? <RefreshCw className="size-4 animate-spin"/> : <Download className="size-4"/>}Baixar</Button> : <span>—</span>}
                            <button type="button" className="records-more" aria-label={`Detalhes de ${file.file_name}`} onClick={()=>setSelection({file,scopeId:scope?.id,generation:scope?.generation})}><MoreVertical/></button>
                          </div></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <RecordsPager page={page} pageSize={BACKUP_PAGE_SIZE} length={backupFiles.length} total={filePage?.total} knownPages={filePage?.total != null ? Math.ceil(filePage.total/BACKUP_PAGE_SIZE) : page+1+(filePage?.hasMore ? 1 : 0)} noun="arquivos" prev="Página anterior de arquivos" next="Próxima página de arquivos" disabled={isFetching || Boolean(filesError)} onPage={setPage}/>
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
          {isAdmin && <Button variant="outline" disabled={generating} onClick={generateFullBackup}><Database className="size-4"/>{generating ? 'Gerando backup…' : 'Gerar Backup Agora'}</Button>}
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
      <Dialog open={Boolean(selectedFile)} onOpenChange={open=>!open && setSelection(null)}><DialogContent><DialogHeader><DialogTitle>Detalhes do arquivo</DialogTitle><DialogDescription>{selectedFile?.file_name}</DialogDescription></DialogHeader>{selectedFile && <div className="space-y-3 text-sm"><dl className="grid grid-cols-2 gap-3">{[['Tipo',selectedFile.file_type?.toUpperCase()],['Tamanho',selectedFile.file_size == null ? '—' : formatSize(selectedFile.file_size)],['Gerado em',formatRecordDate(selectedFile.generated_at)],['Retenção até',formatRecordDate(selectedFile.expires_at)],['Situação',driveBadge(selectedFile).label],['Lote',selectedFile.production_lots?.lot_code]].map(([label,value])=><div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd>{value || '—'}</dd></div>)}</dl>
        {(selectedFile.status === 'available' || (selectedFile.status === 'archived' && selectedFile.external_storage_provider === 'google_drive')) && <Button variant="outline" disabled={Boolean(downloadingId)} onClick={()=>downloadFile(selectedFile)}><Download className="size-4"/>Baixar arquivo</Button>}
      </div>}</DialogContent></Dialog>
      {isAdmin && activeTab === 'policies' && (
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
