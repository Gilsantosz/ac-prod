import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Printer, FileDown, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { loadOrderConsultation } from '@/lib/orderConsultationService';
import { filterConsultationRows } from '@/lib/orderConsultationModel.mjs';
import { buildSelectedConsultationInput } from '@/lib/consultationDocumentSelection.mjs';
import { exportPieceLabels } from '@/lib/exportPieceLabels';
import { MAX_PIECE_LABELS } from '@/lib/pieceLabelModel';
import { canRequestConsultationReplacements, requestConsultationReplacements, MAX_CONSULTATION_REPLACEMENTS } from '@/lib/consultationReplacementService';

const normalized = (value) => String(value ?? '').trim().toLowerCase();
const codesOf = (row) => [row.traceability_code, row.piece_uid, row.piece_code, row.machining_code, row.machining_side_a, row.machining_side_b].map(normalized).filter(Boolean);

/** Peças do alvo que o pedido do chat selecionou. Produtos só do CSV continuam na Consulta, que os revisa. */
export function chatLabelRows(snapshot, { missingOnly = false, codes = [], order = '' } = {}) {
  const wanted = new Set((codes || []).map(normalized).filter(Boolean));
  return filterConsultationRows(snapshot, { status: missingOnly ? 'pending' : 'all', population: 'original' })
    .filter((row) => !row.is_documented_missing)
    .filter((row) => !order || String(row.order_number) === String(order))
    .filter((row) => !wanted.size || codesOf(row).some((code) => wanted.has(code)));
}

/** Etiquetas e reposição abertas pelo chat: usa as mesmas regras e permissões da Consulta. */
export default function ChatLabelsDialog({ request, onClose }) {
  const sector = useSectorWorkspace()?.context;
  const { kind, id, missingOnly, codes, order } = request;
  const consultation = useQuery({ queryKey: ['chat-labels', sector?.id, sector?.generation, kind, id], enabled: Boolean(sector?.id), retry: false, staleTime: 0, gcTime: 0,
    queryFn: ({ signal }) => loadOrderConsultation({ kind, id }, sector.id, signal) });
  const snapshot = consultation.data;
  const rows = useMemo(() => (snapshot?.found ? chatLabelRows(snapshot, { missingOnly, codes, order }) : []), [snapshot, missingOnly, codes, order]);
  const permission = useQuery({ queryKey: ['consultation-replacement-permission', sector?.id, sector?.generation], enabled: Boolean(sector?.id && kind !== 'load'), retry: false, staleTime: 0,
    queryFn: ({ signal }) => canRequestConsultationReplacements(sector, signal) });
  const [choice, setChoice] = useState(null); // null = seleção inicial (as primeiras, até o limite)
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [replacing, setReplacing] = useState(false);
  const [reason, setReason] = useState('');
  const selected = useMemo(() => choice ?? new Set(rows.slice(0, MAX_PIECE_LABELS).map((row) => row.id)), [choice, rows]);
  const terms = normalized(search);
  const visible = rows.filter((row) => !terms || normalized(`${row.piece_name} ${row.description} ${row.order_number} ${codesOf(row).join(' ')}`).includes(terms));
  const ids = rows.filter((row) => selected.has(row.id)).map((row) => row.id);
  const toggle = (rowId, checked) => { const next = new Set(selected); if (checked) next.add(rowId); else next.delete(rowId); setChoice(next); setReplacing(false); };
  const canReplace = kind !== 'load' && permission.data === true && !snapshot?.target?.production_closed;

  const labels = async (print) => {
    if (busy) return;
    if (!ids.length || ids.length > MAX_PIECE_LABELS) { setFeedback({ error: true, message: `Selecione de 1 a ${MAX_PIECE_LABELS} peças por arquivo.` }); return; }
    setBusy(true); setFeedback(null);
    try {
      const input = buildSelectedConsultationInput({ snapshot, sector, filters: { category: 'all', status: 'all', population: 'original' } }, snapshot.rows, ids);
      const result = await exportPieceLabels({ ...input, includePcpOrderLoads: kind !== 'load' }, { start: 1, end: ids.length, print });
      setFeedback({ message: `${result.records} etiqueta(s) ${result.printed ? 'abertas em nova aba para impressão' : 'baixadas'}.${result.warnings?.length ? ` ${result.warnings.length} aviso(s) de desenho.` : ''}` });
    } catch (error) { setFeedback({ error: true, message: error?.message || 'Não foi possível gerar as etiquetas.' }); }
    finally { setBusy(false); }
  };
  const replace = async () => {
    if (busy || !canReplace || !reason.trim()) return;
    setBusy(true); setFeedback(null);
    try {
      const result = await requestConsultationReplacements({ sector, kind, targetId: id, pieceIds: ids, reason });
      setReplacing(false); setReason('');
      setFeedback({ message: `${result.requested_count} reposição(ões) solicitada(s); ${result.existing_count} já estava(m) em reposição.` });
      await consultation.refetch();
    } catch (error) { setFeedback({ error: true, message: error?.message || 'Não foi possível solicitar a reposição.' }); }
    finally { setBusy(false); }
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100vw-24px)] max-w-2xl flex-col gap-3">
        <DialogHeader><DialogTitle>{request.label || 'Etiquetas e reposição'}</DialogTitle>
          <DialogDescription>{missingOnly ? 'Peças ainda não concluídas.' : 'Peças encontradas.'} Marque o que deseja; nada é gravado sem a sua confirmação.</DialogDescription></DialogHeader>
        {(!sector?.id || consultation.isPending && sector?.id) && <p role="status" className="text-sm">{sector?.id ? 'Carregando peças…' : 'Selecione o setor no topo da tela.'}</p>}
        {consultation.isError && <p role="alert" className="text-sm text-destructive">{consultation.error?.message || 'Não foi possível carregar as peças.'}</p>}
        {snapshot && !snapshot.found && <p role="alert" className="text-sm">Registro não encontrado neste setor.</p>}
        {snapshot?.found && <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Input aria-label="Filtrar peças" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Filtrar por peça, código ou pedido" className="h-9 min-w-0 flex-1" />
            <Button type="button" size="sm" variant="outline" onClick={() => setChoice(new Set(visible.slice(0, MAX_PIECE_LABELS).map((row) => row.id)))}>Marcar exibidas</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setChoice(new Set())}>Limpar</Button>
          </div>
          <p className="text-xs text-muted-foreground">{ids.length} selecionada(s) de {rows.length}. Até {MAX_PIECE_LABELS} etiquetas por arquivo.</p>
          <ul className="min-h-24 flex-1 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {visible.slice(0, 300).map((row) => <li key={row.id}><label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm">
              <input type="checkbox" className="mt-1 h-4 w-4 accent-primary" checked={selected.has(row.id)} disabled={busy} onChange={(event) => toggle(row.id, event.target.checked)} />
              <span className="min-w-0"><span className="block break-words font-medium">{row.piece_name || row.description || 'Peça'}</span><span className="block text-xs text-muted-foreground">{[row.traceability_code, row.order_number && `pedido ${row.order_number}`].filter(Boolean).join(' · ')}</span></span>
            </label></li>)}
            {!visible.length && <li className="px-3 py-4 text-sm text-muted-foreground">Nenhuma peça física atende ao pedido.</li>}
          </ul>
          {visible.length > 300 && <p className="text-xs text-muted-foreground">Exibindo 300 de {visible.length}. Use o filtro para achar as demais.</p>}
          {replacing && <div className="space-y-2 rounded-lg border border-amber-400/50 bg-amber-500/10 p-3">
            <label className="grid gap-1 text-sm font-medium">Motivo da reposição<Textarea value={reason} maxLength={1000} onChange={(event) => setReason(event.target.value)} placeholder="Ex.: peça avariada na usinagem" /></label>
            <div className="flex justify-end gap-2"><Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setReplacing(false)}>Voltar</Button><Button type="button" size="sm" disabled={busy || !reason.trim()} onClick={replace}>Confirmar envio de {ids.length} peça(s)</Button></div>
          </div>}
          {feedback && <p role={feedback.error ? 'alert' : 'status'} className={`text-sm ${feedback.error ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-300'}`}>{feedback.message}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {canReplace && !replacing && <Button type="button" variant="outline" disabled={busy || !ids.length || ids.length > MAX_CONSULTATION_REPLACEMENTS} onClick={() => setReplacing(true)}><RotateCcw aria-hidden="true" className="mr-1 h-4 w-4" />Enviar para reposição</Button>}
            <Button type="button" variant="outline" disabled={busy || !ids.length} onClick={() => labels(false)}><FileDown aria-hidden="true" className="mr-1 h-4 w-4" />Baixar etiquetas</Button>
            <Button type="button" disabled={busy || !ids.length} onClick={() => labels(true)}><Printer aria-hidden="true" className="mr-1 h-4 w-4" />Imprimir etiquetas</Button>
          </div>
        </>}
      </DialogContent>
    </Dialog>
  );
}
