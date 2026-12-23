import { useState } from 'react';
import ReportAudiencePicker from './ReportAudiencePicker';
import ReportGroupEditor from './ReportGroupEditor';
import ReportRecipients from './ReportRecipients';
import { selectedReportProfiles } from '@/lib/reportAudience';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Users, Clock, SlidersHorizontal, Loader2 } from 'lucide-react';

const shifts=['1º Turno','2º Turno','3º Turno'];
const selectClass='h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground';
export default function TelegramScheduleForm({draft,setDraft,data,activeCells,members,membersKnown,busy,action,onSave,onCancel,error}) {
  const [groupOpen,setGroupOpen]=useState(false), [contactsOpen,setContactsOpen]=useState(false), [validation,setValidation]=useState('');
  const set=(field,value)=>setDraft(current=>({...current,[field]:value}));
  const toggle=(field,value)=>set(field,(draft[field] || []).includes(value)?draft[field].filter(v=>v!==value):[...(draft[field] || []),value]);
  const selected=selectedReportProfiles(draft.recipient_profile_ids || [],draft.recipient_group_ids || [],members,draft.recipient_contact_ids || []);
  function submit(event) {
    event.preventDefault();setValidation('');
    if (!draft.telegram_destination_id && !(draft.recipient_profile_ids?.length || draft.recipient_contact_ids?.length || draft.recipient_group_ids?.length)) {setValidation('Escolha pelo menos um contato ou grupo.');return;}
    if (membersKnown && selected.length>50) {setValidation('Selecione até 50 contatos por envio. Divida a lista em mais de um envio.');return;}
    if (!draft.shift_filter?.length) {setValidation('Selecione pelo menos um turno.');return;}
    onSave();
  }
  return <>
    <form onSubmit={submit} className="min-w-0 space-y-5">
      <div className="space-y-2"><Label htmlFor="telegram-send-name">Nome do envio</Label><Input id="telegram-send-name" aria-label="Nome do agendamento Telegram" placeholder="Ex.: Resumo diário da equipe LSM" value={draft.name} onChange={e=>set('name',e.target.value)} required maxLength={120}/></div>
      <Card className="space-y-3 p-4"><h4 className="flex items-center gap-2 font-semibold"><Users className="size-4 text-primary"/>1. Quem recebe</h4>
        {draft.telegram_destination_id?<p className="text-sm">Destino compartilhado: {data.destinations.find(d=>d.id===draft.telegram_destination_id)?.name}. Altere em Personalizar relatório.</p>:<ReportAudiencePicker data={data} profileIds={draft.recipient_profile_ids} contactIds={draft.recipient_contact_ids || []} onContactsChange={ids=>set('recipient_contact_ids',ids)} groupIds={draft.recipient_group_ids} members={members} membersKnown={membersKnown} busy={busy} onProfilesChange={ids=>set('recipient_profile_ids',ids)} onGroupsChange={ids=>set('recipient_group_ids',ids)} onCreateGroup={()=>setGroupOpen(true)} onManageContacts={()=>setContactsOpen(true)}/>}
      </Card>
      <Card className="space-y-4 p-4"><h4 className="flex items-center gap-2 font-semibold"><Clock className="size-4 text-primary"/>2. Quando enviar</h4><div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2"><Label htmlFor="telegram-send-time">Horário de Brasília</Label><Input id="telegram-send-time" type="time" value={draft.time_local?.slice(0,5)} onChange={e=>set('time_local',e.target.value)} required/></div>
        <label className="space-y-2 text-sm font-medium">Frequência<select aria-label="Frequência do Telegram" className={selectClass} value={draft.frequency} onChange={e=>set('frequency',e.target.value)}><option value="daily">Todos os dias</option><option value="workdays">Dias do calendário produtivo</option></select></label>
        <label className="space-y-2 text-sm font-medium sm:col-span-2">Relatório de qual período?<select aria-label="Período do Telegram" className={selectClass} value={draft.period_mode} onChange={e=>setDraft(current=>({...current,period_mode:e.target.value,...(e.target.value==='closed_shift'?{shift_filter:[current.shift_filter?.[0] || shifts[0]]}:{})}))}><option value="last_productive_day">Último dia com produção válida</option><option value="current_day">Dia produtivo atual</option><option value="previous_day">Dia anterior do calendário</option><option value="closed_shift">Último turno encerrado</option></select></label>
      </div><label className="flex cursor-pointer items-center gap-3 text-sm"><Checkbox checked={draft.filter_snapshot?.include_chart===true} onCheckedChange={checked=>set('filter_snapshot',{...draft.filter_snapshot,include_chart:checked===true})}/>Incluir painel do Resumo Diário com produção e metas</label><label className="flex cursor-pointer items-start gap-3 text-sm"><Checkbox className="mt-0.5" checked={draft.filter_snapshot?.include_absence_names!==false} onCheckedChange={checked=>set('filter_snapshot',{...draft.filter_snapshot,include_absence_names:checked===true})}/><span>Mostrar o nome de quem faltou ou está afastado, com o motivo e a data de retorno<span className="block text-xs text-muted-foreground">Desmarcado, a mensagem traz só a quantidade por célula e turno.</span></span></label><p className="text-pretty text-xs text-muted-foreground">O envio pode começar até 10 minutos depois do horário escolhido. Cada pessoa recebe somente as células autorizadas para ela.</p></Card>
      <details className="rounded-xl border p-4"><summary className="cursor-pointer text-sm font-medium"><SlidersHorizontal className="mr-2 inline size-4 text-primary"/>Personalizar relatório</summary><div className="mt-4 space-y-4">
        <fieldset className="space-y-2"><legend className="text-sm font-medium">Turnos do relatório</legend><div className="flex flex-wrap gap-3">{shifts.map(s=><label key={s} className="flex items-center gap-2 text-sm"><Checkbox checked={draft.shift_filter?.includes(s)} onCheckedChange={()=>draft.period_mode==='closed_shift'?set('shift_filter',[s]):toggle('shift_filter',s)}/>{s}</label>)}</div></fieldset>
        {draft.period_mode==='closed_shift' && <div className="grid grid-cols-2 gap-3"><label className="space-y-2 text-sm">Início do turno<Input type="time" value={draft.filter_snapshot?.shift_window?.start || '06:00'} onChange={e=>set('filter_snapshot',{...draft.filter_snapshot,shift_window:{...draft.filter_snapshot?.shift_window,start:e.target.value}})} required/></label><label className="space-y-2 text-sm">Fim do turno<Input type="time" value={draft.filter_snapshot?.shift_window?.end || '14:00'} onChange={e=>set('filter_snapshot',{...draft.filter_snapshot,shift_window:{...draft.filter_snapshot?.shift_window,end:e.target.value}})} required/></label></div>}
        <fieldset className="space-y-2"><legend className="text-sm font-medium">Células do relatório</legend><p className="text-xs text-muted-foreground">Sem seleção, inclui todas as células autorizadas.</p><div className="flex flex-wrap gap-3">{activeCells.map(c=><label key={c.id} className="flex items-center gap-2 text-sm"><Checkbox checked={draft.cell_filter?.includes(c.name)} onCheckedChange={()=>toggle('cell_filter',c.name)}/>{c.name}</label>)}</div></fieldset>
        <label className="flex items-center gap-3 text-sm"><Checkbox checked={draft.send_when_empty===true} onCheckedChange={checked=>set('send_when_empty',checked===true)}/>Enviar mesmo sem apontamentos válidos</label>
        <label className="block space-y-2 text-sm font-medium">Grupo ou canal do próprio Telegram (opcional)<select aria-label="Destino do relatório Telegram" className={selectClass} value={draft.telegram_destination_id || ''} onChange={e=>setDraft(current=>({...current,telegram_destination_id:e.target.value,recipient_profile_ids:[],recipient_contact_ids:[],recipient_group_ids:[]}))}><option value="">Mensagens individuais aos contatos e grupos do LeoFlow</option>{data.destinations.filter(d=>!d.profile_id && !d.contact_id).map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      </div></details>
      {(validation || error) && <p role="alert" className="text-sm text-destructive">{validation || error}</p>}
      <p className="text-pretty text-xs text-muted-foreground">O envio será salvo pausado. Depois, confira a prévia e ative o envio automático quando os contatos estiverem prontos.</p>
      <div className="flex flex-wrap justify-end gap-2 border-t pt-4"><Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancelar</Button><Button type="submit" disabled={busy || !draft.name.trim()}>{busy && <Loader2 className="mr-2 size-4 animate-spin"/>}Salvar envio</Button></div>
    </form>
    <Dialog open={groupOpen} onOpenChange={setGroupOpen}><DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] min-w-0 max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>Criar grupo de contatos</DialogTitle><DialogDescription>Escolha os contatos e as opções deste setor. Cada destinatário recebe somente as células permitidas.</DialogDescription></DialogHeader>{groupOpen && <ReportGroupEditor data={data} onCancel={()=>setGroupOpen(false)} onSaved={group=>{setDraft(current=>({...current,recipient_group_ids:[...new Set([...(current.recipient_group_ids || []),group.id])]}));setGroupOpen(false);}}/>}</DialogContent></Dialog>
    <Dialog open={contactsOpen} onOpenChange={setContactsOpen}><DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] min-w-0 max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>Configurar contatos do relatório</DialogTitle><DialogDescription>Escolha os contatos e as opções deste setor. Cada destinatário recebe somente as células permitidas.</DialogDescription></DialogHeader><ReportRecipients data={data} busy={busy} action={action}/></DialogContent></Dialog>
  </>;
}
