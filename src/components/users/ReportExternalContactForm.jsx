import { useState } from 'react';
import { useCells } from '@/hooks/useCells';
import { useAuth } from '@/lib/AuthContext';
import { normalizeReportPhone } from '../../../supabase/functions/_shared/reportPhone.mjs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import ReportRecipientSetup from './ReportRecipientSetup';
import ReportRecipientRemoval from './ReportRecipientRemoval';
import { toast } from 'sonner';

export default function ReportExternalContactForm({data,action,busy,contact=null,onSaved,onCancel,closeAfterSave=false,initialPhone='',saveLabel}) {
 const {activeCells}=useCells(), {user}=useAuth();
 const [saved,setSaved]=useState(contact), [name,setName]=useState(contact?.name || ''), [phone,setPhone]=useState(contact?.report_phone || initialPhone);
 const [email,setEmail]=useState(contact?.report_email || ''), [cells,setCells]=useState(contact?.managed_cells || []), [enabled,setEnabled]=useState(contact?.report_delivery_enabled ?? true);
 const [error,setError]=useState('');
 const current=(data.contacts || []).find(c=>c.id===saved?.id) || saved;
 const scope=user?.role!=='admin'?(user?.managed_cells?.length?user.managed_cells:user?.cell?[user.cell]:user?.role==='operator'?[]:null):null;
 const allowedCells=activeCells.filter(c=>!scope || scope.includes(c.name));
 const changed=Boolean(current && (name.trim()!==current.name || phone!==current.report_phone || email!==(current.report_email || '') || enabled!==current.report_delivery_enabled || [...cells].sort().join('|')!==[...current.managed_cells].sort().join('|')));
 async function save() {
  setError(''); let normalized;
  try {normalized=normalizeReportPhone(phone);if(!normalized)throw new Error();}
  catch {setError('Informe um celular válido com DDD.');return;}
  if(!name.trim() || !cells.length){setError('Informe o nome e selecione as células que este contato pode receber.');return;}
  await action({action:'save_external_contact',contactId:saved?.id,name:name.trim(),phone:normalized,email,cells,enabled},async result=>{
   if(!result.contact?.id)throw new Error('O sistema não confirmou o cadastro do contato.');
   setSaved(result.contact);setPhone(result.contact.report_phone);
   toast.success('Contato salvo e disponível para grupos e envios.');
   if(closeAfterSave)onSaved?.(result.contact);
  });
 }
 return <div className="space-y-4 rounded-xl border p-4">
  <div className="space-y-1"><h5 className="font-semibold">{saved?'Editar contato':'Adicionar pessoa'}</h5><p className="text-pretty text-xs text-muted-foreground">Informe nome e celular e escolha o que a pessoa pode receber. Ela não precisa ter conta no LeoFlow.</p></div>
  {saved && !closeAfterSave && <ReportRecipientSetup key={saved.id} recipient={{...current,kind:'contact'}} data={data} action={action} busy={busy || changed}/>}
  {changed && !closeAfterSave && <p className="text-xs text-muted-foreground">Salve as alterações antes de copiar o link de ativação.</p>}
  <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="external-report-name">Nome do contato</Label><Input id="external-report-name" value={name} onChange={e=>setName(e.target.value)} maxLength={120} disabled={busy} placeholder="Ex.: Maria Silva"/></div><div className="space-y-2"><Label htmlFor="external-report-phone">Celular com DDD</Label><Input id="external-report-phone" type="tel" autoComplete="tel" value={phone} onChange={e=>setPhone(e.target.value)} disabled={busy} placeholder="(11) 99999-9999"/></div></div>
  <fieldset className="space-y-2"><legend className="text-sm font-medium">O que esta pessoa pode receber?</legend><p className="text-xs text-muted-foreground">Escolha as células para personalizar o relatório.</p><div className="flex flex-wrap gap-3">{allowedCells.map(c=><label key={c.id} className="flex items-center gap-2 text-sm"><Checkbox aria-label={`Permitir ${c.name} para o contato`} checked={cells.includes(c.name)} disabled={busy} onCheckedChange={checked=>setCells(v=>checked===true?[...v,c.name]:v.filter(x=>x!==c.name))}/>{c.name}</label>)}</div></fieldset>
  <label className="flex items-center gap-2 text-sm"><Checkbox checked={enabled} disabled={busy} onCheckedChange={checked=>setEnabled(checked===true)}/>Receber relatórios</label>
  <details className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-medium">E-mail de entrega (opcional)</summary><div className="mt-3 space-y-2"><Label htmlFor="external-report-email">E-mail do contato</Label><Input id="external-report-email" type="email" value={email} disabled={busy} onChange={e=>setEmail(e.target.value)}/></div></details>
  {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy || !name.trim() || !phone.trim() || !cells.length} onClick={save}>{saveLabel || 'Salvar contato por celular'}</Button><Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>{closeAfterSave?'Cancelar cadastro':'Voltar à lista'}</Button></div>
  {saved && !closeAfterSave && <ReportRecipientRemoval recipient={{...current,kind:'contact'}} action={action} busy={busy} onRemoved={onCancel}/>}

 </div>;
}
