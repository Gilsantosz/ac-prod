import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PackageCheck, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { getCanonicalReplacementOrder } from '@/lib/replacementCanonicalService';
import { matchesReplacementSearch, replacementDisplayPiece } from '@/lib/replacementPieceModel';
import ReplacementSearch from './ReplacementSearch';
import ReplacementPieceDetails from './ReplacementPieceDetails';
import ReplacementLabelPreviewModal from './ReplacementLabelPreviewModal';

export default function ReplacementQueueWorkspace({ queue, loading }) {
  const workspace = useSectorWorkspace();
  const [group, setGroup] = useState(null);
  const [mode, setMode] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [printOrder, setPrintOrder] = useState(null);
  const groups = [['available','Disponíveis agora'],['awaiting_release','Solicitadas · aguardando liberação'],['on_way','A caminho'],['completed','Últimas baixas do turno']];
  const activeGroup = group || (!queue.available?.length && queue.awaiting_release?.length ? 'awaiting_release' : 'available');
  const items = queue[activeGroup] || [];
  const matches = useMemo(() => items.filter(item => matchesReplacementSearch(item, mode, search)), [items, mode, search]);
  const selected = matches.find(item => item.replacement_order_id === selectedId) || matches[0];
  const detail = useQuery({
    queryKey: ['replacement-piece-detail', workspace?.context?.id, workspace?.context?.generation, selected?.replacement_order_id],
    queryFn: () => getCanonicalReplacementOrder(selected.replacement_order_id), enabled: Boolean(selected?.replacement_order_id),
    staleTime: 15000, retry: false,
  });
  const currentOrder = useMemo(() => detail.data && selected ? { ...detail.data,
    status: selected.status || detail.data.status,
    replacement_piece: { ...detail.data.replacement_piece, completed_steps: selected.completed_steps || detail.data.replacement_piece?.completed_steps || [] },
  } : null, [detail.data, selected]);
  return <section className="space-y-4" aria-label="Peças para reposição">
    <div className="space-y-4 rounded-2xl border border-border/60 bg-card p-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Grupos da fila de reposição">{groups.map(([key,label]) => <Button key={key} variant={activeGroup === key ? 'default' : 'outline'} aria-pressed={activeGroup === key} onClick={() => setGroup(key)}>{label} <span className="ml-2 rounded-full bg-background/20 px-2 tabular-nums">{queue[key]?.length || 0}</span></Button>)}</div>
      <ReplacementSearch mode={mode} onModeChange={setMode} value={search} onChange={setSearch} />
      <p className="text-xs text-muted-foreground">A pesquisa filtra a fila autorizada desta célula. Selecionar uma peça não registra baixa nem libera etapas anteriores.</p>
      {activeGroup === 'awaiting_release' && <p role="status" className="text-sm text-amber-800">Estas peças já têm solicitação de reposição e aguardam aprovação/liberação para produzir. {Number(queue.summary?.awaiting_release) > items.length && <>Exibindo {items.length} de {queue.summary.awaiting_release} solicitações; consulte a página Reposição para ver todas.</>}</p>}
    </div>
    {loading && !items.length ? <p role="status" className="flex gap-2 p-5"><RefreshCw className="h-4 w-4 animate-spin" />Carregando peças…</p> : !matches.length ? <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center"><PackageCheck className="mx-auto mb-2 h-6 w-6 text-muted-foreground" /><p>Nenhuma peça corresponde à busca neste grupo.</p></div> : <div className="grid items-start gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
      <aside aria-label="Selecionar peça da fila" className="max-h-[70vh] space-y-2 overflow-y-auto rounded-2xl border border-border/60 bg-card p-2">
        <p className="p-2 text-xs text-muted-foreground">{matches.length} peça(s) · selecione para conferir</p>
        {matches.map(item => { const piece = replacementDisplayPiece(item); return <button key={item.reading_id || item.replacement_order_id} aria-pressed={selected === item} onClick={() => setSelectedId(item.replacement_order_id)} className={`w-full space-y-2 rounded-xl border p-3 text-left ${selected === item ? 'border-emerald-500/50 bg-emerald-500/10' : 'border-border/60 hover:bg-secondary/30'}`}>
          <p className="text-xs text-muted-foreground">{item.replacement_code}</p><p className="flex flex-wrap gap-x-3 text-sm"><span>Lote <strong>{piece.general_lot_code || '—'}</strong></span><span>Pedido <strong>{piece.order_number || '—'}</strong></span></p>
          <p className="break-words text-xs font-semibold">{piece.piece_name}</p><p className="break-all font-mono text-xs">{piece.traceability_code}</p>
        </button>; })}
      </aside>
      <div className="min-w-0 rounded-2xl border border-border/60 bg-card p-4 sm:p-5" key={selected.replacement_order_id}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><p className="font-mono text-sm font-semibold">{selected.replacement_code}</p><span className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold">{groups.find(([key]) => key === activeGroup)?.[1]}</span></div>
        {detail.isPending ? <p role="status">Carregando dados da peça…</p> : detail.isError ? <div role="alert"><p>Não foi possível confirmar os detalhes desta reposição.</p><Button variant="outline" className="mt-3" onClick={() => detail.refetch()}>Tentar novamente</Button></div> : <ReplacementPieceDetails order={currentOrder} currentStep={selected.current_step} completed={currentOrder.status === 'completed'} onPrint={setPrintOrder} />}
      </div>
    </div>}
    {printOrder && <ReplacementLabelPreviewModal open order={printOrder} onOpenChange={open => { if (!open) setPrintOrder(null); }} />}
  </section>;
}
