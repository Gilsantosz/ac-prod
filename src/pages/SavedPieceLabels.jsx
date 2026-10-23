import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronLeft, ChevronRight, Download, ListChecks, Loader2, Printer, RefreshCw, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { listSavedPieceLabels, removeSavedPieceLabel } from '@/lib/savedPieceLabelsService';
import { loadSavedPieceLabelSelection, MAX_SAVED_LABEL_SELECTION, withLabelDeadline } from '@/lib/savedPieceLabelSelection';
import { mobilePieceMeasures } from '@/lib/mobilePieceRecognition.mjs';
import { PIECE_LABEL_FORMAT } from '@/lib/pieceLabelFormat.mjs';

const PAGE_SIZE = 20;
const MAX_OFFSET = 10000;
const formatDate = date => Number.isFinite(new Date(date).getTime()) ? new Date(date).toLocaleString('pt-BR') : 'Data não informada';

function SavedLabelWorkspace({ sector }) {
  const [result, setResult] = useState(null), [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [selected, setSelected] = useState(new Map()), [prepared, setPrepared] = useState(null), [confirmed, setConfirmed] = useState(false);
  const [working, setWorking] = useState(''), [feedback, setFeedback] = useState('');
  const alive = useRef(true), listTurn = useRef(0), listController = useRef(null), workController = useRef(null), operationLock = useRef(false), printer = useRef(null);
  const clearPrepared = () => { setPrepared(null); setConfirmed(false); printer.current = null; };
  const load = useCallback(async (nextOffset = 0) => {
    listController.current?.abort();
    const controller = new AbortController(), turn = ++listTurn.current;
    listController.current = controller;
    setBusy(true); setError(''); setResult(null); setOffset(nextOffset);
    try {
      const data = await withLabelDeadline(signal => listSavedPieceLabels({ sectorId: sector.id, offset: nextOffset, limit: PAGE_SIZE }, signal),
        { signal: controller.signal, timeoutMs: 5000, timeoutMessage: 'A lista demorou mais de 5 segundos. Atualize para consultar novamente.' });
      if (!alive.current || turn !== listTurn.current || controller.signal.aborted) return;
      if (data.sector_id !== sector.id || data.sector_generation !== sector.generation) throw new Error('O setor mudou. Atualize a lista.');
      setResult(data);
    } catch (cause) { if (alive.current && turn === listTurn.current && !controller.signal.aborted) setError(cause.message || 'Não foi possível carregar suas etiquetas salvas.'); }
    finally { if (alive.current && turn === listTurn.current) setBusy(false); }
  }, [sector.id, sector.generation]);
  useEffect(() => {
    alive.current = true; void load();
    return () => { alive.current = false; listTurn.current += 1; listController.current?.abort(); workController.current?.abort(); };
  }, [load]);
  const toggle = row => {
    if (operationLock.current) return;
    clearPrepared(); setFeedback('');
    setSelected(previous => {
      const next = new Map(previous);
      if (next.has(row.piece_id)) next.delete(row.piece_id);
      else if (next.size < MAX_SAVED_LABEL_SELECTION) next.set(row.piece_id, row);
      return next;
    });
  };
  const remove = async row => {
    if (operationLock.current) return;
    operationLock.current = true; setWorking('remove'); setFeedback(''); setError(''); clearPrepared();
    const controller = new AbortController(); workController.current = controller;
    try {
      await withLabelDeadline(signal => removeSavedPieceLabel({ pieceId: row.piece_id, sectorId: sector.id }, signal),
        { signal: controller.signal, timeoutMs: 10000, timeoutMessage: 'Não foi possível confirmar a remoção em 10 segundos. Atualize a lista antes de tentar novamente.' });
      if (!alive.current || controller.signal.aborted) return;
      setSelected(previous => { const next = new Map(previous); next.delete(row.piece_id); return next; });
      setFeedback('Etiqueta removida da sua lista. As listas das outras pessoas, a peça e seu histórico de produção foram preservados.');
      await load(offset);
    } catch (cause) { if (alive.current && !controller.signal.aborted) setError(cause.message || 'Não foi possível confirmar a remoção. Atualize a lista para conferir.'); }
    finally { operationLock.current = false; if (alive.current) setWorking(''); }
  };
  const prepare = async () => {
    if (!selected.size || operationLock.current) return;
    operationLock.current = true; setWorking('prepare'); setFeedback(''); setError(''); clearPrepared();
    const controller = new AbortController(); workController.current = controller;
    try {
      const [snapshot, module] = await withLabelDeadline(signal => Promise.all([
        loadSavedPieceLabelSelection([...selected.keys()], sector, signal), import('@/lib/exportPieceLabels'),
      ]), { signal: controller.signal, timeoutMs: 10000, timeoutMessage: 'A conferência demorou mais de 10 segundos. Tente uma seleção menor ou confira novamente.' });
      if (!alive.current || controller.signal.aborted) return;
      printer.current = module.exportPieceLabels; setPrepared({ snapshot, at: Date.now() });
    } catch (cause) { if (alive.current && !controller.signal.aborted) setError(cause.message || 'Não foi possível conferir as peças selecionadas.'); }
    finally { operationLock.current = false; if (alive.current) setWorking(''); }
  };
  const generate = async print => {
    if (!prepared || !confirmed || !printer.current || operationLock.current) return;
    if (Date.now() - prepared.at > 60000) { clearPrepared(); setError('A conferência expirou após 1 minuto. Confira novamente para usar os dados atuais.'); return; }
    operationLock.current = true; setWorking('generate'); setError(''); setFeedback('');
    try {
      const answer = await printer.current({ snapshot: prepared.snapshot, sector, filters: { population: 'original', category: 'all', status: 'all' } },
        { start: 1, end: prepared.snapshot.rows.length, print });
      if (alive.current) setFeedback(`${prepared.snapshot.rows.length} etiqueta(s) em PDF ${print ? 'aberto para escolher a impressora' : 'gerado para baixar'}. A lista foi mantida; a impressão física não foi confirmada.${answer.warnings?.length ? ` ${answer.warnings.join(' ')}` : ''}`);
    } catch (cause) { if (alive.current) setError(cause.message || 'Não foi possível gerar o PDF de etiquetas.'); }
    finally { operationLock.current = false; if (alive.current) setWorking(''); }
  };
  const cancel = () => { workController.current?.abort(); setFeedback('Operação interrompida. Nenhuma geração foi iniciada. Se estava removendo, atualize a lista para conferir o resultado.'); };
  return <main className="mx-auto w-full max-w-6xl space-y-5 px-3 py-4 sm:px-6 sm:py-6">
    <header className="space-y-2"><Link to="/consulta-mobile" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary underline"><ArrowLeft className="h-4 w-4" />Localizar peça no celular</Link><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Minha conta · setor {sector.name}</p><h1 className="flex items-center gap-2 text-2xl font-bold"><ListChecks className="h-7 w-7 text-primary" />Etiquetas salvas</h1><p className="text-sm text-muted-foreground">As peças salvas no celular aparecem aqui ao entrar na mesma conta e no mesmo setor, junto das etiquetas compartilhadas com você. Selecione as peças, confira os dados atuais e gere um PDF sequencial {PIECE_LABEL_FORMAT.label} para imprimir no computador.</p></header>
    <section aria-label="Sua lista de etiquetas" className="space-y-4 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-sm font-semibold">{selected.size} selecionada(s) · até {MAX_SAVED_LABEL_SELECTION} por PDF</p><Button type="button" variant="outline" className="min-h-11" disabled={busy || Boolean(working)} onClick={() => { clearPrepared(); void load(offset); }}><RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />Atualizar lista</Button></div>
      {busy && <p role="status" className="text-sm text-muted-foreground">Carregando suas etiquetas salvas…</p>}
      {result?.rows?.length === 0 && <p role="status" className="rounded-xl border border-dashed p-5 text-sm">Nenhuma etiqueta salva nesta página. Use “Salvar para imprimir no computador” após conferir uma peça na consulta do celular.</p>}
      {result?.rows?.length > 0 && <div className="grid gap-3 sm:grid-cols-2">{result.rows.map(row => <article key={row.id} className="min-w-0 rounded-xl border border-border p-3"><label className="flex cursor-pointer items-start gap-3"><input type="checkbox" className="mt-1 h-5 w-5 shrink-0" checked={selected.has(row.piece_id)} disabled={Boolean(working) || (!selected.has(row.piece_id) && selected.size >= MAX_SAVED_LABEL_SELECTION)} onChange={() => toggle(row)} /><span className="min-w-0 space-y-1 text-sm"><span className="block">Pedido <strong className="text-lg text-primary">{row.order_number || 'Não informado'}</strong> · Lote <strong>{row.general_lot_code || 'Não informado'}</strong></span><strong className="block break-words">{row.piece_name || 'Peça sem descrição'}</strong><span className="block break-all font-mono text-xs">Rastreabilidade: {row.traceability_code || row.piece_uid || 'Sem código físico'}</span><span className="block break-words text-xs">Cliente: {row.customer_name || 'Não informado'}</span><span className="block text-xs text-muted-foreground">Salva em {formatDate(row.saved_at || row.created_at)}</span>{row.is_owner && <span className="block text-xs text-muted-foreground">Salva por você.</span>}{row.is_shared && <span className="block break-words text-xs text-primary">Compartilhada por <strong>{row.shared_by_name || row.shared_by?.name || 'Usuário autorizado'}</strong>.</span>}</span></label><div className="mt-2 flex flex-wrap justify-between gap-2"><Link className="inline-flex min-h-11 items-center text-xs font-semibold text-primary underline" to={`/consulta-pedidos?kind=piece&id=${encodeURIComponent(row.piece_id)}&source=pcp`}>Consultar peça</Link><Button type="button" variant="ghost" disabled={Boolean(working)} className="min-h-11" aria-label={`Remover etiqueta ${row.traceability_code || row.piece_uid || row.piece_id} da minha lista`} onClick={() => remove(row)}><Trash2 className="h-4 w-4" />Remover da lista</Button></div></article>)}</div>}
      {(offset > 0 || result?.has_more) && <nav aria-label="Páginas de etiquetas salvas" className="flex flex-wrap items-center justify-between gap-2 text-xs"><span>Página {Math.floor(offset / PAGE_SIZE) + 1}</span><div className="flex gap-2"><Button type="button" variant="outline" disabled={busy || Boolean(working) || offset === 0} onClick={() => load(Math.max(0, offset - PAGE_SIZE))}><ChevronLeft />Anterior</Button><Button type="button" variant="outline" disabled={busy || Boolean(working) || !result?.has_more || offset + PAGE_SIZE > MAX_OFFSET} onClick={() => load(offset + PAGE_SIZE)}>Próxima<ChevronRight /></Button></div></nav>}
      <div className="flex flex-col gap-2 sm:flex-row"><Button type="button" className="min-h-12" disabled={!selected.size || Boolean(working)} onClick={prepare}>{working === 'prepare' ? <Loader2 className="animate-spin" /> : <ListChecks />}Conferir seleção para gerar PDF</Button><Button type="button" variant="ghost" disabled={!selected.size || Boolean(working)} className="min-h-12" onClick={() => { setSelected(new Map()); clearPrepared(); }}>Limpar seleção</Button>{working && working !== 'generate' && <Button type="button" variant="outline" className="min-h-12" onClick={cancel}><X />Cancelar operação</Button>}</div>
      <p className="text-xs text-muted-foreground">Selecionar ou remover desta lista não altera a produção nem apaga a etiqueta da lista de outras pessoas. Compartilhar não concede permissões adicionais sobre a peça. Reposições seguem o fluxo de etiquetas auditado da página Reposição.</p>
    </section>
    {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">{error}</p>}
    {feedback && <p role="status" className="rounded-xl border border-border p-4 text-sm">{feedback}</p>}
    {prepared && <section aria-label="Conferência dos dados atuais" className="space-y-4 rounded-2xl border border-primary/30 bg-card p-4"><h2 className="text-lg font-bold">Confira as {prepared.snapshot.rows.length} peças antes de gerar</h2><p className="text-xs text-muted-foreground">Dados consultados novamente no sistema. A conferência vale por 1 minuto; alterações de seleção exigem nova conferência.</p><div className="grid gap-3 sm:grid-cols-2">{prepared.snapshot.rows.map(piece => <div key={piece.id} className="min-w-0 rounded-xl bg-secondary/40 p-3 text-sm"><p>Pedido <strong>{piece.order_number || 'Não informado'}</strong> · Lote <strong>{piece.general_lot_code || 'Não informado'}</strong></p><p className="mt-1 break-words font-bold">{piece.piece_name || piece.description}</p><p className="break-all font-mono text-xs">{piece.traceability_code || piece.piece_uid || 'Sem código físico'}</p><p className="mt-1 break-words text-xs">Cliente: {piece.customer_name || 'Não informado'}</p><p className="text-xs">{mobilePieceMeasures(piece)} · {[piece.material, piece.color].filter(Boolean).join(' · ')}</p></div>)}</div><label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm"><input type="checkbox" checked={confirmed} disabled={Boolean(working)} className="mt-1 h-5 w-5 shrink-0" onChange={event => setConfirmed(event.target.checked)} /><span>Conferi as peças selecionadas e seus dados atuais. Quero gerar estas etiquetas.</span></label><div className="flex flex-col gap-2 sm:flex-row"><Button type="button" className="min-h-12" disabled={!confirmed || Boolean(working)} onClick={() => generate(true)}><Printer />Imprimir etiquetas</Button><Button type="button" variant="outline" className="min-h-12" disabled={!confirmed || Boolean(working)} onClick={() => generate(false)}><Download />Baixar PDF sequencial</Button></div><p className="text-xs text-muted-foreground">Use escala de 100% na impressão. Um esquema dimensional gerado será identificado como desenho não oficial na etiqueta. O sistema registra apenas a lista salva; gerar ou abrir o PDF não comprova impressão física.</p></section>}
  </main>;
}

export default function SavedPieceLabels() {
  const workspace = useSectorWorkspace(), sector = workspace?.context;
  if (!sector?.id || workspace.switching) return <p role="status" className="p-5 text-sm text-muted-foreground">Selecione e valide um setor para acessar suas etiquetas salvas.</p>;
  return <SavedLabelWorkspace key={`${sector.id}:${sector.generation}`} sector={sector} />;
}
