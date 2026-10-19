import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertOctagon, RefreshCw, Search } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/lib/AuthContext';
import { applyResetLots, assertResetScope, captureResetScope, cleanupResetReceipt, listResetLots, pendingResetReceipts, previewResetLots, refreshAfterReset } from '@/lib/scopedPcpResetService';

export default function ScopedPcpResetDialog({ open, onOpenChange }) {
  const { user } = useAuth(); const client = useQueryClient();
  const [lots, setLots] = useState([]); const [selected, setSelected] = useState([]); const [search, setSearch] = useState('');
  const [preview, setPreview] = useState(null); const [confirmation, setConfirmation] = useState(''); const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false); const [error, setError] = useState(''); const [result, setResult] = useState(null); const [pending, setPending] = useState([]);
  const scope = useRef(null); const request = useRef(null); const generation = useRef(0);
  useEffect(() => {
    if (!open) return;
    const current = ++generation.current;
    scope.current = captureResetScope(user?.id); request.current = null;
    setSelected([]); setPreview(null); setConfirmation(''); setResult(null); setError(''); setSearch(''); setLoading(true);
    setPending(pendingResetReceipts(scope.current));
    listResetLots(scope.current).then(data => { if (generation.current === current) setLots(data); }).catch(e => { if (generation.current === current) setError(e.message); }).finally(() => { if (generation.current === current) setLoading(false); });
    return () => { generation.current++; };
  }, [open, user?.id]);
  const close = value => { if (!busy) onOpenChange(value); };
  const changeSelection = id => { if (busy) return; setSelected(ids => ids.includes(id) ? ids.filter(value => value !== id) : ids.length < 20 ? [...ids, id] : ids); setPreview(null); setConfirmation(''); setError(''); request.current = null; };
  const generatePreview = async () => {
    setBusy(true); setError('');
    try { const data = await previewResetLots(selected, scope.current); setPreview(data); request.current = crypto.randomUUID(); setConfirmation(''); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const apply = async () => {
    if (confirmation !== `EXCLUIR ${selected.length}` || !preview?.can_apply) return;
    setBusy(true); setError('');
    try {
      assertResetScope(scope.current);
      const data = await applyResetLots(preview, request.current, scope.current);
      setResult(data); setPending(pendingResetReceipts(scope.current));
      await refreshAfterReset(client);
      if (data.filesPending) toast.warning('Lotes excluídos. Há arquivos pendentes de limpeza.'); else toast.success('Lotes selecionados e registros vinculados excluídos.');
    } catch (e) { setError(e.message); setPending(pendingResetReceipts(scope.current)); } finally { setBusy(false); }
  };
  const resume = async () => {
    setBusy(true); setError('');
    try { for (const id of pending) await cleanupResetReceipt(id, scope.current); setPending([]); toast.success('Limpeza dos arquivos concluída.'); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const visible = lots.filter(lot => `${lot.general_lot_code || ''} ${lot.file_name}`.toLocaleLowerCase('pt-BR').includes(search.toLocaleLowerCase('pt-BR')));
  return <Dialog open={open} onOpenChange={close}><DialogContent className="flex max-h-[90dvh] flex-col overflow-hidden rounded-2xl sm:max-w-3xl" onEscapeKeyDown={event => busy && event.preventDefault()} onPointerDownOutside={event => busy && event.preventDefault()}>
    <DialogHeader><DialogTitle className="flex items-center gap-2"><AlertOctagon className="h-5 w-5 text-destructive" />Excluir registros por lote</DialogTitle><DialogDescription>Selecione um ou mais lotes deste setor. Confira a prévia antes de confirmar a exclusão definitiva.</DialogDescription></DialogHeader>
    <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
      {!!pending.length && <div className="rounded-xl border border-amber-400/40 bg-amber-500/5 p-3 text-sm">Há {pending.length} verificação(ões) de recibos e arquivos pendente(s). A retomada confere somente exclusões já confirmadas pelo banco.<Button variant="link" disabled={busy} onClick={resume}>Retomar limpeza de arquivos</Button></div>}
      {result ? <div role="status" className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4"><h3 className="font-bold">Exclusão confirmada</h3><p>{result.counts?.imports} lote(s), {result.counts?.pieces} peça(s), {result.counts?.readings} leitura(s) e {result.counts?.entries} apontamento(s) removidos.</p><p className="text-sm">Recibo: <span className="break-all font-mono">{result.request_id}</span></p>{result.filesPending && <p className="text-amber-700">{result.cleanupError}</p>}</div> : <>
        <div className="relative"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" /><Input aria-label="Buscar lotes para exclusão" placeholder="Buscar número do lote ou arquivo…" value={search} onChange={e => setSearch(e.target.value)} disabled={busy} className="pl-9" /></div>
        <p className="text-xs text-muted-foreground">{selected.length} de até 20 lotes selecionados · nenhum lote vem marcado</p>
        {loading ? <p role="status">Carregando lotes…</p> : <div className="max-h-56 overflow-y-auto rounded-xl border"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-card"><tr><th className="p-3">Selecionar / lote</th><th className="p-3">Arquivo PCP</th><th className="p-3">Peças na importação</th></tr></thead><tbody>{visible.map(lot => <tr key={lot.id} className="border-t"><td className="p-3"><label className="flex cursor-pointer items-center gap-2"><Checkbox checked={selected.includes(lot.id)} onCheckedChange={() => changeSelection(lot.id)} disabled={busy || (!selected.includes(lot.id) && selected.length >= 20)} aria-label={`Selecionar lote ${lot.general_lot_code || lot.file_name}`} /><strong>{lot.general_lot_code || 'Sem número'}</strong></label></td><td className="max-w-xs break-words p-3 text-xs">{lot.file_name}<span className="mt-1 block text-muted-foreground">{lot.status}</span></td><td className="p-3 tabular-nums">{lot.total_parts ?? '—'}</td></tr>)}</tbody></table>{!visible.length && <p className="p-5 text-center text-sm text-muted-foreground">Nenhum lote encontrado.</p>}</div>}
        {preview && <section aria-label="Prévia da exclusão" className="space-y-3 rounded-xl border border-destructive/30 p-4"><h3 className="font-bold">Lotes que serão excluídos: {preview.lots.map(lot => lot.lot || lot.file_name).join(', ')}</h3><dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">{[['Peças',preview.counts.pieces],['Leituras',preview.counts.readings],['Apontamentos',preview.counts.entries],['Reposições',preview.counts.replacements],['Relatórios CSV',preview.counts.csv_reports],['Imagens',preview.counts.images]].map(([label,value]) => <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-bold tabular-nums">{value}</dd></div>)}</dl><p className="text-xs text-muted-foreground">Pedidos compartilhados preservados: {preview.counts.shared_orders_preserved}. Cadastros de pessoas, células, máquinas, metas e a auditoria de segurança permanecem no sistema.</p>{preview.blockers.map(message => <p key={message} className="text-sm text-amber-700">{message}</p>)}{preview.can_apply && <div className="space-y-2"><Label htmlFor="reset-lots-confirm">A exclusão não pode ser desfeita. Digite <strong>EXCLUIR {selected.length}</strong> para confirmar.</Label><Input id="reset-lots-confirm" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={busy} autoComplete="off" /></div>}</section>}
      </>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
    <DialogFooter className="border-t pt-4"><Button variant="outline" disabled={busy} onClick={() => close(false)}>{result ? 'Fechar' : 'Cancelar'}</Button>{!result && <><Button variant="outline" onClick={generatePreview} disabled={busy || loading || !selected.length}>Conferir lotes selecionados</Button><Button variant="destructive" onClick={apply} disabled={busy || !preview?.can_apply || confirmation !== `EXCLUIR ${selected.length}`}>{busy && <RefreshCw className="mr-2 h-4 w-4 animate-spin" />}Excluir {selected.length || ''} lote(s) selecionado(s)</Button></>}</DialogFooter>
  </DialogContent></Dialog>;
}
