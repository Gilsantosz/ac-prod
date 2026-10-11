import { useState } from 'react';
import { matchReportContact, recipientTelegramStatus, selectedReportProfiles } from '@/lib/reportAudience';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Plus, Search, Users, UserRound } from 'lucide-react';

export default function ReportAudiencePicker({data,profileIds=[],groupIds=[],members=[],membersKnown=false,onProfilesChange,onGroupsChange,onCreateGroup,onManageContacts,channel='telegram',busy=false}) {
  const [query,setQuery]=useState('');
  const recipients=data.recipients || [], groups=data.groups || [];
  const visible=recipients.filter(p=>matchReportContact(p,query));
  const selected=selectedReportProfiles(profileIds,groupIds,members);
  const status=p=>channel==='telegram'?recipientTelegramStatus(p,data):{ready:Boolean(p?.report_delivery_enabled && (p.report_email || p.email)),label:p?.report_delivery_enabled?'E-mail cadastrado':'Recebimento pausado'};
  const pending=selected.filter(id=>!status(recipients.find(p=>p.id===id)).ready).length;
  const toggle=(ids,id,change)=>change(ids.includes(id)?ids.filter(v=>v!==id):[...ids,id]);
  return <div className="min-w-0 space-y-3">
    <Tabs defaultValue={groups.length?'groups':'people'}>
      <TabsList className="grid w-full grid-cols-2"><TabsTrigger value="groups" className="gap-2"><Users className="size-4"/>Grupos{groupIds.length>0 && <span className="tabular-nums">({groupIds.length})</span>}</TabsTrigger><TabsTrigger value="people" className="gap-2"><UserRound className="size-4"/>Contatos{profileIds.length>0 && <span className="tabular-nums">({profileIds.length})</span>}</TabsTrigger></TabsList>
      <TabsContent value="groups" className="space-y-3">
        <p className="text-pretty text-xs text-muted-foreground">Escolha um grupo de números cadastrados. Cada membro recebe uma mensagem individual conforme suas células autorizadas.</p>
        <div className="max-h-60 space-y-2 overflow-y-auto">{groups.map(g=>{const count=members.filter(m=>m.group_id===g.id).length;return <label key={g.id} className="flex cursor-pointer items-center gap-3 rounded-xl border p-3"><Checkbox aria-label={g.name} checked={groupIds.includes(g.id)} onCheckedChange={()=>toggle(groupIds,g.id,onGroupsChange)} disabled={busy}/><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{g.name}</p>{membersKnown && <p className="text-xs text-muted-foreground tabular-nums">{count} contato(s)</p>}</div></label>;})}</div>
        {!groups.length && <p className="text-sm text-muted-foreground">Crie um grupo para selecionar seus contatos de uma só vez.</p>}
        {onCreateGroup && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onCreateGroup}><Plus className="mr-2 size-4"/>Criar grupo de contatos</Button>}
      </TabsContent>
      <TabsContent value="people" className="space-y-3">
        <div className="relative"><Search className="absolute left-3 top-3 size-4 text-muted-foreground"/><Input aria-label="Buscar destinatários do envio" placeholder="Buscar nome, telefone ou e-mail" value={query} onChange={e=>setQuery(e.target.value)} className="pl-9"/></div>
        <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" disabled={busy || !visible.length} onClick={()=>onProfilesChange([...new Set([...profileIds,...visible.map(p=>p.id)])])}>Selecionar resultados</Button><Button type="button" variant="ghost" size="sm" disabled={busy || !profileIds.length} onClick={()=>onProfilesChange([])}>Limpar contatos</Button>{onManageContacts && <Button type="button" variant="ghost" size="sm" onClick={onManageContacts}>Cadastrar / vincular contatos</Button>}</div>
        <div className="max-h-60 space-y-2 overflow-y-auto">{visible.map(p=>{const readiness=status(p);return <label key={p.id} className="flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border p-3"><Checkbox aria-label={`${p.name || p.email} · ${readiness.label}`} checked={profileIds.includes(p.id)} onCheckedChange={()=>toggle(profileIds,p.id,onProfilesChange)} disabled={busy}/><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{p.name || p.email}</p><p className="truncate text-xs text-muted-foreground tabular-nums">{channel==='telegram'?p.report_phone || 'Telefone não cadastrado':p.report_email || p.email}</p></div><Badge variant={readiness.ready?'secondary':'outline'} className="max-w-28 whitespace-normal text-center text-xs">{readiness.label}</Badge></label>;})}</div>
        {!visible.length && <p className="text-sm text-muted-foreground">Nenhum contato encontrado. Ajuste a busca ou cadastre em Destinatários.</p>}
      </TabsContent>
    </Tabs>
    <div aria-live="polite" className="rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
      {membersKnown || !groupIds.length?<span className="tabular-nums">{selected.length} contato(s) selecionado(s). {pending>0 && `${pending} com configuração pendente. `}</span>:<span>{groupIds.length} grupo(s) e {profileIds.length} contato(s) selecionados. </span>}
      Uma pessoa escolhida no grupo e nos contatos recebe uma única entrega.
    </div>
  </div>;
}
