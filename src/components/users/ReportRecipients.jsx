import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { telegramReportAction } from '@/lib/telegramReports';
import { useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { matchReportContact, normalizeReportPhone, recipientTelegramStatus, reportRecipients } from '@/lib/reportAudience';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import ReportTelegramConnection from './ReportTelegramConnection';
import ReportExternalContactForm from './ReportExternalContactForm';

export default function ReportRecipients({data,action,busy}) {
  const qc=useQueryClient();
  const [query,setQuery]=useState(''), [selected,setSelected]=useState('');
  const [newContact,setNewContact]=useState(false);
  const [phone,setPhone]=useState(''), [email,setEmail]=useState(''), [enabled,setEnabled]=useState(false), [link,setLink]=useState(null);
  const profile=reportRecipients(data).find(p=>p.id===selected);
  const destination=(data.destinations || []).find(d=>d.profile_id===selected);
  useEffect(()=>{
    setPhone(profile?.report_phone || '');setEmail(profile?.report_email || profile?.email || '');setEnabled(profile?.report_delivery_enabled || false);
    setLink(current=>current?.profileId===profile?.id && current?.phone===profile?.report_phone && current?.tokenVersion===data.tokenVersion?current:null);
  },[profile?.id,profile?.report_phone,profile?.report_email,profile?.report_delivery_enabled,data.tokenVersion]);
  const visible=reportRecipients(data).filter(p=>matchReportContact(p,query));
  const status=profile?recipientTelegramStatus(profile,data):null;
  const normalized=normalizeReportPhone(phone);
  const validPhone=/^\+[1-9]\d{7,14}$/.test(normalized) && /^[+\d\s().-]+$/.test(phone);
  const contactChanged=profile && (normalized!==(profile.report_phone || '') || email!==(profile.report_email || profile.email || '') || enabled!==Boolean(profile.report_delivery_enabled));
  const linked=destination?.link_verified_at && destination.token_version===data.tokenVersion;
  const payload=()=>({action:'save_contact',profileId:profile.id,phone:normalized,email,enabled});
  const rememberLink=(result,id,number)=>setLink({...result,profileId:id,phone:number,tokenVersion:data.tokenVersion});
  const saveAndLink=()=>{
    const id=profile.id, number=normalized;
    setLink(null);
    action(payload(),async()=>{
      const result=await telegramReportAction({action:'create_link',profileId:id});
      rememberLink(result,id,number);toast.success('Celular salvo. O link de confirmação está pronto.');
    });
  };
  return <Card className="min-w-0 space-y-4 p-4 sm:p-5">
    <div className="space-y-1"><h4 className="text-balance text-lg font-semibold">Destinatários · e-mail e telefone</h4><p className="text-pretty text-sm text-muted-foreground">Escolha a pessoa, informe o celular e gere o link. Cada pessoa confirma seu telefone no Telegram uma única vez.</p></div>
    <ReportTelegramConnection data={data}/>
    <Button type="button" variant="outline" disabled={busy} onClick={()=>{setSelected('');setNewContact(true);}}>Cadastrar número sem usuário</Button>
    <div className="relative"><Search className="absolute left-3 top-3 size-4 text-muted-foreground" aria-hidden="true"/><Input aria-label="Buscar contato cadastrado" placeholder="Buscar nome, telefone ou e-mail" value={query} onChange={e=>setQuery(e.target.value)} className="pl-9" disabled={busy}/></div>
    <select aria-label="Destinatário para contato" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setNewContact(false);}}><option value="">Selecione a pessoa que receberá os relatórios</option>{(profile && !visible.some(p=>p.id===profile.id)?[profile,...visible]:visible).map(p=><option key={p.id} value={p.id}>{p.name} · {p.report_phone || p.email}</option>)}</select>
    {(newContact || profile?.kind==='contact') && <ReportExternalContactForm key={newContact?'new-contact':profile.id} data={data} action={action} busy={busy} contact={newContact?null:profile} onCancel={()=>{setNewContact(false);setSelected('');}}/>}
    {!newContact && profile && profile.kind!=='contact' && <>
      <div className="flex flex-wrap items-center justify-between gap-2"><h5 className="text-sm font-semibold">1. Cadastrar o celular</h5><Badge variant={status.ready?'secondary':'outline'}>{status.label}</Badge></div>
      <label className="block space-y-2 text-sm">Telefone do Telegram<Input aria-label="Telefone internacional" type="tel" autoComplete="tel" placeholder="(11) 99999-9999" value={phone} disabled={busy} onChange={e=>setPhone(e.target.value)}/><span className="block text-xs text-muted-foreground">Brasil: DDD e número. Para outro país, comece com + e o código do país.</span></label>
      <label className="flex cursor-pointer items-center gap-3 text-sm"><Checkbox checked={enabled} disabled={busy} onCheckedChange={checked=>setEnabled(checked===true)}/>Receber relatórios</label>
      <details className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-medium">E-mail de entrega (opcional)</summary><label className="mt-3 block space-y-2 text-sm">E-mail de entrega<Input type="email" value={email} disabled={busy} onChange={e=>setEmail(e.target.value)}/></label></details>
      <div className="flex flex-wrap gap-2">
        {(!status.ready || contactChanged) && <Button disabled={busy || !data.configured || data.webhookReady===false || !validPhone || !enabled} onClick={saveAndLink}>Salvar e vincular Telegram</Button>}
        <Button variant="outline" disabled={busy} onClick={()=>action(payload(),()=>toast.success('Contato salvo.'))}>Salvar contato</Button>
      </div>
      {!enabled && <p className="text-xs text-muted-foreground">Marque Receber relatórios para gerar o vínculo deste celular.</p>}
      <div className="space-y-3 rounded-xl border p-4">
        <h5 className="text-sm font-semibold">2. Confirmar o telefone no Telegram</h5>
        {status.ready && !contactChanged?<p className="text-sm">Este celular já está pronto. Basta selecioná-lo em um envio ou grupo de contatos.</p>:<p className="text-pretty text-xs text-muted-foreground">Envie o link individual à pessoa. Ela toca em Iniciar e em Confirmar meu telefone no bot. O sistema confere se o número corresponde ao cadastro.</p>}
        {link?.profileId===profile.id && <div className="space-y-2 rounded-lg bg-muted/50 p-3"><p className="text-xs">Link individual válido por 24 horas. Entregue somente a {profile.name}.</p><Input aria-label="Link de vínculo Telegram" readOnly value={link.url}/><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(link.url);toast.success('Link copiado.');}catch{toast.error('Selecione o campo e copie o link.');}}}>Copiar link</Button><Button variant="outline" disabled={busy} onClick={()=>qc.invalidateQueries({queryKey:['telegramReports']})}>Verificar confirmação</Button></div></div>}
        {!status.ready && <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={busy || !data.configured || !profile.report_phone || contactChanged || !profile.report_delivery_enabled} onClick={()=>action({action:'create_link',profileId:profile.id},r=>rememberLink(r,profile.id,profile.report_phone))}>Vincular Telegram</Button><Button variant="outline" disabled={busy || contactChanged || !linked} onClick={()=>action({action:'test_recipient',id:destination.id},()=>toast.success('Teste aceito. Destinatário ativo.'))}>Enviar teste e ativar</Button></div>}
        {destination?.active && <Button variant="outline" disabled={busy} onClick={()=>action({action:'activate_destination',id:destination.id,active:false})}>Pausar Telegram deste contato</Button>}
        {contactChanged && <p className="text-xs text-muted-foreground">Salvar e vincular Telegram grava o celular antes de gerar o link.</p>}
      </div>
      <div className="space-y-1"><h5 className="text-sm font-semibold">3. Programar os relatórios</h5><p className="text-pretty text-xs text-muted-foreground">Após confirmar o telefone e receber o teste, escolha este contato em Envios ou Grupos de contatos. Defina o horário e ative o automático.</p></div>
      <p className="text-xs text-muted-foreground">Células autorizadas: {profile.managed_cells?.length?profile.managed_cells.join(', '):profile.cell || 'conforme as permissões do setor'}.</p>
    </>}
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
    finally {await qc.invalidateQueries({queryKey:['telegramReports']});await qc.invalidateQueries({queryKey:['users']});setBusy(false);}
  };
  if(state.isPending)return <p>Carregando destinatários…</p>;
  if(state.error)return <Card className="p-4"><p>{state.error.message}</p><Button onClick={()=>state.refetch()}>Tentar novamente</Button></Card>;
  return <div className="space-y-3"><ReportRecipients key={context.id} data={state.data} action={action} busy={busy}/>{error && <p role="alert" className="text-sm text-destructive">{error}</p>}</div>;
}
