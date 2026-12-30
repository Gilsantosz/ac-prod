import { useState } from 'react';
import ReportAudiencePicker from './ReportAudiencePicker';
import ReportGroupEditor from './ReportGroupEditor';
import ReportRecipients from './ReportRecipients';
import { selectedReportProfiles } from '@/lib/reportAudience';
import { TELEGRAM_SHIFTS as shifts, telegramAutoName, telegramDraftError, telegramReportKind, telegramReportKinds, telegramWeekdays } from '@/lib/telegramSchedules';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Users, Clock, FileText, SlidersHorizontal, Loader2 } from 'lucide-react';
import '@/styles/telegram-schedules.css';

const selectClass='h-10 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground';
export default function TelegramScheduleForm({draft,setDraft,data,activeCells,members,membersKnown,busy,action,onSave,onCancel,error}) {
  const [groupOpen,setGroupOpen]=useState(false), [contactsOpen,setContactsOpen]=useState(false), [validation,setValidation]=useState('');
  // O bloco de lotes só existe em envios antigos; nos novos, lotes têm relatório próprio.
  const set=(field,value)=>setDraft(current=>({...current,[field]:value}));
  const option=(field,value)=>setDraft(current=>({...current,filter_snapshot:{...current.filter_snapshot,[field]:value}}));
  const options=draft.filter_snapshot || {}, kind=telegramReportKind(draft), lots=kind==='lot_progress';
  // O nome sugerido acompanha o tipo e os turnos até alguém escrever outro.
  const describe=patch=>setDraft(current=>{const next={...current,...patch};return {...next,name:!current.name || current.name===telegramAutoName(current)?telegramAutoName(next):current.name};});
  const waits=!lots && ['current_day','previous_day'].includes(draft.period_mode) && !draft.send_when_empty;
  const toggle=(field,value)=>set(field,(draft[field] || []).includes(value)?draft[field].filter(v=>v!==value):[...(draft[field] || []),value]);
  const selected=selectedReportProfiles(draft.recipient_profile_ids || [],draft.recipient_group_ids || [],members,draft.recipient_contact_ids || []);
  function submit(event) {
    event.preventDefault();setValidation('');
    if (!draft.telegram_destination_id && !(draft.recipient_profile_ids?.length || draft.recipient_contact_ids?.length || draft.recipient_group_ids?.length)) {setValidation('Escolha pelo menos um contato ou grupo.');return;}
    if (membersKnown && selected.length>50) {setValidation('Selecione até 50 contatos por envio. Divida a lista em mais de um envio.');return;}
    const problem=telegramDraftError(draft);
    if (problem) {setValidation(problem);return;}
    onSave();
  }
  return <>
    <form onSubmit={submit} className="min-w-0 space-y-5">
      <div className="space-y-2"><Label htmlFor="telegram-send-name">Nome do envio</Label><Input id="telegram-send-name" aria-label="Nome do agendamento Telegram" placeholder="Ex.: Fechamento do 2º turno" value={draft.name} onChange={e=>set('name',e.target.value)} required maxLength={120}/></div>
      <Card className="space-y-3 p-4"><fieldset className="min-w-0 space-y-3"><legend className="flex items-center gap-2 font-semibold"><FileText className="size-4 text-primary"/>1. O que enviar</legend>
        {telegramReportKinds.map(item=><label key={item.value} className="telegram-kind"><input type="radio" name="telegram-report-kind" value={item.value} checked={kind===item.value} onChange={()=>describe({report_type:item.value})}/><span className="min-w-0 text-sm"><span className="font-semibold">{item.title}</span>{item.isNew && <span className="telegram-new" aria-hidden="true">Novo</span>}<span className="block text-xs text-muted-foreground">{item.text}</span></span></label>)}
        {kind==='closing' && <div className="telegram-options">
          <label className="telegram-option"><Checkbox checked={options.include_chart===true} onCheckedChange={checked=>option('include_chart',checked===true)}/><span>Incluir painel em imagem</span></label>
          <label className="telegram-option"><Checkbox checked={options.layout==='cells'} onCheckedChange={checked=>option('layout',checked===true?'cells':'machines')}/><span>Resumir por célula, sem listar cada item</span></label>
          <label className="telegram-option"><Checkbox checked={options.include_absence_names!==false} onCheckedChange={checked=>option('include_absence_names',checked===true)}/><span>Mostrar o nome de quem faltou ou está afastado<small>Desmarcado, vai só a quantidade por célula.</small></span></label>
          <label className="telegram-option"><Checkbox checked={options.include_goals===true || options.include_lots!==false} onCheckedChange={checked=>setDraft(current=>({...current,filter_snapshot:{...current.filter_snapshot,include_goals:checked===true,include_lots:false}}))}/><span>Metas e andamento do lote selecionado<small>Só nos dias em que houver lote selecionado no relatório diário. Nos outros, a mensagem vai no padrão: produção e ausências.</small></span></label>
        </div>}
        {lots && <div className="telegram-options" role="radiogroup" aria-label="Detalhe dos lotes">
          <label className="telegram-option"><input type="radio" name="telegram-lots-detail" checked={!['full','stages'].includes(options.lots_detail)} onChange={()=>option('lots_detail','summary')}/><span>Resumo: o que falta para fechar cada lote<small>Pedidos e cargas com peças pendentes, em 1 mensagem.</small></span></label>
          <label className="telegram-option"><input type="radio" name="telegram-lots-detail" checked={options.lots_detail==='full'} onChange={()=>option('lots_detail','full')}/><span>Completo: todas as cargas e pedidos<small>Pode chegar dividido em mais de uma mensagem.</small></span></label>
          <label className="telegram-option"><input type="radio" name="telegram-lots-detail" checked={options.lots_detail==='stages'} onChange={()=>option('lots_detail','stages')}/><span>Lote selecionado, por etapa produtiva<small>Só os lotes selecionados no relatório do dia: feito e faltante em cada etapa. Sem lote selecionado, nada é enviado.</small></span></label>
          <p className="text-xs text-muted-foreground">Só pode receber quem tem acesso a todas as células do setor.</p>
        </div>}
        {kind==='production_alerts' && <p className="telegram-options text-xs text-muted-foreground">Traz refugo e paradas registrados, metas não atingidas e metas sem medição. Sem nada a apontar, a mensagem não é enviada.</p>}
      </fieldset></Card>
      <Card className="space-y-3 p-4"><h4 className="flex items-center gap-2 font-semibold"><Users className="size-4 text-primary"/>2. Quem recebe</h4>
        {draft.telegram_destination_id?<p className="text-sm">Destino compartilhado: {data.destinations.find(d=>d.id===draft.telegram_destination_id)?.name}. Altere em Mais opções.</p>:<ReportAudiencePicker data={data} profileIds={draft.recipient_profile_ids} contactIds={draft.recipient_contact_ids || []} onContactsChange={ids=>set('recipient_contact_ids',ids)} groupIds={draft.recipient_group_ids} members={members} membersKnown={membersKnown} busy={busy} onProfilesChange={ids=>set('recipient_profile_ids',ids)} onGroupsChange={ids=>set('recipient_group_ids',ids)} onCreateGroup={()=>setGroupOpen(true)} onManageContacts={()=>setContactsOpen(true)}/>}
      </Card>
      <Card className="space-y-4 p-4"><h4 className="flex items-center gap-2 font-semibold"><Clock className="size-4 text-primary"/>3. Quando enviar</h4><div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-2 text-sm font-medium">Frequência<select aria-label="Frequência do Telegram" className={selectClass} value={draft.frequency} onChange={e=>{const frequency=e.target.value;setDraft(current=>({...current,frequency,...(frequency==='weekly' && !current.days_of_week?.length?{days_of_week:[1,2,3,4,5,6]}:{})}));}}><option value="weekly">Dias da semana</option><option value="daily">Todos os dias</option><option value="workdays">Calendário produtivo</option><option value="once">Uma vez</option></select></label>
        <div className="space-y-2"><Label htmlFor="telegram-send-time">Horário de Brasília</Label><Input id="telegram-send-time" type="time" value={draft.time_local?.slice(0,5)} onChange={e=>set('time_local',e.target.value)} required/></div>
      </div>
      {draft.frequency==='weekly' && <div role="group" aria-label="Dias da semana" className="telegram-days">{telegramWeekdays.map(day=><button key={day.value} type="button" aria-label={day.label} aria-pressed={Boolean(draft.days_of_week?.includes(day.value))} onClick={()=>toggle('days_of_week',day.value)}>{day.short}</button>)}</div>}
      {draft.frequency==='once' && <div className="space-y-2"><Label htmlFor="telegram-send-date">Data do envio</Label><Input id="telegram-send-date" type="date" value={options.run_date || ''} onChange={e=>option('run_date',e.target.value)} required/></div>}
      {!lots && <><label className="block space-y-2 text-sm font-medium">Produção de qual período?<select aria-label="Período do Telegram" className={selectClass} value={draft.period_mode} onChange={e=>describe({period_mode:e.target.value,...(e.target.value==='closed_shift'?{shift_filter:[draft.shift_filter?.[0] || shifts[0]]}:{})})}><option value="current_day">Mesmo dia do envio</option><option value="last_productive_day">Último dia com produção</option><option value="previous_day">Dia anterior</option><option value="closed_shift">Último turno encerrado</option></select></label>
        <fieldset className="space-y-2"><legend className="text-sm font-medium">Turnos do relatório</legend><div className="flex flex-wrap gap-x-4 gap-y-2">{shifts.map(s=><label key={s} className="flex min-h-8 cursor-pointer items-center gap-2 text-sm"><Checkbox checked={Boolean(draft.shift_filter?.includes(s))} onCheckedChange={()=>describe({shift_filter:draft.period_mode==='closed_shift'?[s]:draft.shift_filter?.includes(s)?draft.shift_filter.filter(v=>v!==s):shifts.filter(v=>v===s || draft.shift_filter?.includes(v))})}/>{s}</label>)}</div></fieldset>
        {draft.period_mode==='closed_shift' && <div className="grid grid-cols-2 gap-3"><label className="space-y-2 text-sm">Início do turno<Input type="time" value={options.shift_window?.start || '06:00'} onChange={e=>option('shift_window',{...options.shift_window,start:e.target.value})} required/></label><label className="space-y-2 text-sm">Fim do turno<Input type="time" value={options.shift_window?.end || '14:00'} onChange={e=>option('shift_window',{...options.shift_window,end:e.target.value})} required/></label></div>}</>}
      {waits && <label className="telegram-option"><Checkbox checked={options.wait_for_production===true} onCheckedChange={checked=>option('wait_for_production',checked===true)}/><span>Esperar o lançamento da produção<small>{options.wait_for_production===true?'Se a produção ainda não estiver lançada nesse horário, o envio espera até 20 horas e sai assim que ela entrar.':'Desmarcado, se a produção ainda não estiver lançada nesse horário, nada é enviado.'}</small></span></label>}
      <p className="text-pretty text-xs text-muted-foreground">{lots?'O relatório mostra a posição dos lotes na hora do envio, que sai no minuto escolhido.':'O envio sai no minuto escolhido, em até 1 minuto. Cada pessoa recebe somente as células autorizadas para ela.'}</p></Card>
      <details className="rounded-xl border p-4"><summary className="cursor-pointer text-sm font-medium"><SlidersHorizontal className="mr-2 inline size-4 text-primary"/>Mais opções</summary><div className="mt-4 space-y-4">
        {!lots && <><fieldset className="space-y-2"><legend className="text-sm font-medium">Células do relatório</legend><p className="text-xs text-muted-foreground">Sem seleção, inclui todas as células autorizadas.</p><div className="flex flex-wrap gap-3">{activeCells.map(c=><label key={c.id} className="flex items-center gap-2 text-sm"><Checkbox checked={draft.cell_filter?.includes(c.name)} onCheckedChange={()=>toggle('cell_filter',c.name)}/>{c.name}</label>)}</div></fieldset>
        <label className="flex items-center gap-3 text-sm"><Checkbox checked={draft.send_when_empty===true} onCheckedChange={checked=>set('send_when_empty',checked===true)}/>{kind==='production_alerts'?'Enviar mesmo sem nada a apontar':'Enviar mesmo sem apontamentos válidos'}</label></>}
        <label className="block space-y-2 text-sm font-medium">Grupo ou canal do próprio Telegram (opcional)<select aria-label="Destino do relatório Telegram" className={selectClass} value={draft.telegram_destination_id || ''} onChange={e=>setDraft(current=>({...current,telegram_destination_id:e.target.value,recipient_profile_ids:[],recipient_contact_ids:[],recipient_group_ids:[]}))}><option value="">Mensagens individuais aos contatos e grupos do LeoFlow</option>{data.destinations.filter(d=>!d.profile_id && !d.contact_id).map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      </div></details>
      {(validation || error) && <p role="alert" className="text-sm text-destructive">{validation || error}</p>}
      <p className="text-pretty text-xs text-muted-foreground">{draft.id?'A alteração vale para os próximos envios. A situação (ativo ou pausado) continua a mesma.':'O envio será salvo pausado. Depois, ative o envio automático quando os contatos estiverem prontos.'}</p>
      <div className="flex flex-wrap justify-end gap-2 border-t pt-4"><Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancelar</Button><Button type="submit" disabled={busy || !draft.name.trim()}>{busy && <Loader2 className="mr-2 size-4 animate-spin"/>}{draft.id?'Salvar alterações':'Salvar envio pausado'}</Button></div>
    </form>
    <Dialog open={groupOpen} onOpenChange={setGroupOpen}><DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] min-w-0 max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>Criar grupo de contatos</DialogTitle><DialogDescription>Escolha os contatos e as opções deste setor. Cada destinatário recebe somente as células permitidas.</DialogDescription></DialogHeader>{groupOpen && <ReportGroupEditor data={data} onCancel={()=>setGroupOpen(false)} onSaved={group=>{setDraft(current=>({...current,recipient_group_ids:[...new Set([...(current.recipient_group_ids || []),group.id])]}));setGroupOpen(false);}}/>}</DialogContent></Dialog>
    <Dialog open={contactsOpen} onOpenChange={setContactsOpen}><DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] min-w-0 max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>Configurar contatos do relatório</DialogTitle><DialogDescription>Escolha os contatos e as opções deste setor. Cada destinatário recebe somente as células permitidas.</DialogDescription></DialogHeader><ReportRecipients data={data} busy={busy} action={action}/></DialogContent></Dialog>
  </>;
}
