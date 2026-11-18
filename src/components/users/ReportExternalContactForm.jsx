import { useState } from 'react';
import { useCells } from '@/hooks/useCells';
import { useAuth } from '@/lib/AuthContext';
import { useSectors } from '@/hooks/useSectors';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { telegramReportActionForSector } from '@/lib/telegramReports';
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
 // Extra sectors receive the same contact, each with its own cell list.
 const {sectors}=useSectors(), currentSector=getWorkspaceContext()?.id;
 const otherSectors=(sectors||[]).filter(sector=>sector.active!==false && sector.id!==currentSector);
 const [extraCells,setExtraCells]=useState({});
 const scopeFor=sector=>(sector.cells||[]).filter(cell=>cell.active!==false).map(cell=>cell.name).filter(name=>!scope || scope.includes(name));
 const toggleSector=(id,checked)=>setExtraCells(current=>{const next={...current}; if(checked) next[id]=[]; else delete next[id]; return next;});
 const toggleExtraCell=(id,name,checked)=>setExtraCells(current=>({...current,[id]:checked?[...current[id],name]:current[id].filter(x=>x!==name)}));
 async function saveOtherSectors(normalized){
  const failed=[];
  for(const [id,sectorCells] of Object.entries(extraCells)){
   const sector=otherSectors.find(item=>item.id===id);
   try{await telegramReportActionForSector(id,{action:'save_external_contact',name:name.trim(),phone:normalized,email,cells:sectorCells,enabled});}
   catch(cause){failed.push(`${sector?.name||'Setor'}: ${cause.message}`);}
  }
  if(failed.length) toast.error(`Contato salvo neste setor, mas não em: ${failed.join(' · ')}`);
  else if(Object.keys(extraCells).length) toast.success(`Contato também cadastrado em ${Object.keys(extraCells).length} ${Object.keys(extraCells).length===1?'outro setor':'outros setores'}.`);
 }
 const current=(data.contacts || []).find(c=>c.id===saved?.id) || saved;
 const scope=user?.role!=='admin'?(user?.managed_cells?.length?user.managed_cells:user?.cell?[user.cell]:user?.role==='operator'?[]:null):null;
 const allowedCells=activeCells.filter(c=>!scope || scope.includes(c.name));
 const changed=Boolean(current && (name.trim()!==current.name || phone!==current.report_phone || email!==(current.report_email || '') || enabled!==current.report_delivery_enabled || [...cells].sort().join('|')!==[...current.managed_cells].sort().join('|')));
 async function save() {
  setError(''); let normalized;
  try {normalized=normalizeReportPhone(phone);if(!normalized)throw new Error();}
  catch {setError('Informe um celular válido com DDD.');return;}
  if(!name.trim() || !cells.length){setError('Informe o nome e selecione as células que este contato pode receber.');return;}
  if(Object.values(extraCells).some(list=>!list.length)){setError('Escolha ao menos uma célula em cada setor marcado.');return;}
  await action({action:'save_external_contact',contactId:saved?.id,name:name.trim(),phone:normalized,email,cells,enabled},async result=>{
   if(!result.contact?.id)throw new Error('O sistema não confirmou o cadastro do contato.');
   setSaved(result.contact);setPhone(result.contact.report_phone);
   toast.success('Contato salvo e disponível para grupos e envios.');
   if(!saved) await saveOtherSectors(normalized);
   if(closeAfterSave)onSaved?.(result.contact);
  });
 }
 return <div className="space-y-4 rounded-xl border p-4">
  <div className="space-y-1"><h5 className="font-semibold">{saved?'Editar contato':'Adicionar pessoa'}</h5><p className="text-pretty text-xs text-muted-foreground">Informe nome e celular e escolha o que a pessoa pode receber. Ela não precisa ter conta no LeoFlow.</p></div>
  {saved && !closeAfterSave && <ReportRecipientSetup key={saved.id} recipient={{...current,kind:'contact'}} data={data} action={action} busy={busy || changed}/>}
  {changed && !closeAfterSave && <p className="text-xs text-muted-foreground">Salve as alterações antes de copiar o link de ativação.</p>}
  <div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="external-report-name">Nome do contato</Label><Input id="external-report-name" value={name} onChange={e=>setName(e.target.value)} maxLength={120} disabled={busy} placeholder="Ex.: Maria Silva"/></div><div className="space-y-2"><Label htmlFor="external-report-phone">Celular com DDD</Label><Input id="external-report-phone" type="tel" autoComplete="tel" value={phone} onChange={e=>setPhone(e.target.value)} disabled={busy} placeholder="(11) 99999-9999"/></div></div>
  <fieldset className="space-y-2"><legend className="text-sm font-medium">O que esta pessoa pode receber?</legend><p className="text-xs text-muted-foreground">Escolha as células para personalizar o relatório.</p><div className="flex flex-wrap gap-3">{allowedCells.map(c=><label key={c.id} className="flex items-center gap-2 text-sm"><Checkbox aria-label={`Permitir ${c.name} para o contato`} checked={cells.includes(c.name)} disabled={busy} onCheckedChange={checked=>setCells(v=>checked===true?[...v,c.name]:v.filter(x=>x!==c.name))}/>{c.name}</label>)}</div></fieldset>
  {!saved && otherSectors.length>0 && <fieldset className="space-y-2 rounded-lg border p-3"><legend className="px-1 text-sm font-medium">Cadastrar também em outros setores</legend><p className="text-xs text-muted-foreground">O contato recebe relatórios de cada setor marcado, só das células escolhidas nele.</p>
   {otherSectors.map(sector=><div key={sector.id} className="space-y-2"><label className="flex items-center gap-2 text-sm"><Checkbox aria-label={`Cadastrar também no setor ${sector.name}`} checked={Boolean(extraCells[sector.id])} disabled={busy} onCheckedChange={checked=>toggleSector(sector.id,checked===true)}/>{sector.name}</label>
    {extraCells[sector.id] && <div className="flex flex-wrap gap-3 pl-6">{scopeFor(sector).map(cell=><label key={cell} className="flex items-center gap-2 text-sm"><Checkbox aria-label={`Permitir ${cell} no setor ${sector.name}`} checked={extraCells[sector.id].includes(cell)} disabled={busy} onCheckedChange={checked=>toggleExtraCell(sector.id,cell,checked===true)}/>{cell}</label>)}{!scopeFor(sector).length && <p className="text-xs text-muted-foreground">Você não tem células autorizadas neste setor.</p>}</div>}
   </div>)}
  </fieldset>}
  <label className="flex items-center gap-2 text-sm"><Checkbox checked={enabled} disabled={busy} onCheckedChange={checked=>setEnabled(checked===true)}/>Receber relatórios</label>
  <details className="rounded-lg border p-3"><summary className="cursor-pointer text-sm font-medium">E-mail de entrega (opcional)</summary><div className="mt-3 space-y-2"><Label htmlFor="external-report-email">E-mail do contato</Label><Input id="external-report-email" type="email" value={email} disabled={busy} onChange={e=>setEmail(e.target.value)}/></div></details>
  {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy || !name.trim() || !phone.trim() || !cells.length} onClick={save}>{saveLabel || 'Salvar contato por celular'}</Button><Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>{closeAfterSave?'Cancelar cadastro':'Voltar à lista'}</Button></div>
  {saved && !closeAfterSave && <ReportRecipientRemoval recipient={{...current,kind:'contact'}} action={action} busy={busy} onRemoved={onCancel}/>}

 </div>;
}
