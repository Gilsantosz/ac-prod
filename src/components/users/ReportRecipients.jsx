import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { telegramReportAction } from '@/lib/telegramReports';
import { useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { matchReportContact, normalizeReportPhone, recipientTelegramStatus } from '@/lib/reportAudience';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
export default function ReportRecipients({data,action,busy}) {
 const [query,setQuery]=useState('');
 const [selected,setSelected]=useState(''); const [phone,setPhone]=useState(''); const [email,setEmail]=useState(''); const [enabled,setEnabled]=useState(false); const [link,setLink]=useState(null);
 const profile=(data.recipients || []).find(p=>p.id===selected);
 const destination=(data.destinations || []).find(d=>d.profile_id===selected);
 useEffect(()=>{setPhone(profile?.report_phone || '');setEmail(profile?.report_email || profile?.email || '');setEnabled(profile?.report_delivery_enabled || false);setLink(null);},[profile?.id,profile?.report_phone,profile?.report_email,profile?.report_delivery_enabled]);
 const visible=(data.recipients || []).filter(p=>matchReportContact(p,query));
 const status=profile?recipientTelegramStatus(profile,data):null;
 const contactChanged=profile && (normalizeReportPhone(phone)!==(profile.report_phone || '') || email!==(profile.report_email || profile.email || '') || enabled!==Boolean(profile.report_delivery_enabled));
 return <Card className="min-w-0 space-y-4 p-4 sm:p-5"><div className="space-y-1"><h4 className="text-balance text-lg font-semibold">Destinatários · e-mail e telefone</h4><p className="text-pretty text-sm text-muted-foreground">Localize a pessoa, salve o contato e vincule o Telegram uma única vez. Depois, use esse contato em qualquer grupo do setor.</p></div>
 <div className="relative"><Search className="absolute left-3 top-3 size-4 text-muted-foreground"/><Input aria-label="Buscar contato cadastrado" placeholder="Buscar nome, telefone ou e-mail" value={query} onChange={e=>setQuery(e.target.value)} className="pl-9"/></div>
 <select aria-label="Destinatário para contato" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Selecione o contato cadastrado</option>{(profile && !visible.some(p=>p.id===profile.id)?[profile,...visible]:visible).map(p=><option key={p.id} value={p.id}>{p.name} · {p.report_phone || p.email}</option>)}</select>
 {profile && <><div className="flex flex-wrap items-center justify-between gap-2"><h5 className="text-sm font-semibold">1. Dados do contato</h5><Badge variant={status.ready?'secondary':'outline'}>{status.label}</Badge></div><div className="grid gap-3 sm:grid-cols-2"><label className="space-y-2 text-sm">E-mail de entrega<Input type="email" value={email} onChange={e=>setEmail(e.target.value)} /></label><label className="space-y-2 text-sm">Telefone do Telegram<Input aria-label="Telefone internacional" type="tel" autoComplete="tel" placeholder="(11) 99999-9999" value={phone} onChange={e=>setPhone(e.target.value)} /><span className="block text-xs text-muted-foreground">Brasil: DDD e número. Para outro país, comece com + e o código do país.</span></label></div><label className="flex cursor-pointer items-center gap-3 text-sm"><Checkbox checked={enabled} onCheckedChange={checked=>setEnabled(checked===true)}/>Receber relatórios</label><Button disabled={busy} onClick={()=>action({action:'save_contact',profileId:profile.id,phone:normalizeReportPhone(phone),email,enabled},()=>toast.success('Contato salvo.'))}>Salvar contato</Button>
 <div className="space-y-3 rounded-xl border p-4"><h5 className="text-sm font-semibold">2. Conectar ao Telegram</h5><p className="text-pretty text-xs text-muted-foreground">A pessoa abre o link individual e toca em Confirmar meu telefone no bot. Após a confirmação, envie o teste para ativar.</p><div className="flex flex-wrap gap-2">{!status.ready && <><Button variant="outline" disabled={busy || !data.configured || !profile.report_phone || contactChanged} onClick={()=>action({action:'create_link',profileId:profile.id},r=>setLink(r))}>Vincular Telegram</Button><Button variant="outline" disabled={busy || contactChanged || !destination?.link_verified_at || destination.token_version!==data.tokenVersion} onClick={()=>action({action:'test_recipient',id:destination.id},()=>toast.success('Teste aceito. Destinatário ativo.'))}>Enviar teste e ativar</Button></>}{destination?.active && <Button variant="outline" disabled={busy} onClick={()=>action({action:'activate_destination',id:destination.id,active:false})}>Pausar Telegram deste contato</Button>}</div>{contactChanged && <p className="text-xs text-muted-foreground">Salve as alterações do contato antes de conectar ao Telegram.</p>}{!data.configured && <p className="text-xs text-muted-foreground">Configure o bot em Envios → Telegram → Configuração do Telegram.</p>}
 {link && <div className="space-y-2 rounded-lg bg-muted/50 p-3"><p className="text-xs">Link individual válido por 24 horas. Entregue somente a {profile.name}.</p><Input aria-label="Link de vínculo Telegram" readOnly value={link.url}/><Button variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(link.url);toast.success('Link copiado.');}catch{toast.error('Selecione o campo e copie o link.');}}}>Copiar link</Button></div>}</div>
 <p className="text-xs text-muted-foreground">Células autorizadas: {profile.managed_cells?.length?profile.managed_cells.join(', '):profile.cell || 'conforme as permissões do setor'}.</p></>}
 </Card>;

}

export function ReportRecipientsPanel() {
 const {user}=useAuth();const context=getWorkspaceContext();const qc=useQueryClient();const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 const state=useQuery({queryKey:['telegramReports',context?.id,user?.id,user?.permission_version],queryFn:()=>telegramReportAction({action:'state'}),enabled:Boolean(context?.id && user?.id),staleTime:10000,retry:false});
 const action=async(body,after)=>{setBusy(true);setError('');try{const result=await telegramReportAction(body);if(after)after(result);await qc.invalidateQueries({queryKey:['telegramReports']});await qc.invalidateQueries({queryKey:['users']});}catch(e){setError(e.message);toast.error(e.message);}finally{setBusy(false);}};
 if(state.isPending)return <p>Carregando destinatários…</p>;
 if(state.error)return <Card className="p-4"><p>{state.error.message}</p><Button onClick={()=>state.refetch()}>Tentar novamente</Button></Card>;
 return <div className="space-y-3"><ReportRecipients key={context.id} data={state.data} action={action} busy={busy}/>{error && <p role="alert" className="text-sm text-destructive">{error}</p>}</div>;
}
