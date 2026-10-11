import { useState } from 'react';
import ReportAudiencePicker from './ReportAudiencePicker';
import ReportGroupEditor from './ReportGroupEditor';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Users, Clock, Loader2 } from 'lucide-react';

export default function EmailScheduleForm({form,setForm,data,members,membersKnown,types,frequencies,formats,activeCells,onSave,onCancel,busy,error}) {
  const [groupOpen,setGroupOpen]=useState(false), [validation,setValidation]=useState('');
  const set=(key,value)=>setForm(current=>({...current,[key]:value}));
  const toggle=(key,value)=>set(key,(form[key] || []).includes(value)?form[key].filter(v=>v!==value):[...(form[key] || []),value]);
  return <>
    <form onSubmit={event=>{event.preventDefault();setValidation('');if(!form.recipient_profile_ids.length && !form.recipient_group_ids.length){setValidation('Escolha pelo menos um contato ou grupo.');return;}if(!form.report_types.length){setValidation('Escolha pelo menos um relatório.');return;}onSave();}} className="space-y-5">
      <div className="space-y-2"><Label htmlFor="email-send-name">Nome do envio</Label><Input id="email-send-name" value={form.name} onChange={e=>set('name',e.target.value)} placeholder="Ex.: Resumo diário da equipe" required/></div>
      <Card className="space-y-3 p-4"><h4 className="flex items-center gap-2 font-semibold"><Users className="size-4 text-primary"/>1. Quem recebe</h4><ReportAudiencePicker data={data} members={members} membersKnown={membersKnown} profileIds={form.recipient_profile_ids} groupIds={form.recipient_group_ids} onProfilesChange={ids=>set('recipient_profile_ids',ids)} onGroupsChange={ids=>set('recipient_group_ids',ids)} onCreateGroup={()=>setGroupOpen(true)} channel="email" busy={busy}/></Card>
      <Card className="space-y-3 p-4"><h4 className="flex items-center gap-2 font-semibold"><Clock className="size-4 text-primary"/>2. Quando enviar</h4><div className="grid gap-3 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="email-send-time">Horário de Brasília</Label><Input id="email-send-time" type="time" value={form.time_local?.slice(0,5)} onChange={e=>set('time_local',e.target.value)} required/></div><div className="space-y-2"><Label>Frequência</Label><Select value={form.frequency} onValueChange={value=>set('frequency',value)}><SelectTrigger aria-label="Frequência do e-mail"><SelectValue/></SelectTrigger><SelectContent>{frequencies.map(f=><SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}</SelectContent></Select></div></div><p className="text-sm text-muted-foreground">Relatório: {form.report_types.map(id=>types.find(t=>t.value===id)?.label || id).join(', ')}.</p></Card>
      <details className="rounded-xl border p-4"><summary className="cursor-pointer text-sm font-medium">Personalizar relatório e formato</summary><div className="mt-4 space-y-4"><fieldset className="space-y-2"><legend className="text-sm font-medium">Relatórios do e-mail</legend><div className="grid gap-3 sm:grid-cols-2">{types.map(t=><label key={t.value} className="flex items-center gap-2 text-sm"><Checkbox checked={form.report_types.includes(t.value)} onCheckedChange={()=>{const ids=form.report_types.includes(t.value)?form.report_types.filter(id=>id!==t.value):[...form.report_types,t.value];setForm(current=>({...current,report_types:ids,report_type:ids[0] || 'daily_production'}));}}/>{t.label}</label>)}</div></fieldset><div className="space-y-2"><Label>Formato de entrega</Label><Select value={form.format} onValueChange={value=>set('format',value)}><SelectTrigger aria-label="Formato do e-mail"><SelectValue/></SelectTrigger><SelectContent>{formats.map(f=><SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}</SelectContent></Select></div><fieldset className="space-y-2"><legend className="text-sm font-medium">Células do relatório</legend><p className="text-xs text-muted-foreground">Sem seleção, inclui todas as células autorizadas.</p><div className="flex flex-wrap gap-3">{activeCells.map(c=><label key={c.id} className="flex items-center gap-2 text-sm"><Checkbox checked={form.cell_filter.includes(c.name)} onCheckedChange={()=>toggle('cell_filter',c.name)}/>{c.name}</label>)}</div></fieldset></div></details>
      <label className="flex items-center gap-3 text-sm"><Checkbox checked={form.enabled} onCheckedChange={checked=>set('enabled',checked===true)}/>Ativar envio automático ao salvar</label>
      {(validation || error) && <p role="alert" className="text-sm text-destructive">{validation || error}</p>}
      <div className="flex flex-wrap justify-end gap-2 border-t pt-4"><Button type="button" variant="outline" disabled={busy} onClick={onCancel}>Cancelar</Button><Button type="submit" disabled={busy || !form.name.trim()}>{busy && <Loader2 className="mr-2 size-4 animate-spin"/>}Salvar envio</Button></div>
    </form>
    <Dialog open={groupOpen} onOpenChange={setGroupOpen}><DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] min-w-0 max-w-2xl overflow-y-auto"><DialogHeader><DialogTitle>Criar grupo de contatos</DialogTitle></DialogHeader>{groupOpen && <ReportGroupEditor data={data} channel="email" onCancel={()=>setGroupOpen(false)} onSaved={group=>{setForm(current=>({...current,recipient_group_ids:[...new Set([...current.recipient_group_ids,group.id])]}));setGroupOpen(false);}}/>}</DialogContent></Dialog>
  </>;
}
