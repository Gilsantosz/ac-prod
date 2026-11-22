import RecentActivitySessions from '@/components/auth/RecentActivitySessions';
import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { useDebouncedLogSearch } from '@/hooks/useDebouncedLogSearch';
import { readSystemLogsPage, readSystemLogDetails, SYSTEM_LOG_PAGE_SIZE } from '@/lib/auditLogPageService';
import { ReferencePageHeader as PageHeader } from '@/components/design/ReferencePage';
import { Button } from '@/components/ui/button';
import {
  Shield, RefreshCw, Search, ChevronDown, ChevronRight, LayoutGrid, ArrowUpDown,
  UserRound, FileText, Database, Package, Settings, ArrowLeftRight, ChartColumn, CircleAlert, FileCode2, LogOut, BadgeCheck, Layers,
} from 'lucide-react';
import { RecordsPager, LOG_VIEW_SIZE, batchForLogPage, logPageSlice, formatRecordDate } from '@/components/records/RecordsPager';
import '@/styles/settings-quality.css';
import '@/styles/admin-reference-v3.css';
import '@/styles/records-reference.css';
import RecordDateInput from '@/components/records/RecordDateInput';
import { cn } from '@/lib/utils';
import { useAuth } from '@/lib/AuthContext';
import ExportReportMenu from '@/components/reports/ExportReportMenu';
import { fetchSystemAuditReportRows } from '@/lib/reports/auditReportData';
import { createSystemAuditReportDefinition } from '@/lib/reports/auditReportDefinitions';

const ACTION_LABELS = {
  page_access: { label: 'Visualização de página', color: 'text-blue-600', bg: 'bg-blue-100' },
  session_resumed: { label: 'Sessão retomada', color: 'text-blue-600', bg: 'bg-blue-100' },
  login:              { label: 'Login',             color: 'text-blue-600',   bg: 'bg-blue-100 dark:bg-blue-900/30' },
  logout:             { label: 'Logout',            color: 'text-slate-600',  bg: 'bg-slate-100 dark:bg-slate-800' },
  login_failed:       { label: 'Falha de login',      color: 'text-red-600',    bg: 'bg-red-100 dark:bg-red-900/30' },
  promob_xml_import:  { label: 'Importação XML',        color: 'text-green-600',  bg: 'bg-green-100 dark:bg-green-900/30' },
  promob_api_sync:    { label: 'Integração via API',          color: 'text-teal-600',   bg: 'bg-teal-100 dark:bg-teal-900/30' },
  production_create:  { label: 'Produção',          color: 'text-orange-600', bg: 'bg-orange-100 dark:bg-orange-900/30' },
  lot_update:         { label: 'Lote',              color: 'text-indigo-600', bg: 'bg-indigo-100 dark:bg-indigo-900/30' },
  step_finish:        { label: 'Etapa Concluída',   color: 'text-emerald-600',bg: 'bg-emerald-100 dark:bg-emerald-900/30' },
  package_close:      { label: 'Embalagem',         color: 'text-violet-600', bg: 'bg-violet-100 dark:bg-violet-900/30' },
  shipment_dispatch:  { label: 'Expedição',         color: 'text-purple-600', bg: 'bg-purple-100 dark:bg-purple-900/30' },
  report_export:      { label: 'Geração de relatório', color: 'text-amber-600',  bg: 'bg-amber-100 dark:bg-amber-900/30' },
  backup_download:    { label: 'Backup',            color: 'text-cyan-600',   bg: 'bg-cyan-100 dark:bg-cyan-900/30' },
  google_drive_archive_sync: { label: 'Arquivo Drive', color: 'text-emerald-600', bg: 'bg-emerald-100 dark:bg-emerald-900/30' },
  user_update:        { label: 'Alteração de usuário', color: 'text-pink-600',   bg: 'bg-pink-100 dark:bg-pink-900/30' },
  permission_change:  { label: 'Permissão',         color: 'text-red-600',    bg: 'bg-red-100 dark:bg-red-900/30' },
  api_config_change:  { label: 'Config. API',       color: 'text-amber-600',  bg: 'bg-amber-100 dark:bg-amber-900/30' },
};

const ACTION_ICONS = {
  login:UserRound, logout:LogOut, login_failed:CircleAlert, promob_xml_import:FileCode2, promob_api_sync:ArrowLeftRight,
  production_create:Settings, lot_update:Layers, step_finish:BadgeCheck, package_close:Package, shipment_dispatch:Package,
  report_export:ChartColumn, backup_download:Database, google_drive_archive_sync:Database, user_update:UserRound,
  permission_change:Shield, api_config_change:Settings,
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
  const [ascending, setAscending] = useState(false);
  const batch = batchForLogPage(page, SYSTEM_LOG_PAGE_SIZE);
  const settledSearch=useDebouncedLogSearch(search);
  const {data:result,isPending:isLoading,isFetching,error,refetch}=useQuery({
    queryKey:['system-audit-logs',scope,settledSearch,actionFilter,successFilter,dateFrom,dateTo,ascending,batch],
    queryFn:({signal})=>readSystemLogsPage({search:settledSearch,action:actionFilter,success:successFilter,dateFrom,dateTo,ascending,page:batch,signal}),
    enabled:Boolean(sector?.id && user?.id && !invalidPeriod),retry:false,staleTime:15000,refetchInterval:30000,refetchOnWindowFocus:true,
  });
  const {rows:logs,total,knownPages}=logPageSlice(result,page,SYSTEM_LOG_PAGE_SIZE);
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

  const reset = () => { setSearch(''); setActionFilter(''); setSuccessFilter(''); setDateFrom(''); setDateTo(''); setPage(0); setExpandedId(null); };
  const filtered = Boolean(search || actionFilter || successFilter || dateFrom || dateTo);
  return (
    <div className={`records-screen reference-page reference-system-logs ${embedded ? 'records-embedded' : ''}`}>
      <PageHeader eyebrow="Configurações" title="Logs do Sistema" icon={LayoutGrid} actions={<>
        <Button variant="outline" disabled={isFetching || invalidPeriod} onClick={() => refetch()}><RefreshCw className={cn('size-4',isFetching && 'animate-spin')}/>Atualizar</Button>
        <ExportReportMenu disabled={isFetching || Boolean(error) || invalidPeriod} getReport={loadAuditReport} formats={['xlsx','csv']} className="records-export" />
      </>} />
      <RecentActivitySessions scope={scope} enabled={Boolean(sector?.id && user?.id)} />
      <section className="records-filters records-system-filters" aria-label="Filtros dos logs do sistema">
        <label>Buscar por usuário ou ID<span className="records-search"><Search/><input aria-label="Buscar logs por usuário ou ID" value={search} placeholder="Nome do usuário ou ID do evento" onChange={e=>{setSearch(e.target.value);setPage(0);}} /></span></label>
        <label>Tipo de ação<select aria-label="Ação dos logs" value={actionFilter} onChange={e=>{setActionFilter(e.target.value);setPage(0);}}><option value="">Todas as ações</option>{Object.entries(ACTION_LABELS).map(([k,v])=><option key={k} value={k}>{v.label}</option>)}</select></label>
        <label>Status<select aria-label="Resultado dos logs" value={successFilter} onChange={e=>{setSuccessFilter(e.target.value);setPage(0);}}><option value="">Todos os status</option><option value="true">Sucesso</option><option value="false">Falha</option></select></label>
        <div className="records-field"><span>Período</span><div className="records-date-range"><RecordDateInput label="Data inicial dos logs" empty="Data inicial" value={dateFrom} max={dateTo||undefined} onChange={value=>{setDateFrom(value);setPage(0);}}/><span aria-hidden="true">–</span><RecordDateInput label="Data final dos logs" empty="Data final" value={dateTo} min={dateFrom||undefined} onChange={value=>{setDateTo(value);setPage(0);}}/></div></div>
        {filtered && <button type="button" className="records-filter-reset" onClick={reset}>Limpar filtros</button>}
      </section>
      {invalidPeriod && <p role="alert" className="text-sm text-destructive">A data final deve ser igual ou posterior à data inicial.</p>}
      {error && <div role="alert" className="rounded-xl border border-destructive/30 p-4 text-sm"><p>{error.message}</p><Button variant="outline" size="sm" onClick={()=>refetch()}>Tentar carregar logs novamente</Button></div>}
      {isFetching && !isLoading && <p role="status" className="text-xs text-muted-foreground">Atualizando a página de logs…</p>}
      {/* ── Tabela de Logs ─────────────────────────────────────── */}
      <div className="records-table-card">
        <div className="admin-table-scroll">
          {isLoading && !invalidPeriod ? (
            <div className="flex items-center justify-center gap-3 py-16 text-muted-foreground">
              <RefreshCw className="w-5 h-5 animate-spin" /> Carregando logs…
            </div>
          ) : error || invalidPeriod ? null : (
            <table className="w-full text-sm">
              <thead className="bg-secondary/30 border-b border-border/60">
                <tr>
                  <th className="w-12" aria-label="Detalhes" />
                  {['Data/Hora', 'Usuário', 'Ação', 'Entidade', 'Status'].map(h => (
                    <th key={h} aria-sort={h === 'Data/Hora' ? (ascending ? 'ascending' : 'descending') : undefined} className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      {h === 'Data/Hora' ? <button type="button" className="records-sort" aria-label={ascending ? 'Ordenar pelos logs mais recentes' : 'Ordenar pelos logs mais antigos'} onClick={()=>{setAscending(!ascending);setPage(0);setExpandedId(null);}}>{h}<ArrowUpDown /></button> : h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {logs.length === 0 && <tr><td colSpan={6}><div className="records-empty" role="status"><Shield aria-hidden="true"/><p>Nenhum log encontrado</p>{filtered && <Button size="sm" variant="outline" onClick={reset}>Remover filtros da consulta</Button>}</div></td></tr>}
                {logs.map(item => {
                  const log={...item,...(details.data?.id===item.id?details.data:{})};
                  const info = actionInfo(log.action);
                  const isExpanded = expandedId === log.id;
                  const ActionIcon = ACTION_ICONS[log.action] || FileText;
                  return (
                    <Fragment key={log.id}>
                      <tr
                        key={log.id}
                        data-expanded={isExpanded || undefined} className="hover:bg-secondary/20 transition-colors cursor-pointer"
                        onClick={() => setExpandedId(isExpanded ? null : log.id)}
                      >
                        <td className="pl-3 pr-1 py-2">
                          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" aria-label={`${isExpanded ? 'Recolher' : 'Detalhes do'} log de ${log.user_name || 'usuário'}`} aria-expanded={isExpanded} aria-controls={`log-detail-${log.id}`} onClick={event => { event.stopPropagation(); setExpandedId(isExpanded ? null : log.id); }}>{isExpanded ? <ChevronDown className="h-4 w-4 text-primary" /> : <ChevronRight className="h-4 w-4" />}</Button>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-xs text-muted-foreground">
                          <time dateTime={log.created_at}>{formatRecordDate(log.created_at)}</time>
                        </td>
                        <td className="px-4 py-3">
                          <span title={log.user_email || undefined}>{log.user_name || log.user_email || (log.entity === 'report_schedules' && !log.user_id ? 'Automação de relatórios' : 'Responsável não identificado')}</span>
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

                        </td>
                        <td className="px-4 py-3">
                          <span className="admin-status" data-tone={log.success === true ? 'success' : log.success === false ? 'danger' : 'neutral'}>{log.success === true ? 'Sucesso' : log.success === false ? 'Falha' : 'Não informado'}</span>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr id={`log-detail-${log.id}`} key={`${log.id}-details`} className="bg-secondary/10">
                          <td colSpan={6} className="px-4 py-3">
                            {details.isPending && <p role="status">Carregando detalhes…</p>}{details.error && <p role="alert">{details.error.message}</p>}
                            {details.data && <div className="admin-log-detail records-detail">
                              <div><dl><dt>Página</dt><dd>{log.page || 'Não informada'}</dd></dl></div>
                              <div><dl><dt>Dispositivo</dt><dd>{log.device_id || 'Não informado'}</dd></dl></div>
                              <div><dl><dt>Mensagem</dt><dd>{log.error_message || (typeof log.metadata?.message === 'string' && log.metadata.message) || (typeof log.metadata?.description === 'string' && log.metadata.description) || (log.success === true ? 'Operação registrada com sucesso.' : 'Consulte os dados da operação.')}</dd></dl>
                                <details><summary>Dados da operação</summary>
                                  <dl className="records-technical"><dt>ID do evento</dt><dd>{log.id}</dd>{log.user_email && <><dt>E-mail</dt><dd>{log.user_email}</dd></>}{log.entity_label && <><dt>Entidade</dt><dd>{log.entity_label}</dd></>}{log.ip_address && <><dt>IP</dt><dd>{log.ip_address}</dd></>}</dl>
                                  {[['Metadados',log.metadata],['Valor anterior',log.old_value],['Novo valor',log.new_value]].filter(([,value])=>value != null).map(([label,value])=><div key={label}><strong>{label}</strong><pre>{JSON.stringify(value,null,2)}</pre></div>)}
                                </details>
                              </div>
                            </div>}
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

      </div>
      <RecordsPager page={page} pageSize={LOG_VIEW_SIZE} length={logs.length} total={total} knownPages={knownPages} disabled={isFetching || Boolean(error) || invalidPeriod} onPage={value=>{setPage(value);setExpandedId(null);}}/>
    </div>
  );
}
