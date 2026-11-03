import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { useDebouncedLogSearch } from '@/hooks/useDebouncedLogSearch';
import { readSystemLogsPage, readSystemLogDetails, SYSTEM_LOG_PAGE_SIZE } from '@/lib/auditLogPageService';
import { ReferencePageHeader as PageHeader } from '@/components/design/ReferencePage';
import { Button } from '@/components/ui/button';
import {
  Shield, RefreshCw, Search, ChevronDown, ChevronUp,
  UserRound, FileText, Database, Package, Settings, Send,
} from 'lucide-react';
import '@/styles/settings-quality.css';
import '@/styles/admin-reference-v3.css';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/AuthContext';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import { fetchSystemAuditReportRows } from '@/lib/reports/auditReportData';
import { createSystemAuditReportDefinition } from '@/lib/reports/auditReportDefinitions';

const ACTION_LABELS = {
  login:              { label: 'Login',             color: 'text-blue-600',   bg: 'bg-blue-100 dark:bg-blue-900/30' },
  logout:             { label: 'Logout',            color: 'text-slate-600',  bg: 'bg-slate-100 dark:bg-slate-800' },
  login_failed:       { label: 'Login Falhou',      color: 'text-red-600',    bg: 'bg-red-100 dark:bg-red-900/30' },
  promob_xml_import:  { label: 'Import XML',        color: 'text-green-600',  bg: 'bg-green-100 dark:bg-green-900/30' },
  promob_api_sync:    { label: 'Sync API',          color: 'text-teal-600',   bg: 'bg-teal-100 dark:bg-teal-900/30' },
  production_create:  { label: 'Produção',          color: 'text-orange-600', bg: 'bg-orange-100 dark:bg-orange-900/30' },
  lot_update:         { label: 'Lote',              color: 'text-indigo-600', bg: 'bg-indigo-100 dark:bg-indigo-900/30' },
  step_finish:        { label: 'Etapa Concluída',   color: 'text-emerald-600',bg: 'bg-emerald-100 dark:bg-emerald-900/30' },
  package_close:      { label: 'Embalagem',         color: 'text-violet-600', bg: 'bg-violet-100 dark:bg-violet-900/30' },
  shipment_dispatch:  { label: 'Expedição',         color: 'text-purple-600', bg: 'bg-purple-100 dark:bg-purple-900/30' },
  report_export:      { label: 'Relatório',         color: 'text-amber-600',  bg: 'bg-amber-100 dark:bg-amber-900/30' },
  backup_download:    { label: 'Backup',            color: 'text-cyan-600',   bg: 'bg-cyan-100 dark:bg-cyan-900/30' },
  google_drive_archive_sync: { label: 'Arquivo Drive', color: 'text-emerald-600', bg: 'bg-emerald-100 dark:bg-emerald-900/30' },
  user_update:        { label: 'Usuário',           color: 'text-pink-600',   bg: 'bg-pink-100 dark:bg-pink-900/30' },
  permission_change:  { label: 'Permissão',         color: 'text-red-600',    bg: 'bg-red-100 dark:bg-red-900/30' },
  api_config_change:  { label: 'Config. API',       color: 'text-amber-600',  bg: 'bg-amber-100 dark:bg-amber-900/30' },
};

export default function SystemLogs({ embedded = false }) {
  const { user } = useAuth();
  const {context:sector}=useSectorWorkspace();
  const scope=`${sector?.id}:${sector?.generation}:${user?.id}:${user?.permission_version}`;
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [successFilter, setSuccessFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const invalidPeriod = Boolean(dateFrom && dateTo && dateFrom > dateTo);
  const [expandedId, setExpandedId] = useState(null);
  const [page, setPage] = useState(0);
  const PAGE_SIZE = SYSTEM_LOG_PAGE_SIZE;
  const settledSearch=useDebouncedLogSearch(search);
  const {data:result,isPending:isLoading,isFetching,error,refetch}=useQuery({
    queryKey:['system-audit-logs',scope,settledSearch,actionFilter,successFilter,dateFrom,dateTo,page],
    queryFn:({signal})=>readSystemLogsPage({search:settledSearch,action:actionFilter,success:successFilter,dateFrom,dateTo,page,signal}),
    enabled:Boolean(sector?.id && user?.id && !invalidPeriod),retry:false,staleTime:15000,refetchOnWindowFocus:false,
  });
  const logs=result?.rows || [];
  const details=useQuery({queryKey:['system-audit-log-detail',scope,expandedId],queryFn:({signal})=>readSystemLogDetails(expandedId,signal),enabled:Boolean(expandedId && logs.some(log=>log.id===expandedId)),retry:false,staleTime:60000});

  const loadAuditReport = async () => {
    const result = await fetchSystemAuditReportRows({ search, action: actionFilter, success: successFilter, dateFrom, dateTo });
    return createSystemAuditReportDefinition({
      ...result,
      filters: { search, action: actionFilter, success: successFilter, dateFrom, dateTo },
      generatedBy: user?.name || user?.email || '',
    });
  };

  const actionInfo = (action) => ACTION_LABELS[action] || { label: action, color: 'text-muted-foreground', bg: 'bg-secondary/60' };

  return (
    <div className={embedded ? 'reference-page reference-system-logs space-y-4' : 'reference-page reference-system-logs p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto space-y-4'}>
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <PageHeader
          eyebrow="Configurações"
          title="Logs do Sistema"
          description="Histórico de auditoria completo — todas as ações registradas para rastreabilidade e conformidade."
          icon={Shield}
        />
        <div className="flex gap-2">
          <Button variant="outline" size="sm" className="gap-2" onClick={() => refetch()}>
            <RefreshCw className={cn('w-3.5 h-3.5', isFetching && 'animate-spin')} /> Atualizar
          </Button>
          <ExportReportMenu disabled={isFetching || Boolean(error) || invalidPeriod} getReport={loadAuditReport} formats={['xlsx', 'csv']} className="h-9 rounded-lg text-xs" />
        </div>
      </div>

      {/* ── Filtros ────────────────────────────────────────────── */}
      <div className="reference-filter-row reference-surface grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-[1.3fr_1fr_1fr_1.6fr_auto] gap-3">
        <div className="relative"><label className="mb-1.5 block text-xs font-semibold text-muted-foreground" htmlFor="system-log-search">Buscar por usuário ou ID</label>
          <Search className="absolute left-3 bottom-3 w-3.5 h-3.5 text-muted-foreground" />
          <input id="system-log-search"
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(0); }}
            aria-label="Buscar logs por usuário ou ID"
            placeholder="Buscar por usuário, ID…"
            className="w-full pl-9 pr-3 h-9 rounded-lg border border-input bg-card text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
        </div>
        <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">Tipo de ação<select
          aria-label="Ação dos logs"
          value={actionFilter}
          onChange={e => { setActionFilter(e.target.value); setPage(0); }}
          className="h-9 px-3 rounded-lg border border-input bg-card text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        >
          <option value="">Todas as ações</option>
          {Object.entries(ACTION_LABELS).map(([k, v]) => (
            <option key={k} value={k}>{v.label}</option>
          ))}
        </select></label>
        <label className="space-y-1.5 text-xs font-semibold text-muted-foreground">Status<select
          aria-label="Resultado dos logs"
          value={successFilter}
          onChange={e => { setSuccessFilter(e.target.value); setPage(0); }}
          className="h-9 px-3 rounded-lg border border-input bg-card text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
        >
          <option value="">Sucesso e falhas</option>
          <option value="true">✓ Sucesso</option>
          <option value="false">✗ Falhas</option>
        </select></label>
        <div className="min-w-0 space-y-1.5"><span className="block text-xs font-semibold text-muted-foreground">Período</span><div className="grid min-w-0 grid-cols-2 gap-2">
          <input aria-label="Data inicial dos logs" type="date" value={dateFrom} max={dateTo || undefined} onChange={e => { setDateFrom(e.target.value); setPage(0); }} className="h-9 min-w-0 rounded-lg border border-input bg-card px-2 text-xs text-foreground" />
          <input aria-label="Data final dos logs" type="date" value={dateTo} min={dateFrom || undefined} onChange={e => { setDateTo(e.target.value); setPage(0); }} className="h-9 min-w-0 rounded-lg border border-input bg-card px-2 text-xs text-foreground" />
        </div></div>
        <Button variant="outline" size="sm" onClick={() => { setSearch(''); setActionFilter(''); setSuccessFilter(''); setDateFrom(''); setDateTo(''); setPage(0); setExpandedId(null); }}>Limpar filtros</Button>
      </div>

      {invalidPeriod && <p role="alert" className="text-sm text-destructive">A data final deve ser igual ou posterior à data inicial.</p>}
      {error && <div role="alert" className="rounded-xl border border-destructive/30 p-4 text-sm"><p>{error.message}</p><Button variant="outline" size="sm" onClick={()=>refetch()}>Tentar carregar logs novamente</Button></div>}
      {isFetching && !isLoading && <p role="status" className="text-xs text-muted-foreground">Atualizando a página de logs…</p>}
      {/* ── Tabela de Logs ─────────────────────────────────────── */}
      <div className="bg-card border border-border/60 rounded-2xl overflow-hidden">
        <div className="admin-table-scroll">
          {isLoading ? (
            <div className="flex items-center justify-center gap-3 py-16 text-muted-foreground">
              <RefreshCw className="w-5 h-5 animate-spin" /> Carregando logs…
            </div>
          ) : error ? null : logs.length === 0 ? (
            <div className="text-center py-16 text-muted-foreground">
              <Shield className="w-8 h-8 mx-auto mb-3 opacity-40" />
              <p>Nenhum log encontrado</p>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-secondary/30 border-b border-border/60">
                <tr>
                  <th className="w-12" aria-label="Detalhes" />
                  {['Data/Hora', 'Usuário', 'Ação', 'Entidade', 'Status'].map(h => (
                    <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {logs.map(item => {
                  const log={...item,...(details.data?.id===item.id?details.data:{})};
                  const info = actionInfo(log.action);
                  const isExpanded = expandedId === log.id;
                  const ActionIcon = /login|logout|user|permission/.test(log.action) ? UserRound : /backup|drive/.test(log.action) ? Database : /package|shipment/.test(log.action) ? Package : /report/.test(log.action) ? FileText : /api|sync/.test(log.action) ? Send : Settings;
                  return (
                    <Fragment key={log.id}>
                      <tr
                        key={log.id}
                        className="hover:bg-secondary/20 transition-colors cursor-pointer"
                        onClick={() => setExpandedId(isExpanded ? null : log.id)}
                      >
                        <td className="pl-3 pr-1 py-2">
                          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`${isExpanded ? 'Recolher' : 'Detalhes do'} log de ${log.user_name || 'usuário'}`} aria-expanded={isExpanded} aria-controls={`log-detail-${log.id}`} onClick={event => { event.stopPropagation(); setExpandedId(isExpanded ? null : log.id); }}>{isExpanded ? <ChevronUp className="h-4 w-4 text-primary" /> : <ChevronDown className="h-4 w-4 -rotate-90" />}</Button>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-xs text-muted-foreground">
                          {new Date(log.created_at).toLocaleString('pt-BR')}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium text-foreground text-xs">{log.user_name || '—'}</p>
                          <p className="text-[10px] text-muted-foreground">{log.user_email}</p>
                        </td>
                        <td className="px-4 py-3">
                          <span className={cn(
                            'admin-action-badge text-xs font-semibold',
                            info.bg, info.color
                          )}>
                            <ActionIcon aria-hidden="true" />{info.label}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <p className="text-xs text-foreground">{log.entity || '—'}</p>
                          {log.entity_label && (
                            <p className="text-[10px] text-muted-foreground">{log.entity_label}</p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="admin-status" data-tone={log.success === true ? 'success' : log.success === false ? 'danger' : 'neutral'}>{log.success === true ? 'Sucesso' : log.success === false ? 'Falha' : 'Não informado'}</span>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr id={`log-detail-${log.id}`} key={`${log.id}-details`} className="bg-secondary/10">
                          <td colSpan={6} className="px-4 py-3">
                            {details.isPending && <p role="status">Carregando detalhes…</p>}{details.error && <p role="alert">{details.error.message}</p>}
                            <div className="admin-log-detail text-xs">
                              <div><dl><dt>Página</dt><dd>{log.page || 'Não informada'}</dd></dl><p className="mt-3 break-all text-[10px] text-muted-foreground">ID: {log.id}</p></div>
                              <div><dl><dt>Dispositivo</dt><dd>{log.device_id || 'Não informado'}</dd></dl>{log.ip_address && <p className="mt-3 text-muted-foreground">IP: {log.ip_address}</p>}</div>
                              <div className="space-y-1.5"><dl><dt>Mensagem</dt><dd className={log.error_message ? 'text-destructive' : ''}>{log.error_message || (typeof log.metadata?.message === 'string' ? log.metadata.message : '') || (typeof log.metadata?.description === 'string' ? log.metadata.description : '') || (log.success === true ? 'Operação registrada com sucesso.' : 'Consulte os detalhes do registro.')}</dd></dl>
                                {log.metadata && <details><summary>Dados da operação</summary><pre className="mt-2 text-[10px] bg-secondary/60 p-2 rounded-lg overflow-auto max-h-32">{JSON.stringify(log.metadata,null,2)}</pre></details>}
                                {log.old_value && (
                                  <div>
                                    <p className="font-semibold text-muted-foreground mb-1">Valor anterior:</p>
                                    <pre className="text-[10px] bg-secondary/60 p-2 rounded-lg overflow-auto max-h-32">
                                      {JSON.stringify(log.old_value, null, 2)}
                                    </pre>
                                  </div>
                                )}
                                {log.new_value && (
                                  <div>
                                    <p className="font-semibold text-muted-foreground mb-1">Novo valor:</p>
                                    <pre className="text-[10px] bg-secondary/60 p-2 rounded-lg overflow-auto max-h-32">
                                      {JSON.stringify(log.new_value, null, 2)}
                                    </pre>
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Paginação */}
        <div className="admin-pagination border-t border-border/60">
          <p className="text-xs text-muted-foreground">
            {logs.length?`Mostrando ${page * PAGE_SIZE + 1}–${page * PAGE_SIZE + logs.length}`:'Nenhum registro nesta página'}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setPage(p => Math.max(0, p-1))} disabled={page === 0 || isFetching}>
              Anterior
            </Button>
            <span aria-current="page" aria-label={`Página ${page + 1}`}>{page + 1}</span>
            <Button size="sm" variant="outline" onClick={() => setPage(p => p+1)} disabled={!result?.hasMore || isFetching || Boolean(error)}>
              Próxima
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

