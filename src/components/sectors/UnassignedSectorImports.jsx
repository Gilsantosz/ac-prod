import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { useSectorWorkspace } from './SectorWorkspace';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export default function UnassignedSectorImports() {
  const workspace = useSectorWorkspace();
  const client = useQueryClient();
  const [chosen, setChosen] = useState(null);
  const [confirmation, setConfirmation] = useState('');
  const list = useQuery({ queryKey: ['unassigned-sector-imports'], queryFn: async () => {
    const { data, error } = await supabase.rpc('list_unassigned_sector_imports_v1');
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Resposta inválida.');
    return data;
  } });
  const save = useMutation({ mutationFn: async () => {
    if (!workspace?.context?.id || !chosen || confirmation !== chosen.code) throw new Error('Confirme o setor e o código da importação.');
    const { data, error } = await supabase.rpc('assign_legacy_import_sector_v1', {
      p_batch_id: chosen.id, p_sector_id: workspace.context.id,
      p_revision: chosen.revision, p_confirmation: confirmation,
    });
    if (error || data?.success !== true) throw new Error('Não foi possível classificar. Atualize a lista e revise os vínculos; conflitos não são sobrescritos.');
    return data;
  }, onSuccess: async () => { setChosen(null); setConfirmation(''); await client.invalidateQueries(); } });
  if (!list.isPending && !list.error && !list.data?.length) return null;
  return <section className="space-y-3 rounded-2xl border border-amber-500/30 bg-card p-5">
    <h2 className="font-semibold">Importações antigas sem setor definido</h2>
    <p className="text-sm text-muted-foreground">Estes arquivos não têm vínculo comprovado com um setor. Os registros foram preservados e não aparecem nos indicadores até a classificação. Nenhum setor é atribuído automaticamente.</p>
    {list.isPending && <p role="status">Verificando importações…</p>}
    {list.error && <p role="alert">Não foi possível consultar as pendências. <Button variant="outline" onClick={() => list.refetch()}>Atualizar</Button></p>}
    {list.data?.map(row => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-sm">
      <div className="min-w-0"><strong>{row.code}</strong><p className="break-all text-muted-foreground">{row.file_name} · {row.total_parts ?? '—'} peças</p></div>
      <Button variant="outline" disabled={!workspace?.context || save.isPending} onClick={() => { setChosen(row); setConfirmation(''); save.reset(); }}>Classificar em {workspace?.context?.name || 'um setor'}</Button>
    </div>)}
    {!workspace?.context && <p className="text-sm">Escolha o setor no seletor superior para classificar.</p>}
    {chosen && <form className="space-y-3 rounded-xl border border-border p-4" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <p>Confirme que a importação <strong>{chosen.code}</strong> pertence a <strong>{workspace?.context?.name}</strong>. A classificação é auditada e não apaga nem altera a produção.</p>
      <label className="block text-sm">Digite o código {chosen.code}<Input value={confirmation} onChange={e => setConfirmation(e.target.value)} disabled={save.isPending} autoComplete="off" /></label>
      {save.error && <p role="alert" className="text-sm text-destructive">{save.error.message}</p>}
      <div className="flex gap-2"><Button type="submit" disabled={save.isPending || confirmation !== chosen.code}>{save.isPending ? 'Classificando…' : 'Confirmar classificação'}</Button><Button type="button" variant="outline" disabled={save.isPending} onClick={() => setChosen(null)}>Cancelar</Button></div>
    </form>}
    {save.isSuccess && <p role="status">Importação classificada no setor escolhido.</p>}
  </section>;
}
