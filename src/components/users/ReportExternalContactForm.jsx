import { useState } from 'react';
import { useCells } from '@/hooks/useCells';
import { useAuth } from '@/lib/AuthContext';
import { telegramReportAction } from '@/lib/telegramReports';
import { normalizeReportPhone } from '../../../supabase/functions/_shared/reportPhone.mjs';
import { recipientTelegramStatus } from '@/lib/reportAudience';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { toast } from 'sonner';

export default function ReportExternalContactForm({data,action,busy,contact=null,onSaved,onCancel,closeAfterSave=false}) {
 const {activeCells}=useCells(), {user}=useAuth();
 const [saved,setSaved]=useState(contact), [name,setName]=useState(contact?.name || ''), [phone,setPhone]=useState(contact?.report_phone || '');
 const [email,setEmail]=useState(contact?.report_email || ''), [cells,setCells]=useState(contact?.managed_cells || []), [enabled,setEnabled]=useState(contact?.report_delivery_enabled ?? true);
 const [link,setLink]=useState(null), [error,setError]=useState('');
 const current=(data.contacts || []).find(c=>c.id===saved?.id) || saved;
 const status=recipientTelegramStatus(current?{...current,kind:'contact'}:null,data);
 const destination=(data.destinations || []).find(d=>d.contact_id===saved?.id);
 const scope=user?.role!=='admin'?(user?.managed_cells?.length?user.managed_cells:user?.cell?[user.cell]:user?.role==='operator'?[]:null):null;
 const allowedCells=activeCells.filter(c=>!scope || scope.includes(c.name));
 const changed=Boolean(current && (name.trim()!==current.name || phone!==current.report_phone || email!==(current.report_email || '') || enabled!==current.report_delivery_enabled || [...cells].sort().join('|')!==[...current.managed_cells].sort().join('|')));
 async function save(withLink=false) {
  setError(''); let normalized;
  try {normalized=normalizeReportPhone(phone);if(!normalized)throw new Error();}
  catch {setError('Informe um celular válido com DDD.');return;}
  if(!name.trim() || !cells.length){setError('Informe o nome e selecione as células que este contato pode receber.');return;}
  setLink(null);
  await action({action:'save_external_contact',contactId:saved?.id,name:name.trim(),phone:normalized,email,cells,enabled},async result=>{
   if(!result.contact?.id)throw new Error('O sistema não confirmou o cadastro do contato.');
   setSaved(result.contact);setPhone(result.contact.report_phone);
   if(withLink){const r=await telegramReportAction({action:'create_link',contactId:result.contact.id});setLink({...r,contactId:result.contact.id,phone:result.contact.report_phone,tokenVersion:data.tokenVersion});}
   toast.success(withLink?'Contato salvo. Link de confirmação pronto.':'Contato salvo e disponível para grupos e envios.');
   if(closeAfterSave)onSaved?.(result.contact);
  });
 }
 const linkValid=link && link.contactId===saved?.id && link.phone===current?.report_phone && link.tokenVersion===data.tokenVersion && !changed;
 return <div className="space-y-4 rounded-xl border p-4">
  <div className="space-y-1"><h5 className="font-semibold">{saved?'Contato sem conta no LeoFlow':'Novo contato por celular'}</h5><p className="text-pretty text-xs text-muted-foreground">Cadastre a pessoa para um envio individual ou para seus grupos. Ela recebe pelo Telegram sem precisar de login no LeoFlow.</p></div>
  <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="external-report-name">Nome do contato</Label><Input id="external-report-name" value={name} onChange={e=>setName(e.target.value)} maxLength={120} disabled={busy} placeholder="Ex.: Maria Silva"/></div><div className="space-y-2"><Label htmlFor="external-report-phone">Celular com DDD</Label><Input id="external-report-phone" type="tel" autoComplete="tel" value={phone} onChange={e=>setPhone(e.target.value)} disabled={busy} placeholder="(11) 99999-9999"/></div></div>
  <fieldset className="space-y-2"><legend className="text-sm font-medium">Células que o contato pode receber</legend><p className="text-xs text-muted-foreground">Escolha explicitamente as células deste setor. O relatório será individualizado por essa seleção.</p><div className="flex flex-wrap gap-3">{allowedCells.map(c=><label key={c.id} className="flex items-center gap-2 text-sm"><Checkbox aria-label={`Permitir ${c.name} para o contato`} checked={cells.includes(c.name)} disabled={busy} onCheckedChange={checked=>setCells(v=>checked===true?[...v,c.name]:v.filter(x=>x!==c.name))}/>{c.name}</label>)}</div></fieldset>
  <label className="flex items-center gap-2 text-sm"><Checkbox checked={enabled} disabled={busy} onCheckedChange={checked=>setEnabled(checked===true)}/>Receber relatórios</label>
  <details className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-medium">E-mail de entrega (opcional)</summary><div className="mt-3 space-y-2"><Label htmlFor="external-report-email">E-mail do contato</Label><Input id="external-report-email" type="email" value={email} disabled={busy} onChange={e=>setEmail(e.target.value)}/></div></details>
  {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy || !name.trim() || !phone.trim() || !cells.length} onClick={()=>save(false)}>Salvar contato por celular</Button>{!closeAfterSave && <Button type="button" variant="outline" disabled={busy || !enabled || !name.trim() || !cells.length || !data.configured || data.webhookReady===false} onClick={()=>save(true)}>Salvar e vincular Telegram</Button>}<Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>{closeAfterSave?'Cancelar cadastro':'Voltar à lista'}</Button></div>
  {saved && !closeAfterSave && <div className="space-y-3 border-t pt-4"><Badge variant={status.ready?'secondary':'outline'}>{status.label}</Badge><p className="text-xs text-muted-foreground">A pessoa abre seu link, toca em Iniciar e confirma o próprio telefone. Depois, envie o teste para ativar. O bot e a chave já cadastrados são reutilizados.</p>
   {linkValid && <div className="space-y-2"><Input aria-label="Link de vínculo Telegram" readOnly value={link.url}/><p className="text-xs text-muted-foreground">Link individual válido por 24 horas. Entregue somente a {current.name}.</p><Button type="button" variant="outline" disabled={busy} onClick={async()=>{try{await navigator.clipboard.writeText(link.url);toast.success('Link copiado.');}catch{toast.error('Selecione o campo e copie o link.');}}}>Copiar link</Button></div>}
   <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={busy} onClick={()=>action({action:'state'})}>Verificar confirmação</Button><Button type="button" variant="outline" disabled={busy || !enabled || changed || !destination?.link_verified_at || destination.token_version!==data.tokenVersion} onClick={()=>action({action:'test_recipient',id:destination.id},()=>toast.success('Teste aceito. Destinatário ativo.'))}>Enviar teste e ativar</Button>{destination?.active && <Button type="button" variant="outline" disabled={busy} onClick={()=>action({action:'activate_destination',id:destination.id,active:false})}>Pausar Telegram deste contato</Button>}</div>
   {status.ready && !changed && <p className="text-sm">Contato pronto para seleção em Envios e Grupos de contatos.</p>}
  </div>}
 </div>;
}
