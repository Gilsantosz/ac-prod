import { ReferencePage, ReferencePageHeader } from '@/components/design/ReferencePage';
import '@/components/reports/referenceReports.css';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, LayoutGrid, CalendarClock, FileBarChart, FileClock, MailCheck, ScrollText, UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { IndustrialPageShell } from '@/components/industrial';
import { useAuth } from '@/lib/AuthContext';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { authorizedPreviewCells, validatePreviewCriteria } from '@/lib/ai/operationalPreviewScope';
import { hasUserPermission } from '@/config/appRoutes';
import { canUseAiOperations, fetchAiMetadata } from '@/lib/ai/aiContextService';
import { generateOperationalReport, listReportJobs, createScheduledReport } from '@/lib/ai/aiReportService';
import { listEmailLogs, listReportRecipients, sendReportEmail } from '@/lib/ai/aiEmailService';
import { listAiLogs } from '@/lib/ai/aiAuditService';
import { exportOperationalReport } from '@/lib/reports/reportExportService';
import AiConversationPanel from '@/components/ai/AiConversationPanel';
import AiEmailDialog from '@/components/ai/AiEmailDialog';
import AiLogsPanel from '@/components/ai/AiLogsPanel';
import AiRecipientsManager from '@/components/ai/AiRecipientsManager';
import AiReportHistory from '@/components/ai/AiReportHistory';
import AiReportPreview from '@/components/ai/AiReportPreview';
import AiReportRequestForm from '@/components/ai/AiReportRequestForm';
import AiScheduleDialog from '@/components/ai/AiScheduleDialog';

const tabs = [
  { value: 'ask', label: 'Perguntar à IA', icon: Bot },
  { value: 'request', label: 'Solicitar Relatório', icon: FileBarChart },
  { value: 'history', label: 'Relatórios Gerados', icon: FileClock },
  { value: 'deliveries', label: 'Envios', icon: MailCheck },
  { value: 'managers', label: 'Gestores', icon: UsersRound },
  { value: 'logs', label: 'Logs', icon: ScrollText },
];

export default function AiOperations() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = tabs.some(item => item.value === params.get('tab')) ? params.get('tab') : 'ask';
  const setTab = value => setParams(current => { const next = new URLSearchParams(current); next.set('tab', value); return next; });
  const { context: sector } = useSectorWorkspace();
  const fromPreview = params.get('source') === 'operational-preview';
  let initialFilters, previewError = '';
  if (fromPreview) {
    try { initialFilters = validatePreviewCriteria({ user, sector, sectorId:params.get('sector'), startDate:params.get('from'), endDate:params.get('to'), cells:params.getAll('cell') }); }
    catch (error) { previewError = error.message; }
  }
  const [report, setReport] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const canManage = hasUserPermission(user, 'schedule_reports');

  const metadataQuery = useQuery({ queryKey: ['ai-metadata', user?.id], queryFn: () => fetchAiMetadata(user), enabled: !!user });
  const historyQuery = useQuery({ queryKey: ['ai-report-jobs'], queryFn: () => listReportJobs(), enabled: tab === 'history' });
  const recipientsQuery = useQuery({ queryKey: ['ai-report-recipients'], queryFn: listReportRecipients, enabled: ['request', 'managers'].includes(tab) || emailOpen || scheduleOpen });
  const deliveriesQuery = useQuery({ queryKey: ['ai-email-logs'], queryFn: listEmailLogs, enabled: tab === 'deliveries' });
  const logsQuery = useQuery({ queryKey: ['ai-system-logs'], queryFn: () => listAiLogs(), enabled: tab === 'logs' });

  const generateMutation = useMutation({
    mutationFn: (payload) => generateOperationalReport({ ...payload, user, previewOrigin:fromPreview ? {sectorId:params.get('sector')} : null }),
    onSuccess: (generated) => {
      setReport(generated); setPreviewOpen(true);
      queryClient.invalidateQueries({ queryKey: ['ai-report-jobs'] });
      toast.success('Relatório gerado com dados reais do período.');
    },
    onError: (error) => toast.error(error.message),
  });
  const emailMutation = useMutation({
    mutationFn: sendReportEmail,
    onSuccess: (response) => { setEmailOpen(false); queryClient.invalidateQueries({ queryKey: ['ai-email-logs'] }); toast.success(response?.message || 'Relatório enviado e registrado.'); },
    onError: (error) => toast.error(error.message),
  });
  const scheduleMutation = useMutation({
    mutationFn: (payload) => createScheduledReport(payload, user),
    onSuccess: () => { setScheduleOpen(false); toast.success('Agendamento criado.'); },
    onError: (error) => toast.error(error.message),
  });

  if (!canUseAiOperations(user)) {
    return <IndustrialPageShell><div className="border border-amber-300 bg-amber-50 dark:bg-amber-950/20 rounded-md p-5"><h1 className="text-lg font-bold">Acesso restrito</h1><p className="text-sm text-muted-foreground mt-1">Solicite a permissão IA Operacional ou Relatórios ao administrador.</p></div></IndustrialPageShell>;
  }

  const metadata = metadataQuery.data || { cells: [], operators: [], managers: [] };
  const authorizedCells = fromPreview ? authorizedPreviewCells(user, sector) : null;
  const requestMetadata = authorizedCells ? { ...metadata, cells: (sector?.cells || []).filter(row=>authorizedCells.includes(row.name)) } : metadata;
  const showingReport = tab === 'request' && previewOpen && report;
  return (
    <ReferencePage className={showingReport ? 'report-ai-page ai-operational-workspace' : 'report-ai-page'}>
      {showingReport && <header className="ai-operational-head"><span className="ai-operational-app-icon"><LayoutGrid /></span><div><p>Copilot Industrial — Solicitar relatório</p><h1>Prévia do relatório operacional</h1></div><div className="ai-operational-filters"><button type="button" onClick={()=>setPreviewOpen(false)}>{(report.filters?.startDate || '').split('-').reverse().join('/')} – {(report.filters?.endDate || '').split('-').reverse().join('/')}</button><button type="button" onClick={()=>setPreviewOpen(false)}>{report.filters?.cells?.join(', ') || 'Todas as células'}</button><Button variant="outline" onClick={()=>setPreviewOpen(false)}>Editar filtros do relatório</Button></div></header>}
      {!showingReport && <ReferencePageHeader eyebrow="Copilot Industrial" title={tab === 'request' ? previewOpen && report ? 'Prévia do relatório operacional' : 'Solicitar Relatório' : 'Leo Flow Copilot Industrial'} description="Converse sobre produção, investigue melhorias e prepare relatórios com os dados autorizados do sistema." icon={Bot} actions={<><Button variant="outline" asChild><Link to="/relatorio-operacional"><FileBarChart className="mr-1 h-4 w-4" />Prévia do relatório operacional</Link></Button>{tab === 'request' && report && <Button variant="outline" onClick={() => setPreviewOpen(value => !value)}>{previewOpen ? 'Editar filtros do relatório' : 'Abrir relatório gerado'}</Button>}{report && <Button variant="outline" onClick={() => setScheduleOpen(true)} disabled={!canManage} className="gap-2"><CalendarClock className="w-4 h-4" />Agendar relatório</Button>}</>} />}
      {/* Todas as seções visíveis, sem rolagem horizontal: 3 colunas no celular, 6 em telas largas. */}
      {!showingReport && <nav aria-label="Seções do Copilot" className="grid grid-cols-3 gap-1.5 rounded-2xl border border-border bg-card p-1.5 lg:grid-cols-6">
        {tabs.map(({ value, label, icon: Icon }) => <button key={value} type="button" aria-current={tab === value ? 'page' : undefined} onClick={() => setTab(value)} className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-center text-xs font-semibold leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:gap-2 sm:text-sm ${tab === value ? 'border-emerald-600/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-transparent text-muted-foreground hover:bg-secondary hover:text-foreground'}`}><Icon aria-hidden="true" className="h-4 w-4 shrink-0" /><span>{label}</span></button>)}
      </nav>}
      {tab === 'ask' && <AiConversationPanel key={user?.id} user={user} />}
      {tab === 'request' && <div className="space-y-5"><div hidden={Boolean(previewOpen && report)}> {previewError ? <section className="ai-preview-notice" role="alert">{previewError}<Button asChild variant="outline"><Link to="/relatorio-operacional">Voltar à prévia</Link></Button></section> : <AiReportRequestForm key={fromPreview ? params.toString() : 'standard'} fromPreview={fromPreview} initialFilters={initialFilters} metadata={requestMetadata} loading={generateMutation.isPending} onGenerate={generateMutation.mutate} />}</div><div hidden={!previewOpen || !report}><AiReportPreview report={report} onExport={(format) => exportOperationalReport(report, format).catch((error) => toast.error(error.message))} onEmail={() => setEmailOpen(true)} /></div></div>}
      {tab === 'history' && <AiReportHistory items={historyQuery.data?.data} warning={historyQuery.data?.warning} />}
      {tab === 'deliveries' && <AiLogsPanel title="Envios de relatórios" items={deliveriesQuery.data?.data} warning={deliveriesQuery.data?.warning} />}
      {tab === 'managers' && <AiRecipientsManager items={recipientsQuery.data?.data} warning={recipientsQuery.data?.warning} />}
      {tab === 'logs' && <AiLogsPanel items={logsQuery.data?.data} warning={logsQuery.data?.warning} />}
      {showingReport && <footer className="ai-operational-footer"><Button variant="outline" size="sm" onClick={()=>{ setPreviewOpen(false); setTab('ask'); }}>Voltar ao Copilot</Button><Button variant="outline" size="sm" onClick={()=>setScheduleOpen(true)} disabled={!canManage}><CalendarClock />Agendar relatório</Button></footer>}
      <AiEmailDialog open={emailOpen} onOpenChange={setEmailOpen} report={report} recipients={recipientsQuery.data?.data || []} onSend={emailMutation.mutate} sending={emailMutation.isPending} />
      <AiScheduleDialog open={scheduleOpen} onOpenChange={setScheduleOpen} report={report} recipients={recipientsQuery.data?.data || []} onSave={scheduleMutation.mutate} />
    </ReferencePage>
  );
}
