import { ReferencePage, ReferencePageHeader } from '@/components/design/ReferencePage';
import '@/components/reports/referenceReports.css';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, CalendarClock, FileBarChart, FileClock, MailCheck, ScrollText, UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { IndustrialModeTabs, IndustrialPageShell } from '@/components/industrial';
import { useAuth } from '@/lib/AuthContext';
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
  const [tab, setTab] = useState('ask');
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
    mutationFn: (payload) => generateOperationalReport({ ...payload, user }),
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
  return (
    <ReferencePage className="report-ai-page">
      <ReferencePageHeader eyebrow="Copilot Industrial" title={tab === 'request' ? previewOpen && report ? 'Prévia do relatório operacional' : 'Solicitar Relatório' : 'Leo Flow Copilot Industrial'} description="Converse sobre produção, investigue melhorias e prepare relatórios com os dados autorizados do sistema." icon={Bot} actions={<>{tab === 'request' && report && <Button variant="outline" onClick={() => setPreviewOpen(value => !value)}>{previewOpen ? 'Editar filtros do relatório' : 'Abrir relatório gerado'}</Button>}{report && <Button variant="outline" onClick={() => setScheduleOpen(true)} disabled={!canManage} className="gap-2"><CalendarClock className="w-4 h-4" />Agendar relatório</Button>}</>} />
      <div className="report-ai-tabs"><IndustrialModeTabs items={tabs} value={tab} onChange={setTab} /></div>
      {tab === 'ask' && <AiConversationPanel key={user?.id} user={user} />}
      {tab === 'request' && <div className="space-y-5"><div hidden={Boolean(previewOpen && report)}><AiReportRequestForm metadata={metadata} loading={generateMutation.isPending} onGenerate={generateMutation.mutate} /></div><div hidden={!previewOpen || !report}><AiReportPreview report={report} onExport={(format) => exportOperationalReport(report, format).catch((error) => toast.error(error.message))} onEmail={() => setEmailOpen(true)} /></div></div>}
      {tab === 'history' && <AiReportHistory items={historyQuery.data?.data} warning={historyQuery.data?.warning} />}
      {tab === 'deliveries' && <AiLogsPanel title="Envios de relatórios" items={deliveriesQuery.data?.data} warning={deliveriesQuery.data?.warning} />}
      {tab === 'managers' && <AiRecipientsManager items={recipientsQuery.data?.data} warning={recipientsQuery.data?.warning} />}
      {tab === 'logs' && <AiLogsPanel items={logsQuery.data?.data} warning={logsQuery.data?.warning} />}
      <AiEmailDialog open={emailOpen} onOpenChange={setEmailOpen} report={report} recipients={recipientsQuery.data?.data || []} onSend={emailMutation.mutate} sending={emailMutation.isPending} />
      <AiScheduleDialog open={scheduleOpen} onOpenChange={setScheduleOpen} report={report} recipients={recipientsQuery.data?.data || []} onSave={scheduleMutation.mutate} />
    </ReferencePage>
  );
}
