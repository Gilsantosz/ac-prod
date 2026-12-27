import '@/styles/settings-quality.css';
import { visibleAccounts } from '@/lib/accounts';
import '@/styles/report-delivery-v3.css';
import WhatsAppReportControls from './WhatsAppReportControls';
import ReportChannelIcon from './ReportChannelIcon';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/lib/localDb';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useSearchParams } from 'react-router-dom';
import { useReportContacts, useReportGroupMembers } from '@/hooks/useReportContacts';
import EmailScheduleForm from './EmailScheduleForm';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@/components/ui/alert-dialog';
import ReportAutomationControl from './ReportAutomationControl';
import { toast } from 'sonner';
import { Loader2, Plus, Calendar, Clock, FileText, Users, Send, Mail, Trash2, Edit3 } from 'lucide-react';
import TelegramReportControls from './TelegramReportControls';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { useCells } from '@/hooks/useCells';

const REPORT_TYPES = [
  { value: 'daily_production', label: 'Produção Diária' },
  { value: 'shift_closure', label: 'Fechamento de Turno' },
  { value: 'oee', label: 'Análise de OEE' },
  { value: 'traceability_pending', label: 'Rastreabilidade Pendente' },
  { value: 'lots_delayed', label: 'Lotes em Atraso' },
  { value: 'packaging_pending', label: 'Embalagem Pendente' },
  { value: 'shipping_pending', label: 'Expedição Pendente' },
  { value: 'executive_summary', label: 'Resumo Executivo' },
];

const FREQUENCIES = [
  { value: 'daily', label: 'Diário' },
  { value: 'workdays', label: 'Dias Úteis' },
  { value: 'weekly', label: 'Semanal' },
  { value: 'monthly', label: 'Mensal' },
];

const FORMATS = [
  { value: 'pdf', label: 'PDF (Anexo)' },
  { value: 'xlsx', label: 'Excel (Anexo)' },
  { value: 'csv', label: 'CSV (Anexo)' },
  { value: 'email_html', label: 'Corpo do E-mail (HTML)' },
];

const emptySchedule = {
  name: '',
  report_type: 'daily_production',
  report_types: ['daily_production'],
  time_local: '07:00:00',
  frequency: 'daily',
  format: 'email_html',
  cell_filter: [],
  recipient_profile_ids: [],
  recipient_contact_ids: [],
  recipient_group_ids: [],
  enabled: true,
};

function EmailReportSchedulesManager({initialGroup,onManageContacts,onManageGroups,channelSelector}) {
  const qc = useQueryClient();
  const { activeCells } = useCells();
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(initialGroup ? {...emptySchedule,name:`Resumo diário · ${initialGroup.name}`,recipient_group_ids:[initialGroup.id]} : emptySchedule);
  const [showForm, setShowForm] = useState(true);
  const contacts=useReportContacts();
  const memberQuery=useReportGroupMembers(contacts.data?.groups || []);
  const [deleting,setDeleting]=useState(null);
  const [testingId, setTestingId] = useState(null);

  // Queries
  const { data: schedules = [], isLoading, error: schedulesError, refetch: refetchSchedules } = useQuery({
    queryKey: ['reportSchedules', getWorkspaceContext()?.id],
    queryFn: () => base44.entities.ReportSchedule.list('-created_at'),
  });

  const { data: users = [] } = useQuery({
    queryKey: ['users', getWorkspaceContext()?.id],
    queryFn: async () => visibleAccounts(await base44.entities.User.list('-created_date', 500)),
    initialData: [],
  });

  const { data: groups = [] } = useQuery({
    queryKey: ['emailRecipientGroups', getWorkspaceContext()?.id],
    queryFn: () => base44.entities.EmailRecipientGroup.list('-created_at'),
    initialData: [],
  });


  // Mutations
  const saveSchedule = useMutation({
    mutationFn: (payload) => {
      const formatted = {
        ...payload,
        // Garante formato TIME correto (HH:MM:SS)
        time_local: payload.time_local.length === 5 ? `${payload.time_local}:00` : payload.time_local,
        extra_emails: [],
        report_types: payload.report_types || [payload.report_type || 'daily_production'],
        recipient_group_ids: payload.recipient_group_ids || [],
      };
      return editing
        ? base44.entities.ReportSchedule.update(editing.id, formatted)
        : base44.entities.ReportSchedule.create(formatted);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reportSchedules', getWorkspaceContext()?.id] });
      toast.success(editing ? 'Agendamento atualizado!' : 'Agendamento criado com sucesso!');
      setEditing(null);
      setForm(emptySchedule);
      setShowForm(false);
    },
    onError: (e) => toast.error(e?.message || 'Erro ao salvar agendamento'),
  });

  const deleteSchedule = useMutation({
    mutationFn: (id) => base44.entities.ReportSchedule.delete(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reportSchedules', getWorkspaceContext()?.id] });
      toast.success('Agendamento excluído.');
    },
    onError: () => toast.error('Falha ao excluir agendamento'),
  });

  const toggleScheduleStatus = useMutation({
    mutationFn: ({ id, enabled }) => base44.entities.ReportSchedule.update(id, { enabled }),
    onSuccess: async (_, { enabled }) => {
      await qc.invalidateQueries({ queryKey: ['reportSchedules', getWorkspaceContext()?.id] });
      toast.success(enabled ? 'Envio automático ativado para o horário programado.' : 'Envio automático pausado.');
    },
    onError: () => toast.error('Não foi possível alterar o envio automático. Tente novamente.'),
  });

  const handleEdit = (s) => {
    setEditing(s);
    const initialReportTypes = s.report_types && s.report_types.length > 0
      ? s.report_types
      : (s.report_type ? [s.report_type] : ['daily_production']);
    setForm({
      name: s.name,
      report_type: initialReportTypes[0] || 'daily_production',
      report_types: initialReportTypes,
      time_local: (s.time_local || '07:00').slice(0, 5),
      frequency: s.frequency,
      format: s.format,
      cell_filter: s.cell_filter || [],
      recipient_profile_ids: s.recipient_profile_ids || [],
      recipient_contact_ids: s.recipient_contact_ids || [],
      recipient_group_ids: s.recipient_group_ids || [],
      period_mode: s.period_mode || 'current_day',
      filter_snapshot: s.filter_snapshot || {},
      shift_filter: s.shift_filter || [],
      enabled: s.enabled ?? true,
    });
    setShowForm(true);
  };

  const handleSendTest = async (id) => {
    if (testingId) return;
    setTestingId(id);
    try {
      // Invoca a edge function de envio de relatórios em modo de teste
      const { data, error } = await base44.functions.invoke('send-scheduled-reports', {
        body: { scheduleId: id, test: true }
      });
      if (error) throw error;
      if (data?.success !== true || data?.processed?.some(item => item.success !== true)) throw new Error(data?.processed?.find(item => !item.success)?.error || 'Uma entrega falhou. Confira o histórico.');
      toast.success('Relatório aceito pelo provedor. Confira o histórico.');
    } catch (err) {
      toast.error('Erro ao enviar relatório de teste: ' + (err.message || err));
    } finally {
      setTestingId(null);
    }
  };

  return (
    <div className="reference-report-workspace reference-report-email">
      <section className="reference-report-config reference-surface space-y-4">{channelSelector}<div className="flex flex-wrap items-center justify-between gap-3"><h3 className="flex items-center gap-2 text-balance font-semibold"><Mail className="size-4 text-primary"/>E-mail · {getWorkspaceContext()?.name}</h3><div className="flex flex-wrap gap-2"><Button onClick={()=>{setForm(emptySchedule);setEditing(null);setShowForm(true);}}><Plus className="mr-2 size-4"/>Novo envio por e-mail</Button>{onManageContacts && <Button variant="outline" onClick={onManageContacts}>Destinatários</Button>}{onManageGroups && <Button variant="outline" onClick={onManageGroups}>Grupos de contatos</Button>}</div></div>
      {showForm && <div className="report-inline-form space-y-4" role="region" aria-label={editing ? 'Editar envio por e-mail' : 'Novo envio por e-mail'}><div className="border-t pt-4"><h3 className="font-bold">{editing ? 'Editar envio por e-mail' : 'Configuração do envio (E-mail)'}</h3><p className="mt-1 text-xs text-muted-foreground">Escolha os contatos e as opções deste setor.</p></div>{contacts.isPending?<p>Carregando contatos…</p>:contacts.error?<div className="space-y-3"><p role="alert">{contacts.error.message}</p><Button onClick={()=>contacts.refetch()}>Tentar novamente</Button></div>:<EmailScheduleForm form={form} setForm={setForm} data={contacts.data} members={memberQuery.data || []} membersKnown={!contacts.data.groups?.length || memberQuery.isSuccess} activeCells={activeCells} types={REPORT_TYPES} frequencies={FREQUENCIES} formats={FORMATS} busy={saveSchedule.isPending} error={saveSchedule.error?.message} onCancel={()=>{setShowForm(false);setEditing(null);}} onSave={()=>saveSchedule.mutate(form)}/>}</div>}


</section>
      <section className="reference-report-preview reference-surface space-y-4" aria-label="Prévia da configuração de e-mail"><h3 className="text-sm font-bold">Prévia do envio por e-mail</h3><p className="text-xs text-muted-foreground">Configuração em revisão; nenhum envio é disparado por esta prévia.</p><dl className="space-y-3 text-sm">{[['Nome', form.name || 'Preencha o nome do envio'], ['Relatório', (form.report_types || []).map(id => REPORT_TYPES.find(type => type.value === id)?.label || id).join(', ')], ['Frequência', FREQUENCIES.find(item => item.value === form.frequency)?.label], ['Horário de Brasília', form.time_local?.slice(0, 5)], ['Formato', FORMATS.find(item => item.value === form.format)?.label], ['Destinatários selecionados', (form.recipient_profile_ids?.length || 0) + (form.recipient_contact_ids?.length || 0) + (form.recipient_group_ids?.length || 0)]].map(([label,value]) => <div key={label} className="border-b border-border/50 pb-2"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 break-words font-semibold">{value}</dd></div>)}</dl></section>
      <section className="reference-report-active reference-surface space-y-4"><h3 className="text-sm font-bold">Agendamentos de e-mail</h3>
      {schedulesError ? <div role="alert" className="space-y-3 text-sm"><p>Não foi possível carregar os agendamentos de e-mail.</p><Button variant="outline" onClick={() => refetchSchedules()}>Tentar novamente</Button></div> : isLoading ? (
        <div className="flex justify-center items-center py-12">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
        </div>
      ) : schedules.filter(s=>s.channel!=='telegram').length === 0 ? (
        <Card className="p-8 text-center text-muted-foreground border-dashed border-border/80">
          Nenhum envio por e-mail. Clique em "Novo envio por e-mail" para começar.
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {schedules.filter(s => s.channel !== 'telegram').map((s) => {
            const scheduleReportTypes = s.report_types && s.report_types.length > 0
              ? s.report_types
              : (s.report_type ? [s.report_type] : []);
            const reportTypesLabels = scheduleReportTypes
              .map((t) => REPORT_TYPES.find((rt) => rt.value === t)?.label || t)
              .join(', ');
            const frequencyLabel = FREQUENCIES.find((f) => f.value === s.frequency)?.label || s.frequency;
            const formatLabel = FORMATS.find((f) => f.value === s.format)?.label || s.format;

            // Encontrar nomes dos destinatários
            const recipientNames = (s.recipient_profile_ids || [])
              .map((id) => users.find((u) => u.id === id)?.name || 'Usuário')
              .filter(Boolean).concat((s.recipient_contact_ids || []).map(id=>contacts.data?.contacts?.find(c=>c.id===id)?.name || 'Contato por celular'));

            return (
              <Card key={s.id} className="p-4 sm:p-5 border-border/60 flex flex-col justify-between gap-4 shadow-sm hover:border-border transition-colors">
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h4 className="font-semibold text-foreground text-base leading-none">{s.name}</h4>
                  </div>

                  <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-primary" />
                      {reportTypesLabels} ({formatLabel})
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-primary" />
                      {frequencyLabel}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-primary" />
                      {s.time_local?.slice(0, 5) || '—'} (Brasília)
                    </span>
                  </div>

                  {/* Detalhes de Destinatários e Células */}
                  <div className="space-y-1">
                    {recipientNames.length > 0 && (
                      <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5" />
                        Destinatários: <span className="font-medium text-foreground">{recipientNames.join(', ')}</span>
                      </p>
                    )}
                    {s.recipient_group_ids && s.recipient_group_ids.length > 0 && (
                      <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-indigo-500" />
                        Grupos: <span className="font-medium text-foreground">
                          {s.recipient_group_ids.map((id) => groups.find((g) => g.id === id)?.name).filter(Boolean).join(', ')}
                        </span>
                      </p>
                    )}
                    {s.cell_filter && s.cell_filter.length > 0 && (
                      <p className="text-xs text-muted-foreground">
                        Filtro de células: <span className="font-medium text-foreground">{(s.cell_filter).join(', ')}</span>
                      </p>
                    )}
                  </div>
                </div>

                <ReportAutomationControl id={s.id} name={s.name} enabled={s.enabled ?? true} disabled={toggleScheduleStatus.isPending} onToggle={() => toggleScheduleStatus.mutate({ id: s.id, enabled: !(s.enabled ?? true) })} />
                <div className="flex items-center justify-end gap-3 shrink-0">

                  <div className="flex gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1 text-xs"
                      onClick={() => handleSendTest(s.id)}
                      disabled={Boolean(testingId)}
                    >
                      {testingId === s.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      Enviar agora
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      className="w-8 h-8 rounded-lg"
                      aria-label={`Editar envio ${s.name}`}
                      onClick={() => handleEdit(s)}
                    >
                      <Edit3 className="w-4 h-4 text-muted-foreground hover:text-foreground" />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon"
                      className="w-8 h-8 rounded-lg hover:bg-destructive/10 hover:border-destructive/30"
                      aria-label={`Excluir envio ${s.name}`}
                      onClick={()=>setDeleting(s)}
                    >
                      <Trash2 className="w-4 h-4 text-muted-foreground hover:text-destructive transition-colors" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      </section>
      <AlertDialog open={Boolean(deleting)} onOpenChange={open=>!deleteSchedule.isPending && !open && setDeleting(null)}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Excluir envio {deleting?.name}?</AlertDialogTitle><AlertDialogDescription>O agendamento será removido. O histórico de entregas será preservado.</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel disabled={deleteSchedule.isPending}>Cancelar</AlertDialogCancel><AlertDialogAction disabled={deleteSchedule.isPending} onClick={e=>{e.preventDefault();deleteSchedule.mutate(deleting.id,{onSuccess:()=>setDeleting(null)});}}>Excluir envio</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    </div>
  );
}

export default function ReportSchedulesManager({initialGroup=null,onManageContacts,onManageGroups}) {
  const [params,setParams]=useSearchParams();
  const channel=['email','whatsapp'].includes(params.get('channel'))?params.get('channel'):'telegram';
  const context=getWorkspaceContext();
  const channelSelector = <div className="reference-channel-selector space-y-3"><h3 className="text-sm font-bold">Canal de entrega</h3><p className="text-xs text-muted-foreground">E-mail, Telegram e WhatsApp no mesmo painel.</p><Tabs value={channel} onValueChange={value=>{const next=new URLSearchParams(params);next.set('channel',value);next.delete('group');setParams(next,{replace:true});}}><TabsList className="grid h-auto w-full grid-cols-3 gap-1 bg-secondary/20"><TabsTrigger value="telegram" data-channel="telegram" aria-controls={undefined}><ReportChannelIcon channel="telegram"/>Telegram</TabsTrigger><TabsTrigger value="email" data-channel="email" aria-controls={undefined}><ReportChannelIcon channel="email"/>E-mail</TabsTrigger><TabsTrigger value="whatsapp" data-channel="whatsapp" aria-controls={undefined}><ReportChannelIcon channel="whatsapp"/>WhatsApp</TabsTrigger></TabsList></Tabs><p className="text-xs text-muted-foreground">Cada canal mantém sua configuração e seus envios. No WhatsApp, confira a prévia antes de enviar pelo LeoFlow.</p></div>;
  return <div className="reference-reports space-y-4">{channel==='whatsapp'?<WhatsAppReportControls key={`${context?.id}:${initialGroup?.id || ''}`} workspace channelSelector={channelSelector} initialGroup={initialGroup} onManageContacts={onManageContacts} onManageGroups={onManageGroups}/>:channel==='telegram'?<TelegramReportControls key={`${context?.id}:${initialGroup?.id || ''}`} workspace channelSelector={channelSelector} initialGroup={initialGroup} onManageContacts={onManageContacts} onManageGroups={onManageGroups}/>:<EmailReportSchedulesManager key={`${context?.id}:${initialGroup?.id || ''}`} channelSelector={channelSelector} initialGroup={initialGroup} onManageContacts={onManageContacts} onManageGroups={onManageGroups}/>}</div>;
}
