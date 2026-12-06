import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { telegramReportAction } from '@/lib/telegramReports';
import { useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { matchReportContact, normalizeReportPhone, reportRecipients, recipientTelegramStatus } from '@/lib/reportAudience';
import { Checkbox } from '@/components/ui/checkbox';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import ReportTelegramConnection from './ReportTelegramConnection';
import ReportExternalContactForm from './ReportExternalContactForm';
import ReportRecipientSetup from './ReportRecipientSetup';
import ReportRecipientRemoval from './ReportRecipientRemoval';
import ReportNumberDelete from './ReportNumberDelete';

export default function ReportRecipients({data,action,busy}) {
  const [query,setQuery]=useState(''), [selected,setSelected]=useState('');
  const [newContact,setNewContact]=useState(false);
  const [phone,setPhone]=useState(''), [email,setEmail]=useState(''), [enabled,setEnabled]=useState(false);
  const profile=reportRecipients(data).find(p=>p.id===selected);
  useEffect(()=>{
    setPhone(profile?.report_phone || '');setEmail(profile?.report_email || profile?.email || '');setEnabled(profile?.report_delivery_enabled || false);
  },[profile?.id,profile?.report_phone,profile?.report_email,profile?.report_delivery_enabled]);
  const visible=reportRecipients(data).filter(p=>matchReportContact(p,query));
  const normalized=normalizeReportPhone(phone);
  const validPhone=/^\+[1-9]\d{7,14}$/.test(normalized) && /^[+\d\s().-]+$/.test(phone);
  const contactChanged=profile && (normalized!==(profile.report_phone || '') || email!==(profile.report_email || profile.email || '') || enabled!==Boolean(profile.report_delivery_enabled));
  return <Card className="min-w-0 space-y-4 p-4 sm:p-5">
    <div className="space-y-1"><h4 className="text-balance text-lg font-semibold">Pessoas que recebem os relatórios</h4><p className="text-pretty text-sm text-muted-foreground">Adicione uma pessoa ou escolha quem já está cadastrado. O link de ativação fica no cartão do contato.</p></div>
    <ReportTelegramConnection data={data}/>
    <Button type="button" variant="outline" disabled={busy} onClick={()=>{setSelected('');setNewContact(true);}}>Adicionar pessoa por celular</Button>
    <div className="relative"><Search className="absolute left-3 top-3 size-4 text-muted-foreground" aria-hidden="true"/><Input aria-label="Buscar contato cadastrado" placeholder="Buscar nome, telefone ou e-mail" value={query} onChange={e=>setQuery(e.target.value)} className="pl-9" disabled={busy}/></div>
    <select aria-label="Destinatário para contato" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setNewContact(false);}}><option value="">Selecione a pessoa que receberá os relatórios</option>{(profile && !visible.some(p=>p.id===profile.id)?[profile,...visible]:visible).map(p=><option key={p.id} value={p.id}>{p.name} · {p.report_phone || p.email}</option>)}</select>
    {!profile && !newContact && <div className="max-h-64 space-y-2 overflow-y-auto">{visible.map(p=><div key={p.id} className="flex min-w-0 items-center justify-between gap-3 rounded-xl border p-3"><div className="min-w-0"><p className="truncate text-sm font-medium">{p.name}</p><p className="text-xs text-muted-foreground">{p.report_phone || 'Celular ainda não cadastrado'}</p></div><div className="flex shrink-0 items-center gap-2"><Button type="button" variant="outline" size="sm" disabled={busy} onClick={()=>setSelected(p.id)}>{recipientTelegramStatus(p,data).ready?'Editar contato':'Ver link de ativação'}</Button>{(p.kind==='contact' || p.report_phone) && <ReportNumberDelete recipient={p} action={action} busy={busy}/>}</div></div>)}</div>}
    {(newContact || profile?.kind==='contact') && <ReportExternalContactForm key={newContact?'new-contact':profile.id} data={data} action={action} busy={busy} contact={newContact?null:profile} onCancel={()=>{setNewContact(false);setSelected('');}}/>}
    {!newContact && profile && profile.kind!=='contact' && <>
      <ReportRecipientSetup key={profile.id} recipient={profile} data={data} action={action} busy={busy || Boolean(contactChanged)}/>
      {contactChanged && <p className="text-xs text-muted-foreground">Salve o celular antes de copiar o link de ativação.</p>}
      <label className="block space-y-2 text-sm">Celular do Telegram<Input aria-label="Telefone internacional" type="tel" autoComplete="tel" placeholder="(11) 99999-9999" value={phone} disabled={busy} onChange={e=>setPhone(e.target.value)}/><span className="block text-xs text-muted-foreground">Brasil: DDD e número. Para outro país, comece com + e o código do país.</span></label>
      <label className="flex cursor-pointer items-center gap-3 text-sm"><Checkbox checked={enabled} disabled={busy} onCheckedChange={checked=>setEnabled(checked===true)}/>Receber relatórios</label>
      <details className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-medium">E-mail de entrega (opcional)</summary><label className="mt-3 block space-y-2 text-sm">E-mail de entrega<Input type="email" value={email} disabled={busy} onChange={e=>setEmail(e.target.value)}/></label></details>
      <div className="flex flex-wrap gap-2"><Button disabled={busy || Boolean(phone.trim() && !validPhone)} onClick={()=>action({action:'save_contact',profileId:profile.id,phone:normalized,email,enabled},()=>toast.success('Contato salvo. O link de ativação está no cartão acima.'))}>Salvar contato</Button><Button type="button" variant="ghost" disabled={busy} onClick={()=>setSelected('')}>Voltar à lista</Button></div>
      <p className="text-xs text-muted-foreground">Células autorizadas: {profile.managed_cells?.length?profile.managed_cells.join(', '):profile.cell || 'conforme as permissões do setor'}.</p>
      <ReportRecipientRemoval recipient={profile} action={action} busy={busy} onRemoved={()=>setSelected('')}/>
    </>}
    {data.removedRecipients?.length>0 && <details className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-medium">Contatos removidos ({data.removedRecipients.length})</summary><div className="mt-3 space-y-2">{data.removedRecipients.map(recipient=><div key={recipient.id} className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{recipient.name}</span><div className="flex items-center gap-2"><Button type="button" variant="outline" size="sm" disabled={busy} onClick={()=>action({action:'restore_contact',...(recipient.kind==='contact'?{contactId:recipient.id}:{profileId:recipient.id}),confirmed:true},()=>toast.success('Contato restaurado. Confira o recebimento e a conexão antes de enviar.'))}>Restaurar contato</Button>{recipient.kind==='contact' && <ReportNumberDelete recipient={recipient} action={action} busy={busy}/>}</div></div>)}</div></details>}
  </Card>;
}

export function ReportRecipientsPanel() {
  const {user}=useAuth(), context=getWorkspaceContext(), qc=useQueryClient();
  const [busy,setBusy]=useState(false), [error,setError]=useState('');
  const state=useQuery({queryKey:['telegramReports',context?.id,user?.id,user?.permission_version],queryFn:()=>telegramReportAction({action:'state'}),enabled:Boolean(context?.id && user?.id),staleTime:10000,retry:false});
  const action=async(body,after)=>{
    setBusy(true);setError('');
    try {const result=await telegramReportAction(body);if(after)await after(result);}
    catch(e){setError(e.message);toast.error(e.message);}
    finally {await Promise.all(['telegramReports','users','reportGroupMembers','reportSchedules'].map(key=>qc.invalidateQueries({queryKey:[key]})));setBusy(false);}
  };
  if(state.isPending)return <p>Carregando destinatários…</p>;
  if(state.error)return <Card className="p-4"><p>{state.error.message}</p><Button onClick={()=>state.refetch()}>Tentar novamente</Button></Card>;
  return <div className="space-y-3"><ReportRecipients key={context.id} data={state.data} action={action} busy={busy}/>{error && <p role="alert" className="text-sm text-destructive">{error}</p>}</div>;
}
