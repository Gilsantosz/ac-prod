import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { telegramReportAction } from '@/lib/telegramReports';
import { matchReportContact, matchReportPhoneList, recipientTelegramStatus, reportRecipients } from '@/lib/reportAudience';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Search, Users, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import ReportExternalContactForm from './ReportExternalContactForm';
import ReportAudienceSetup from './ReportAudienceSetup';

export default function ReportGroupEditor({data,group=null,members=[],onSaved,onCancel,channel='telegram'}) {
  const qc=useQueryClient();
  const [addedContacts,setAddedContacts]=useState([]);
  const recipients=[...new Map([...addedContacts,...reportRecipients(data)].map(p=>[p.id,p])).values()];
  const [name,setName]=useState(group?.name || ''), [query,setQuery]=useState('');
  const [phoneOnly,setPhoneOnly]=useState(channel==='telegram' && !group);
  const [phoneList,setPhoneList]=useState('');
  const [newContact,setNewContact]=useState(false);
  const [newPhone,setNewPhone]=useState('');
  const [selected,setSelected]=useState([...new Set(members.filter(m=>recipients.some(p=>p.id===(m.profile_id || m.contact_id))).map(m=>m.profile_id || m.contact_id))]);
  const [unavailable,setUnavailable]=useState(members.filter(m=>!recipients.some(p=>p.id===(m.profile_id || m.contact_id))));
  const [busy,setBusy]=useState(false), [error,setError]=useState('');
  const visible=recipients.filter(p=>(!phoneOnly || p.report_phone) && matchReportContact(p,query));
  const ready=selected.filter(id=>recipientTelegramStatus(recipients.find(p=>p.id===id),data).ready).length;
  const phones=matchReportPhoneList(recipients,phoneList);
  const phoneSelectionSize=new Set([...selected,...phones.ids]).size;
  const toggle=id=>setSelected(current=>current.includes(id)?current.filter(v=>v!==id):[...current,id]);
  async function save(event) {
    event.preventDefault();setError('');
    if (!name.trim() || !selected.length || unavailable.length || selected.length>50) return;
    setBusy(true);
    try {
      const result=await telegramReportAction({action:'save_group',id:group?.id,name:name.trim(),description:group?.description || '',members:selected.map(id=>recipients.find(p=>p.id===id)?.kind==='contact'?{contact_id:id}:{profile_id:id})});
      if (!result.group?.id) throw new Error('O sistema não confirmou o grupo. Atualize a lista antes de tentar novamente.');
      await Promise.all(['telegramReports','emailRecipientGroups','reportGroupMembers'].map(key=>qc.invalidateQueries({queryKey:[key]})));
      toast.success(group?'Grupo atualizado.':'Grupo criado.');
      onSaved(result.group);
    } catch(e) {setError(e.code==='REPORT_CONFIGURATION_INVALID'?'Confira o nome do grupo e os contatos selecionados.':e.message);}
    finally {setBusy(false);}
  }
  const contactAction=async(body,after)=>{setBusy(true);setError('');try{const result=await telegramReportAction(body);if(after)await after(result);}catch(e){setError(e.message);}finally{await qc.invalidateQueries({queryKey:['telegramReports']});setBusy(false);}};
  return <form onSubmit={save} className="min-w-0 space-y-4">
    <p className="text-pretty text-sm text-muted-foreground">Dê um nome ao grupo e adicione pessoas. Você pode cadastrar um celular aqui mesmo. Cada membro recebe uma mensagem individual.</p>
    <div className="space-y-2"><Label htmlFor="report-group-name">Nome do grupo</Label><Input id="report-group-name" value={name} onChange={e=>setName(e.target.value)} placeholder="Ex.: Equipe de produção LSM" maxLength={120} required disabled={busy}/></div>
    <Button type="button" variant="outline" disabled={busy} onClick={()=>{setNewPhone(/^[+\d\s().-]+$/.test(query)?query:'');setNewContact(true);}}>Adicionar pessoa ao grupo</Button>
    {newContact && <ReportExternalContactForm key={newPhone} data={data} action={contactAction} busy={busy} initialPhone={newPhone} saveLabel="Adicionar ao grupo" closeAfterSave onCancel={()=>setNewContact(false)} onSaved={contact=>{setAddedContacts(v=>[...v,{...contact,kind:'contact'}]);setSelected(v=>[...new Set([...v,contact.id])]);setQuery('');setNewContact(false);}}/>}
    <div className="relative"><Search className="absolute left-3 top-3 size-4 text-muted-foreground" aria-hidden="true"/><Input aria-label="Buscar contatos do grupo" placeholder="Buscar por nome, telefone ou e-mail" value={query} onChange={e=>setQuery(e.target.value)} className="pl-9"/></div>
    <label className="flex cursor-pointer items-center gap-2 text-sm"><Checkbox checked={phoneOnly} onCheckedChange={checked=>setPhoneOnly(checked===true)}/>Somente contatos com telefone cadastrado</label>
    <details className="space-y-3 rounded-lg border p-3"><summary className="cursor-pointer text-sm font-medium">Adicionar lista de celulares</summary><p className="text-pretty text-xs text-muted-foreground">Cole os números com DDD, um por linha ou separados por vírgula. O sistema encontra os contatos já cadastrados neste setor.</p><Textarea aria-label="Lista de celulares do grupo" value={phoneList} disabled={busy} onChange={e=>setPhoneList(e.target.value)} placeholder="(11) 99999-9999" rows={3}/>
      {phoneList.trim() && <div aria-live="polite" className="space-y-2 text-xs"><p>{phones.ids.length} contato(s) encontrado(s).</p>{phones.missing.length>0 && <div><p>Não cadastrados neste setor:</p><div className="mt-2 flex flex-wrap gap-2">{phones.missing.map(phone=><Button key={phone} type="button" variant="outline" size="sm" disabled={busy} onClick={()=>{setNewPhone(phone);setNewContact(true);}}>Cadastrar {phone}</Button>)}</div></div>}{phones.invalid.length>0 && <p>Confira {phones.invalid.length} número(s) com formato inválido.</p>}{phones.ambiguous.length>0 && <p>Há {phones.ambiguous.length} número(s) em mais de uma conta. Escolha a pessoa pela lista.</p>}{phoneSelectionSize>50 && <p role="alert" className="text-destructive">A seleção excede 50 contatos. Divida a lista em grupos menores.</p>}</div>}
      <Button type="button" variant="outline" size="sm" disabled={busy || !phones.ids.length || phoneSelectionSize>50} onClick={()=>setSelected(current=>[...new Set([...current,...phones.ids])])}>Adicionar contatos encontrados</Button>
    </details>
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-medium tabular-nums">{selected.length} contato(s) selecionado(s)</p><div className="flex gap-2"><Button type="button" variant="outline" size="sm" disabled={busy || !visible.length || new Set([...selected,...visible.map(p=>p.id)]).size>50} onClick={()=>setSelected(current=>[...new Set([...current,...visible.map(p=>p.id)])])}>Selecionar resultados</Button><Button type="button" variant="ghost" size="sm" disabled={busy || !selected.length} onClick={()=>setSelected([])}>Limpar seleção</Button></div></div>
    <div className="max-h-64 space-y-2 overflow-y-auto rounded-xl border p-2">
      {visible.map(p=>{const status=recipientTelegramStatus(p,data);return <label key={p.id} className="flex min-w-0 cursor-pointer items-center gap-3 rounded-lg p-3 hover:bg-muted/50"><Checkbox aria-label={`Incluir ${p.name || p.email} no grupo`} checked={selected.includes(p.id)} onCheckedChange={()=>toggle(p.id)} disabled={busy || !selected.includes(p.id) && selected.length>=50}/><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{p.name || p.email}</p><p className="truncate text-xs text-muted-foreground tabular-nums">{p.report_phone || 'Telefone não cadastrado'} · {p.report_email || p.email}</p></div><Badge variant={status.ready?'secondary':'outline'} className="shrink-0 text-xs">{status.label}</Badge></label>;})}
      {!visible.length && <p className="p-3 text-sm text-muted-foreground">Nenhum contato encontrado. Use Adicionar pessoa ao grupo para cadastrar aqui mesmo.</p>}
    </div>
    {unavailable.length>0 && <div role="alert" className="space-y-2 rounded-lg border p-3 text-sm"><p>Há integrantes indisponíveis neste setor. Confira cada um antes de alterar o grupo.</p>{unavailable.map(m=><div key={m.id} className="flex flex-wrap items-center justify-between gap-2"><span>{m.recipient_name_snapshot || m.external_email || 'Contato indisponível'}</span><Button type="button" variant="outline" size="sm" onClick={()=>setUnavailable(current=>current.filter(v=>v.id!==m.id))}>Remover do grupo</Button></div>)}</div>}
    <p className="text-pretty text-xs text-muted-foreground tabular-nums">{ready} de {selected.length} contatos prontos para Telegram. Até 50 contatos por grupo.</p>
    {channel==='telegram' && <ReportAudienceSetup recipients={selected.map(id=>recipients.find(p=>p.id===id)).filter(Boolean)} data={data} action={contactAction} busy={busy}/>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2 border-t pt-4"><Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancelar</Button><Button type="submit" disabled={busy || !name.trim() || !selected.length || selected.length>50 || unavailable.length>0}>{busy?<Loader2 className="mr-2 size-4 animate-spin"/>:<Users className="mr-2 size-4"/>}{group?'Salvar grupo':'Criar grupo'}</Button></div>
  </form>;
}
