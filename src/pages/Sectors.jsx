import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Plus, Pencil, Users, Boxes, ShieldCheck, LayoutGrid, List, Search, Info, X, Power, Settings } from 'lucide-react';
import { ReferencePageHeader } from '@/components/design/ReferencePage';
import '@/components/users/adminDesignRevision.css';
import '@/components/design/block3AdminReference.css';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useAuth } from '@/lib/AuthContext';
import { useSectors } from '@/hooks/useSectors';
import { getSectorOptions, saveSector, activateSectorAccess } from '@/lib/sectorService';

import UnassignedSectorImports from '@/components/sectors/UnassignedSectorImports';

const emptyForm = () => ({ name: '', description: '', active: true, cellIds: [], operatorIds: [], profileIds: [] });

function AssignmentList({ title, hint, items, selected, onChange, icon: Icon }) {
  const [search, setSearch] = useState('');
  const visible = items.filter((item) => `${item.name} ${item.email || ''}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')));
  return <fieldset className="min-w-0 space-y-3 rounded-2xl border border-border p-4">
    <legend className="flex items-center gap-2 px-1 text-sm font-semibold"><Icon className="h-4 w-4" />{title} <span className="text-muted-foreground">({selected.length})</span></legend>
    <p className="text-xs text-muted-foreground">{hint}</p>
    <Input aria-label={`Buscar ${title.toLowerCase()}`} placeholder="Buscar pelo nome" value={search} onChange={(e) => setSearch(e.target.value)} />
    <div className="max-h-56 space-y-1 overflow-y-auto">
      {visible.map((item) => <label key={item.id} className="flex cursor-pointer items-center gap-3 rounded-lg p-2 hover:bg-secondary">
        <input type="checkbox" className="h-4 w-4 accent-primary" disabled={item.disabled} checked={selected.includes(item.id)} onChange={(e) => onChange(e.target.checked ? [...selected, item.id] : selected.filter((id) => id !== item.id))} />
        <span className="min-w-0 text-sm"><span className="block">{item.name || item.email || 'Sem nome'}{item.active === false ? ' (inativo)' : ''}</span>{item.email && <span className="block break-all text-xs text-muted-foreground">{item.email}</span>}{item.disabled && <span className="block text-xs text-muted-foreground">Vinculada a outro setor</span>}</span>
      </label>)}
      {!visible.length && <p className="py-3 text-sm text-muted-foreground">Nenhum registro encontrado.</p>}
    </div>
  </fieldset>;
}

export default function Sectors() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { sectors = [], isLoading, error, refetch, accessStatus, isAdmin: serverAdmin } = useSectors();
  const [activationOpen, setActivationOpen] = useState(false);
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState('');
  const [view, setView] = useState('cards');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [noticeVisible, setNoticeVisible] = useState(true);
  const filteredSectors = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('pt-BR');
    return sectors.filter(sector => (status === 'all' || sector.active === (status === 'active')) &&
      `${sector.name} ${sector.description || ''} ${(sector.cells || []).map(cell => cell.name).join(' ')}`.toLocaleLowerCase('pt-BR').includes(query));
  }, [sectors, search, status]);
  const admin = serverAdmin === true && user?.active !== false;
  const options = useQuery({ queryKey: ['sector-options', user?.id], queryFn: getSectorOptions, enabled: admin && Boolean(form), staleTime: 0 });
  const mutation = useMutation({
    mutationFn: saveSector,
    onSuccess: async (_data, variables) => {
      setSaved(`Setor ${variables.name.trim()} salvo com sucesso.`);
      setForm(null);
      await Promise.all(['sectors', 'sector-options', 'production', 'dailyGoals', 'cells'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
    },
  });
  const activation = useMutation({
    mutationFn: activateSectorAccess,
    onSuccess: async () => {
      setActivationOpen(false);
      setSaved('Controle por setor ativado. Cada conta visualiza apenas os setores autorizados.');
      await queryClient.invalidateQueries();
    },
  });
  const counts = useMemo(() => ({ active: sectors.filter((s) => s.active).length, cells: new Set(sectors.flatMap((s) => (s.cells || []).map((c) => c.id))).size }), [sectors]);
  const open = (sector) => {
    mutation.reset(); setSaved('');
    setForm(sector ? { id: sector.id, expectedUpdatedAt: sector.updated_at, name: sector.name, description: sector.description || '', active: sector.active, cellIds: (sector.cells || []).map((c) => c.id), operatorIds: (sector.operators || []).map((o) => o.id), profileIds: sector.profile_ids || [] } : emptyForm());
  };
  if (isLoading) return <div role="status" className="p-8">Verificando acesso ao cadastro de setores…</div>;
  if (!admin && !error) return <div role="alert" className="p-8">Somente administradores podem configurar setores e autorizar acessos.</div>;
  if (error) return <div role="alert" className="space-y-3 p-8"><p>Não foi possível confirmar seu acesso ao cadastro de setores.</p><Button variant="outline" onClick={() => refetch()}>Tentar novamente</Button></div>;
  return <div className="lf-reference-page people-admin-sectors b3-sectors-reference">
    <ReferencePageHeader eyebrow="Administração" title="Setores" description="Organize as células de produção, vincule operadores e autorize consultas por setor." icon={LayoutGrid} actions={<Button onClick={() => open()} className="gap-2"><Plus className="h-4 w-4" />Novo setor</Button>} />
    <p className="sr-only">{counts.active} setores ativos · {counts.cells} células vinculadas. Administradores têm acesso a todos os setores.</p>
    <div className="b3-sector-toolbar"><div className="relative min-w-48 flex-1"><Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input aria-label="Buscar setores" placeholder="Buscar por setor, descrição ou célula" className="pl-9" value={search} onChange={event => setSearch(event.target.value)} /></div><select aria-label="Situação dos setores" className="h-10 rounded-lg border border-input bg-background px-3 text-sm" value={status} onChange={event => setStatus(event.target.value)}><option value="all">Todas as situações</option><option value="active">Ativos</option><option value="inactive">Inativos</option></select><span className="text-xs text-muted-foreground" role="status">{filteredSectors.length} de {sectors.length} setores</span><div role="group" aria-label="Visualização dos setores" className="flex gap-2"><Button variant={view === 'cards' ? 'default' : 'outline'} aria-pressed={view === 'cards'} onClick={() => setView('cards')} className="gap-2"><LayoutGrid className="size-4" />Cards</Button><Button variant={view === 'list' ? 'default' : 'outline'} aria-pressed={view === 'list'} onClick={() => setView('list')} className="gap-2"><List className="size-4" />Lista</Button></div></div>
    {noticeVisible && <div className="b3-sector-notice"><span><Info className="size-6" /></span><div><strong>Vincular operadores × Autorizar consultas</strong><p>Vínculos independentes. Operadores organizam a equipe. Contas autorizadas controlam quem visualiza o setor; o apontamento continua sujeito às permissões operacionais.</p></div><Button variant="ghost" size="icon" aria-label="Fechar aviso de vínculos independentes" onClick={() => setNoticeVisible(false)}><X className="size-4" /></Button></div>}
    {saved && <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">{saved}</p>}
    {error ? <div role="alert" className="rounded-xl border border-destructive/30 p-4"><p>Não foi possível consultar os setores. Verifique a conexão e a disponibilidade do cadastro.</p><Button variant="outline" className="mt-3" onClick={() => refetch()}>Tentar novamente</Button></div> : isLoading ? <p role="status">Carregando setores…</p> : !sectors.length ? <div className="rounded-2xl border border-dashed border-border p-10 text-center"><Building2 className="mx-auto mb-4 h-8 w-8 text-muted-foreground" /><h2 className="font-semibold">Crie o primeiro setor</h2><p className="mt-2 text-sm text-muted-foreground">Selecione as células, os operadores e as pessoas autorizadas a visualizar seus indicadores.</p></div> : !filteredSectors.length ? <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center"><p className="text-sm text-muted-foreground">Nenhum setor corresponde à busca e à situação selecionada.</p><Button variant="outline" className="mt-3" onClick={() => { setSearch(''); setStatus('all'); }}>Limpar filtros</Button></div> : view === 'list' ? <div role="region" aria-label="Lista de setores" tabIndex={0} className="overflow-x-auto rounded-2xl border border-border bg-card"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-secondary/50 text-xs text-muted-foreground"><tr>{['Setor','Situação','Células','Operadores','Acessos autorizados','Ações'].map(label => <th key={label} className="p-4">{label}</th>)}</tr></thead><tbody>{filteredSectors.map(sector => <tr key={sector.id} className="border-t border-border align-top"><td className="p-4"><strong>{sector.name}</strong>{sector.description && <p className="mt-1 text-xs text-muted-foreground">{sector.description}</p>}</td><td className="p-4">{sector.active ? 'Ativo' : 'Inativo'}</td><td className="max-w-md p-4">{(sector.cells || []).map(c => c.name).join(', ') || 'Sem células vinculadas.'}</td><td className="p-4">{sector.operators?.length || 0}</td><td className="p-4">{sector.profile_ids?.length || 0}</td><td className="p-4"><Button variant="ghost" size="icon" aria-label={`Editar setor ${sector.name}`} onClick={() => open(sector)}><Pencil className="size-4" /></Button></td></tr>)}</tbody></table></div> : <div className="sector-reference-grid">
      {filteredSectors.map((sector, index) => <article key={sector.id} className="sector-reference-card" data-tone={index % 2 ? 'blue' : 'purple'}>
        <header className="b3-sector-card-heading"><span className="b3-sector-avatar"><LayoutGrid className="size-7" /></span><div><h2>{sector.name}</h2></div><span className="b3-state" data-active={sector.active}>{sector.active ? 'Ativo' : 'Inativo'}</span><Button variant="outline" size="icon" onClick={() => open(sector)} aria-label={`Editar setor ${sector.name}`}><Pencil className="size-5" /></Button></header>
        <p className="b3-sector-description">{sector.description || 'Sem descrição cadastrada.'}</p>
        <div className="b3-sector-metrics"><div><Boxes /><span>Células vinculadas</span><strong>{sector.cells?.length || 0}</strong><small>{(sector.cells || []).map(cell => cell.name).join(', ') || 'Sem células vinculadas.'}</small></div><div><Users /><span>Operadores vinculados</span><strong>{sector.operators?.length || 0}</strong><small>Colaboradores cadastrados neste setor.</small></div><div><ShieldCheck /><span>Acessos autorizados</span><strong>{sector.profile_ids?.length || 0}</strong><small>Usuários que podem visualizar este setor.</small></div></div>
      </article>)}
    </div>}
        {accessStatus?.enforced === false && <div className="b3-sector-activation">
      <span className="b3-sector-activation-icon"><Settings className="size-7" /></span><div className="max-w-2xl"><h2 className="font-semibold">Controle por setor</h2><p className="mt-1 text-sm text-muted-foreground">O acesso atual das equipes continua válido durante o cadastro. Vincule células e pessoas autorizadas e ative o controle quando estiver tudo pronto.</p></div>
      <Button variant="outline" disabled={!accessStatus.can_activate} onClick={() => { activation.reset(); setActivationOpen(true); }}><Power className="size-4" />Ativar controle por setor</Button>
    </div>}
    {accessStatus?.enforced === true && <div className="b3-sector-activation"><span className="b3-sector-activation-icon"><Settings className="size-7" /></span><div className="max-w-2xl"><h2 className="font-semibold">Controle por setor</h2><p className="mt-1 text-sm text-muted-foreground">Controle por setor ativo. Contas sem autorização não visualizam os indicadores. Os vínculos e as permissões operacionais continuam sendo validados pelo servidor.</p></div><Button variant="outline" disabled><ShieldCheck className="size-4" />Controle por setor ativo</Button></div>}
    <details className="user-sector-disclosure"><summary>Importações sem setor e pendências de vínculo</summary><UnassignedSectorImports /></details>
    <Dialog open={Boolean(form)} onOpenChange={(isOpen) => { if (!isOpen && !mutation.isPending) setForm(null); }}>
      <DialogContent className="leoflow-design-dialog max-h-[90dvh] overflow-y-auto sm:max-w-5xl">
        <DialogHeader><DialogTitle>{form?.id ? 'Editar setor' : 'Novo setor'}</DialogTitle><DialogDescription>O vínculo de operadores organiza a equipe. Autorize a visualização separadamente em Pessoas autorizadas.</DialogDescription></DialogHeader>
        {form && <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (form.name.trim()) mutation.mutate({ ...form, name: form.name.trim(), description: form.description.trim() }); }}>
          <div className="grid gap-4 sm:grid-cols-2"><div className="space-y-2"><Label htmlFor="sector-name">Nome do setor</Label><Input id="sector-name" value={form.name} maxLength={100} required onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Usinagem" /></div><div className="space-y-2"><Label htmlFor="sector-description">Descrição</Label><Input id="sector-description" maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div></div>
          <label className="flex items-center gap-3 text-sm"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />Setor ativo e disponível para consulta</label>
          {options.isPending ? <p role="status">Carregando vínculos disponíveis…</p> : options.isError ? <div role="alert">Não foi possível carregar os vínculos. <Button variant="outline" onClick={() => options.refetch()} type="button">Tentar novamente</Button></div> : <div className="grid items-start gap-4 md:grid-cols-3">
            <AssignmentList title="Células" hint="A produção e as metas dessas células compõem os indicadores do setor." icon={Boxes} items={(options.data?.cells || []).map((cell) => ({ ...cell, disabled: Boolean(cell.sector_id && cell.sector_id !== form.id) }))} selected={form.cellIds} onChange={(cellIds) => setForm({ ...form, cellIds })} />
            <AssignmentList title="Operadores" hint="Equipe vinculada ao setor. Esse vínculo não concede acesso ao painel." icon={Users} items={options.data?.operators || []} selected={form.operatorIds} onChange={(operatorIds) => setForm({ ...form, operatorIds })} />
            <AssignmentList title="Pessoas autorizadas" hint="Somente estas contas e os administradores podem visualizar o setor." icon={ShieldCheck} items={options.data?.profiles || []} selected={form.profileIds} onChange={(profileIds) => setForm({ ...form, profileIds })} />
          </div>}
          {mutation.isError && <p role="alert" className="text-sm text-destructive">{mutation.error?.message || 'Não foi possível salvar o setor.'}</p>}
          <div className="flex justify-end gap-3 border-t border-border pt-4"><Button type="button" variant="outline" disabled={mutation.isPending} onClick={() => setForm(null)}>Cancelar</Button><Button type="submit" disabled={!form.name.trim() || mutation.isPending || !options.isSuccess}>{mutation.isPending ? 'Salvando…' : 'Salvar setor'}</Button></div>
        </form>}
      </DialogContent>
    </Dialog>
    <Dialog open={activationOpen} onOpenChange={(open) => { if (!activation.isPending) setActivationOpen(open); }}>
      <DialogContent><DialogHeader><DialogTitle>Ativar o acesso por setor</DialogTitle><DialogDescription>As permissões por setor passam a valer no banco assim que você confirmar.</DialogDescription></DialogHeader>
        <p className="text-sm">{accessStatus?.active_sector_count || 0} setores ativos · {accessStatus?.assigned_cell_count || 0} células vinculadas · {accessStatus?.authorized_profile_count || 0} contas autorizadas.</p>
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm"><strong>{accessStatus?.unassigned_profile_count ?? 'As'} contas sem vínculo</strong> ficarão sem acesso aos indicadores por setor. Administradores continuam com acesso geral. Revise também os vínculos dos operadores que usam a coleta.</p>
        {activation.isError && <p role="alert" className="text-sm text-destructive">{activation.error?.message || 'Não foi possível ativar o controle.'}</p>}
        <div className="flex justify-end gap-3"><Button variant="outline" disabled={activation.isPending} onClick={() => setActivationOpen(false)}>Revisar cadastro</Button><Button disabled={activation.isPending || !accessStatus?.can_activate} onClick={() => activation.mutate()}>{activation.isPending ? 'Ativando…' : 'Confirmar ativação'}</Button></div>
      </DialogContent>
    </Dialog>
  </div>;
}
