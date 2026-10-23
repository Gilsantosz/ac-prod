import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { listSavedPieceLabelRecipients } from '@/lib/savedPieceLabelsService';
import { withLabelDeadline } from '@/lib/savedPieceLabelSelection';

const PAGE_SIZE = 20;
export const MAX_LABEL_RECIPIENTS = 20;

/** Recipient options are fetched only after an explicit expansion, and are reauthorized on save. */
export default function SavedLabelSharing({ sector, selectedIds, onChange, disabled = false }) {
  const [open, setOpen] = useState(false), [result, setResult] = useState(null), [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [known, setKnown] = useState(new Map());
  const alive = useRef(true), controller = useRef(null), turn = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; turn.current += 1; controller.current?.abort(); };
  }, []);
  const load = async (nextOffset = 0) => {
    controller.current?.abort(); const pending = new AbortController(), current = ++turn.current;
    controller.current = pending; setBusy(true); setError(''); setResult(null); setOffset(nextOffset);
    try {
      const data = await withLabelDeadline(signal => listSavedPieceLabelRecipients({ sectorId: sector.id, limit: PAGE_SIZE, offset: nextOffset }, signal),
        { signal: pending.signal, timeoutMs: 5000, timeoutMessage: 'A lista de usuários demorou mais de 5 segundos. Tente carregar novamente.' });
      if (!alive.current || current !== turn.current || pending.signal.aborted) return;
      if (data.sector_id !== sector.id || data.sector_generation !== sector.generation) throw new Error('O setor mudou. Reabra a seleção de usuários.');
      setResult(data); setKnown(previous => new Map([...previous, ...data.rows.map(row => [row.id, row])]));
    } catch (cause) { if (alive.current && current === turn.current && !pending.signal.aborted) setError(cause.message || 'Não foi possível carregar os usuários autorizados.'); }
    finally { if (alive.current && current === turn.current) setBusy(false); }
  };
  const expand = () => {
    if (disabled) return;
    if (open) { controller.current?.abort(); turn.current += 1; setBusy(false); setOpen(false); }
    else { setOpen(true); if (!result) void load(); }
  };
  const toggle = id => onChange(selectedIds.includes(id) ? selectedIds.filter(value => value !== id) : [...selectedIds, id]);
  return <section className="rounded-xl border border-border p-3" aria-label="Compartilhamento da etiqueta">
    <Button type="button" variant="ghost" disabled={disabled} aria-expanded={open} className="h-auto min-h-11 w-full justify-start whitespace-normal px-0 text-left" onClick={expand}><Users className="shrink-0" />Compartilhar com outros usuários (opcional){selectedIds.length > 0 && <span> · {selectedIds.length}</span>}</Button>
    <p className="text-xs text-muted-foreground">A etiqueta fica salva na sua conta. As pessoas escolhidas também poderão conferir os detalhes e gerar a etiqueta no computador, dentro do mesmo setor.</p>
    {selectedIds.length > 0 && <div className="mt-2 flex flex-wrap gap-2" aria-label="Destinatários selecionados">{selectedIds.map(id => <button key={id} type="button" disabled={disabled} onClick={() => toggle(id)} aria-label={`Remover ${known.get(id)?.name || 'usuário'} do compartilhamento`} className="min-h-11 max-w-full break-words rounded-lg border border-primary/30 bg-primary/5 px-2 py-1 text-left text-xs">{known.get(id)?.name || 'Usuário selecionado'} · remover</button>)}</div>}
    {open && <div className="mt-3 space-y-3">
      {busy && <p role="status" className="flex items-center gap-2 text-xs"><Loader2 className="h-4 w-4 animate-spin" />Carregando usuários autorizados…</p>}
      {error && <div className="space-y-2"><p role="alert" className="text-xs text-destructive">{error}</p><Button type="button" variant="outline" disabled={busy || disabled} className="min-h-11" onClick={() => load(offset)}>Carregar usuários novamente</Button></div>}
      {result?.rows?.length === 0 && <p role="status" className="text-xs text-muted-foreground">Nenhum outro usuário autorizado foi encontrado nesta página. A etiqueta pode continuar salva apenas na sua conta.</p>}
      {result?.rows?.length > 0 && <div className="space-y-2">{result.rows.map(row => <label key={row.id} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-border p-2 text-sm"><input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" disabled={disabled || (!selectedIds.includes(row.id) && selectedIds.length >= MAX_LABEL_RECIPIENTS)} checked={selectedIds.includes(row.id)} onChange={() => toggle(row.id)} /><span className="min-w-0 break-words">{row.name || 'Usuário autorizado'}</span></label>)}</div>}
      {(offset > 0 || result?.has_more) && <div className="flex items-center justify-between gap-2"><Button type="button" variant="outline" disabled={busy || disabled || !offset} className="min-h-11" onClick={() => load(Math.max(0, offset - PAGE_SIZE))}><ChevronLeft />Anterior</Button><Button type="button" variant="outline" disabled={busy || disabled || !result?.has_more} className="min-h-11" onClick={() => load(offset + PAGE_SIZE)}>Próxima<ChevronRight /></Button></div>}
      <p className="text-xs text-muted-foreground">Até {MAX_LABEL_RECIPIENTS} pessoas por salvamento. Compartilhar não concede novas permissões: cada pessoa precisa manter acesso ao setor, à consulta e à peça. A autorização é conferida novamente ao salvar e ao abrir os dados.</p>
    </div>}
  </section>;
}
