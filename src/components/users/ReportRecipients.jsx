import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { telegramReportAction } from '@/lib/telegramReports';
import { useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
export default function ReportRecipients({data,action,busy}) {
 const [selected,setSelected]=useState(''); const [phone,setPhone]=useState(''); const [email,setEmail]=useState(''); const [enabled,setEnabled]=useState(false); const [link,setLink]=useState(null);
 const profile=(data.recipients || []).find(p=>p.id===selected);
 const destination=data.destinations.find(d=>d.profile_id===selected);
 useEffect(()=>{setPhone(profile?.report_phone || '');setEmail(profile?.report_email || profile?.email || '');setEnabled(profile?.report_delivery_enabled || false);setLink(null);},[profile?.id,profile?.report_phone,profile?.report_email,profile?.report_delivery_enabled]);
 return <Card className="space-y-3 p-4"><h4 className="font-semibold">Destinatários · e-mail e telefone</h4><p className="text-xs text-muted-foreground">Selecione um usuário deste setor. Para Telegram, cadastre o telefone com código do país, gere o link e peça ao usuário para abrir o bot e confirmar o próprio telefone. Depois envie o teste. Os grupos da aba Grupos usam esses mesmos usuários.</p>
 <select aria-label="Destinatário para contato" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={selected} onChange={e=>setSelected(e.target.value)}><option value="">Selecione um destinatário</option>{(data.recipients || []).map(p=><option key={p.id} value={p.id}>{p.name} · {p.email}</option>)}</select>
 {profile && <><div className="grid gap-3 sm:grid-cols-2"><label className="text-xs">E-mail de entrega<Input type="email" value={email} onChange={e=>setEmail(e.target.value)} /></label><label className="text-xs">Telefone internacional<Input type="tel" placeholder="+5511999999999" value={phone} onChange={e=>setPhone(e.target.value)} /></label></div><label className="flex gap-2 text-xs"><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>Habilitar recebimento de relatórios para este usuário</label><div className="flex flex-wrap gap-2"><Button disabled={busy} onClick={()=>action({action:'save_contact',profileId:profile.id,phone,email,enabled},()=>toast.success('Contato salvo.'))}>Salvar contato</Button><Button variant="outline" disabled={busy || !data.configured || !profile.report_phone} onClick={()=>action({action:'create_link',profileId:profile.id},r=>setLink(r))}>Gerar vínculo Telegram</Button><Button variant="outline" disabled={busy || !destination?.link_verified_at || destination.token_version!==data.tokenVersion} onClick={()=>action({action:'test_recipient',id:destination.id},()=>toast.success('Teste aceito. Destinatário ativo.'))}>Enviar teste e ativar</Button>{destination?.active && <Button variant="outline" disabled={busy} onClick={()=>action({action:'activate_destination',id:destination.id,active:false})}>Pausar destinatário</Button>}</div><p className="text-xs text-muted-foreground">Telegram: {destination?.active?'ativo':destination?.link_verified_at?'telefone vinculado; teste pendente':'aguardando vínculo'}. Células: {profile.managed_cells?.length?profile.managed_cells.join(', '):profile.cell || 'conforme as permissões do setor'}.</p>
 {link && <div className="space-y-2 rounded-lg border p-3"><p className="text-xs">Link individual válido por 24 horas. Entregue somente a {profile.name}.</p><Input aria-label="Link de vínculo Telegram" readOnly value={link.url}/><Button variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(link.url);toast.success('Link copiado.');}catch{toast.error('Selecione o campo e copie o link.');}}}>Copiar link</Button></div>}</>}
 </Card>;
}

export function ReportRecipientsPanel() {
 const {user}=useAuth();const context=getWorkspaceContext();const qc=useQueryClient();const [busy,setBusy]=useState(false);
 const state=useQuery({queryKey:['telegramReports',context?.id,user?.id,user?.permission_version],queryFn:()=>telegramReportAction({action:'state'}),enabled:Boolean(context?.id && user?.id),staleTime:10000,retry:false});
 const action=async(body,after)=>{setBusy(true);try{const result=await telegramReportAction(body);if(after)after(result);await qc.invalidateQueries({queryKey:['telegramReports']});await qc.invalidateQueries({queryKey:['users']});}catch(e){toast.error(e.message);}finally{setBusy(false);}};
 if(state.isPending)return <p>Carregando destinatários…</p>;
 if(state.error)return <Card className="p-4"><p>{state.error.message}</p><Button onClick={()=>state.refetch()}>Tentar novamente</Button></Card>;
 return <ReportRecipients data={state.data} action={action} busy={busy}/>;
}
