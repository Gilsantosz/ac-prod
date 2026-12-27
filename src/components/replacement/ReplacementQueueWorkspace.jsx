import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Box, ChevronRight, Layers, PackageCheck, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { getCanonicalReplacementOrder } from '@/lib/replacementCanonicalService';
import { matchesReplacementSearch, replacementDisplayPiece } from '@/lib/replacementPieceModel';
import {
  NO_LOT, REPLACEMENT_QUEUE_GROUPS, REPLACEMENT_QUEUE_ORDERS, defaultReplacementGroup, isInReplacementLot,
  orderReplacementQueue, replacementLotCode, replacementLotLabel, summarizeReplacementLots,
} from '@/lib/replacementQueueLots';
import ReplacementSearch from './ReplacementSearch';
import ReplacementPieceDetails from './ReplacementPieceDetails';
import ReplacementStationDetail from './ReplacementStationDetail';
import { useReplacementLabelPrinting } from './useReplacementLabelPrinting';
import ReplacementPieceDetailDialog from './ReplacementPieceDetailDialog';

// Phones and small tablets open the standard detail modal on tap; the side panel is for wide screens.
const compactScreen = (query = '(max-width: 1023px)') => typeof window !== 'undefined' && window.matchMedia?.(query)?.matches === true;
// The station keeps the detail on the page down to tablets; only phones open the modal.
const STATION_PHONE = '(max-width: 767px)';
const shortDate = at => new Date(at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });

/**
 * `stationLayout` (Posto de Reposição): os grupos vêm da página (indicadores),
 * a leitura fica fixa no topo do detalhe (`renderScanBar`) e a ficha completa
 * da peça aparece na própria página, ao lado da lista.
 */
export default function ReplacementQueueWorkspace({
  queue, loading, pendingLoading, pendingOffset, pendingLimit, pendingShowAll = false, pendingLot = null,
  onSearchChange, onPendingPageChange, onPendingShowAllChange, onPendingLotChange, detailScope,
  stationLayout = false, group: controlledGroup = null, renderScanBar = null, autoReprintReason = null,
}) {
  const workspace = useSectorWorkspace();
  const [group, setGroup] = useState(null);
  const [mode, setMode] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const printing = useReplacementLabelPrinting({ autoReprintReason });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [requestedOffset, setRequestedOffset] = useState(0);
  const [queueOrder, setQueueOrder] = useState('oldest');
  const [localLot, setLocalLot] = useState(null);
  const [lotCache, setLotCache] = useState(null);
  const groups = REPLACEMENT_QUEUE_GROUPS;
  const page = queue.awaiting_release_page;
  const serverPage = page && Number.isSafeInteger(page.offset) && page.offset >= 0
    && Number.isSafeInteger(page.limit) && page.limit > 0 && Number.isSafeInteger(page.total) && page.total >= 0;
  const activeGroup = controlledGroup || group || defaultReplacementGroup(queue);
  // A group chosen outside (the station indicators) starts from the top of that group.
  useEffect(() => { if (controlledGroup) { setSelectedId(null); setLocalLot(null); } }, [controlledGroup]);
  const items = queue[activeGroup] || [];
  const pendingPage = activeGroup === 'awaiting_release' && serverPage;
  // The station sends a selected lot to the server so every request of that
  // lot is found, not only the ones already on screen.
  const serverLot = pendingPage && Boolean(onPendingLotChange);
  const lot = serverLot ? pendingLot || null : localLot;
  const lotOnServer = serverLot && lot && lot !== NO_LOT;
  const expectedSearch = lotOnServer ? lot : search.trim();
  const expectedMode = lotOnServer ? 'lot' : mode;
  const awaitingSearch = pendingPage && (String(page.search ?? '').trim() !== expectedSearch
    || (page.search_mode || 'all') !== expectedMode || page.offset !== (pendingOffset ?? requestedOffset)
    || (Number.isSafeInteger(pendingLimit) && page.limit !== pendingLimit));
  // The server searches every authorized pending request before applying its
  // page limit. Filtering this page again could hide valid server matches.
  const searched = useMemo(() => awaitingSearch ? [] : pendingPage && !lotOnServer ? items
    : items.filter(item => matchesReplacementSearch(item, mode, search)), [items, mode, search, pendingPage, awaitingSearch, lotOnServer]);
  const lotSummary = useMemo(() => summarizeReplacementLots(searched), [searched]);
  useEffect(() => { if (serverLot && !lot && !awaitingSearch) setLotCache(lotSummary); }, [serverLot, lot, awaitingSearch, lotSummary]);
  const lots = serverLot && lot && lotCache ? lotCache : lotSummary;
  const matches = useMemo(() => orderReplacementQueue(searched.filter(item => isInReplacementLot(item, lot)), queueOrder), [searched, lot, queueOrder]);
  const partialLots = pendingPage && !lot && !awaitingSearch && page.total > items.length;
  const rankOffset = pendingPage && !pendingShowAll && queueOrder === 'oldest' ? page.offset : 0;
  const busy = loading || pendingLoading || awaitingSearch;
  const changeSearch = value => {
    setSearch(value); setSelectedId(null); setRequestedOffset(0);
    onSearchChange?.({ search: value, searchMode: mode });
  };
  const changeMode = value => {
    setMode(value); setSelectedId(null); setRequestedOffset(0);
    onSearchChange?.({ search, searchMode: value });
  };
  const changePage = offset => {
    setRequestedOffset(offset); setSelectedId(null);
    onPendingPageChange?.(offset);
  };
  const selectLot = code => {
    const next = code === lot ? null : code;
    setSelectedId(null);
    if (serverLot) { setRequestedOffset(0); onPendingLotChange(next); } else setLocalLot(next);
  };
  const toggleShowAll = () => { setRequestedOffset(0); setSelectedId(null); onPendingShowAllChange?.(!pendingShowAll); };
  const selected = matches.find(item => item.replacement_order_id === selectedId) || matches[0];
  const detail = useQuery({
    queryKey: ['replacement-piece-detail', detailScope, workspace?.context?.id, workspace?.context?.generation, selected?.replacement_order_id],
    queryFn: () => getCanonicalReplacementOrder(selected.replacement_order_id), enabled: Boolean(selected?.replacement_order_id),
    staleTime: 15000, retry: false,
  });
  const currentOrder = useMemo(() => detail.data && selected ? { ...detail.data,
    status: selected.status || detail.data.status,
    pcp_order_load_code: detail.data.pcp_order_load_code || selected.pcp_order_load_code,
    replacement_piece: { ...detail.data.replacement_piece, completed_steps: selected.completed_steps || detail.data.replacement_piece?.completed_steps || [] },
  } : null, [detail.data, selected]);
  const rangeText = !pendingPage ? '' : awaitingSearch ? 'Atualizando a busca nas solicitações…'
    : !page.total ? 'Nenhuma solicitação encontrada nesta busca.'
    : !items.length ? 'Nenhuma solicitação nesta página. Volte à página anterior.'
    : pendingShowAll && !page.has_more && page.offset === 0 ? `Exibindo todas as ${page.total} solicitações encontradas.`
    : `Exibindo ${page.offset + 1} a ${Math.min(page.offset + items.length, page.total)} de ${page.total} solicitações encontradas.`;
  const pager = place => pendingPage && <div className={`flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${place === 'bottom' ? 'rounded-lg border border-border/60 bg-secondary/15 p-3' : ''}`} aria-label={place === 'bottom' ? 'Mais solicitações' : 'Paginação das solicitações'} role="group">
    <p className="text-xs text-muted-foreground">{place === 'bottom'
      ? `Fim da lista: ${page.offset + 1}–${Math.min(page.offset + items.length, page.total)} de ${page.total} solicitações.${page.has_more ? ' Há mais peças para produzir.' : ''}`
      : <>{rangeText} Total da célula: {queue.summary?.awaiting_release ?? page.total}.</>}</p>
    <div className="flex flex-wrap gap-2">
      {!pendingShowAll && <Button variant="outline" size="sm" disabled={busy || page.offset === 0 || !onPendingPageChange} onClick={() => changePage(Math.max(0, page.offset - page.limit))}>{place === 'bottom' ? `Anteriores ${page.limit}` : 'Anterior'}</Button>}
      {!pendingShowAll && <Button variant="outline" size="sm" disabled={busy || !page.has_more || !onPendingPageChange} onClick={() => changePage(page.offset + page.limit)}>{place === 'bottom' ? `Próximas ${page.limit}` : 'Próxima'}</Button>}
      {onPendingShowAllChange && (pendingShowAll || page.total > items.length || page.offset > 0) && <Button size="sm" variant={pendingShowAll ? 'outline' : 'default'} disabled={busy} onClick={toggleShowAll}>{pendingShowAll ? 'Mostrar 50 por vez' : `Mostrar todas (${page.total})`}</Button>}
    </div>
  </div>;
  let previousLot = null;
  const renderQueueItem = (item, index) => { const piece = replacementDisplayPiece(item); const itemLot = replacementLotCode(item); const header = queueOrder === 'lot' && !lot && itemLot !== previousLot; previousLot = itemLot; const dimensions = [piece.length, piece.width, piece.thickness].every(value => Number(value) > 0) ? [piece.length, piece.width, piece.thickness].map(value => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 })).join(' × ') : null; return <div key={item.reading_id || item.replacement_order_id} className="space-y-2">
    {header && <p className="px-1 pt-2 text-[11px] font-bold uppercase tracking-wide text-primary">{replacementLotLabel(itemLot)} · {lots.find(entry => entry.code === itemLot)?.count ?? ''} peça(s)</p>}
    <button aria-pressed={selected === item} onClick={() => { setSelectedId(item.replacement_order_id); if (compactScreen(stationLayout ? STATION_PHONE : undefined)) setDialogOpen(true); }} className={`relative w-full space-y-1.5 rounded-lg border p-3 pr-7 text-left transition-colors ${selected === item ? 'border-primary bg-primary/5 ring-1 ring-primary/20' : 'border-border/60 hover:bg-secondary/30'}`}>
      <p className="text-[11px] font-semibold"><span className="mr-1.5 rounded bg-secondary px-1.5 py-0.5 tabular-nums" title="Posição na prioridade">{rankOffset + index + 1}º</span>{item.replacement_code} · Lote {piece.general_lot_code || '—'} · Pedido {piece.order_number || '—'}{piece.pcp_order_load_code && <> · Carga {piece.pcp_order_load_code}</>}</p>
      <p className="break-words text-xs font-semibold">{piece.piece_name}{dimensions && <span className="font-normal text-muted-foreground"> · {dimensions} mm</span>}</p><p className="break-all font-mono text-xs text-muted-foreground">{piece.traceability_code}</p><ChevronRight className="absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
    </button>
  </div>; };
  const groupLabel = groups.find(([key]) => key === activeGroup)?.[1];
  const listing = (loading && !items.length) || awaitingSearch;
  if (stationLayout) {
    const rank = selected ? rankOffset + matches.indexOf(selected) + 1 : null;
    return <section className="lf-queue-workspace lf-station-workspace lf-panel space-y-3 border border-border/60 bg-card p-3 sm:p-4" aria-label="Peças para reposição">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1 basis-[26rem] [&_input]:h-10 [&_select]:h-10"><ReplacementSearch mode={mode} onModeChange={changeMode} value={search} onChange={changeSearch} /></div>
        <label className="flex shrink-0 items-center gap-2 text-xs font-semibold text-muted-foreground">Prioridade
          <select aria-label="Ordem de prioridade da fila" value={queueOrder} onChange={event => { setQueueOrder(event.target.value); setSelectedId(null); }} className="h-10 max-w-[18rem] rounded-xl border border-input bg-background px-2 text-xs font-medium text-foreground">
            {REPLACEMENT_QUEUE_ORDERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      {activeGroup === 'awaiting_release' && <p role="status" className="rounded-lg bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-200">Estas peças já têm solicitação de reposição e aguardam aprovação/liberação para produzir. {!serverPage && Number(queue.summary?.awaiting_release) > items.length && <>Exibindo {items.length} de {queue.summary.awaiting_release} solicitações; consulte a página Reposição para ver todas.</>}</p>}
      {pager('top')}
      {(lots.length > 0 || lot) && <div role="group" aria-label="Lotes com peças para produzir" className="flex max-h-28 flex-wrap items-center gap-1.5 overflow-y-auto">
        <span className="mr-1 flex items-center gap-1.5 text-xs font-bold"><Layers className="h-4 w-4 text-primary" />Lotes · mais antigo primeiro</span>
        <button type="button" aria-pressed={!lot} onClick={() => selectLot(null)} className={`h-9 rounded-full border px-3 text-xs font-bold ${!lot ? 'border-primary bg-primary text-primary-foreground' : 'border-border/60 hover:bg-secondary/30'}`}>Todos os lotes</button>
        {lots.map(entry => <button type="button" key={entry.code} aria-pressed={lot === entry.code} onClick={() => selectLot(entry.code)} aria-label={`${replacementLotLabel(entry.code)}: ${entry.count} peça(s)`}
          className={`inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors ${lot === entry.code ? 'border-primary bg-primary/10 ring-1 ring-primary/30' : 'border-border/60 hover:bg-secondary/30'}`}>
          <span className="font-mono font-black">{entry.code === NO_LOT ? 'Sem lote' : entry.code}</span>
          <span className="text-muted-foreground">{entry.count} peça(s){entry.orders > 1 ? ` · ${entry.orders} pedidos` : ''}{entry.oldestAt ? ` · desde ${shortDate(entry.oldestAt)}` : ''}</span>
        </button>)}
        {lot && !lots.some(entry => entry.code === lot) && <span className="rounded-full border border-primary bg-primary/10 px-3 py-1.5 font-mono text-xs font-black">{replacementLotLabel(lot)}</span>}
        {partialLots && <span className="basis-full text-[11px] text-muted-foreground">Contagem nas {items.length} solicitações mais antigas carregadas. Use “Mostrar todas” para ver todos os lotes.</span>}
      </div>}
      <div className="grid items-start gap-3 md:grid-cols-[250px_minmax(0,1fr)] lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)]">
        <aside aria-label="Selecionar peça da fila" className="space-y-2 md:sticky md:top-2 md:max-h-[calc(100dvh-1rem)] md:overflow-y-auto md:pr-1">
          <p className="px-1 text-xs text-muted-foreground"><strong className="text-foreground">{groupLabel}</strong> · {matches.length} peça(s){lot ? ` · ${replacementLotLabel(lot)}` : ''} · <span className="md:hidden">toque para abrir os detalhes</span><span className="hidden md:inline">selecione para conferir</span></p>
          {listing ? <p role="status" className="flex gap-2 p-4 text-sm"><RefreshCw className="h-4 w-4 animate-spin" />Carregando peças…</p>
            : !matches.length ? <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm"><PackageCheck className="mx-auto mb-2 h-6 w-6 text-muted-foreground" /><p>Nenhuma peça corresponde à busca neste grupo.</p></div>
            : matches.map(renderQueueItem)}
          <p className="px-1 text-[11px] leading-relaxed text-muted-foreground">A pesquisa filtra a fila autorizada desta célula. Selecionar uma peça não registra baixa nem libera etapas anteriores.</p>
        </aside>
        <div className="order-first min-w-0 space-y-3 md:order-none">
          {renderScanBar?.({ selected: listing ? null : selected || null, rank, groupLabel })}
          {!listing && selected && <div className="hidden md:block" key={selected.replacement_order_id}>
            {detail.isPending ? <p role="status" className="p-4 text-sm">Carregando dados da peça…</p>
              : detail.isError ? <div role="alert" className="p-4 text-sm"><p>Não foi possível confirmar os detalhes desta reposição.</p><Button variant="outline" className="mt-3" onClick={() => detail.refetch()}>Tentar novamente</Button></div>
              : <ReplacementStationDetail order={currentOrder} currentStep={selected.current_step} completed={currentOrder.status === 'completed'} onPrint={printing.requestPrint} />}
          </div>}
          {!listing && !selected && <p className="hidden rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground md:block">Nenhuma peça neste grupo. Escolha outro indicador acima.</p>}
        </div>
      </div>
      {pendingPage && items.length > 0 && !awaitingSearch && pager('bottom')}
      {dialogOpen && currentOrder && <ReplacementPieceDetailDialog open order={currentOrder} currentStep={selected?.current_step} completed={currentOrder.status === 'completed'}
        onOpenChange={setDialogOpen} onPrint={order => { setDialogOpen(false); printing.requestPrint(order); }} />}
      {printing.element}
    </section>;
  }
  return <section className="lf-queue-workspace lf-panel space-y-4 border border-border/60 bg-card p-3 sm:p-4" aria-label="Peças para reposição">
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Grupos da fila de reposição">{groups.map(([key,label]) => <Button key={key} variant={activeGroup === key ? 'default' : 'outline'} aria-pressed={activeGroup === key} onClick={() => { setGroup(key); setSelectedId(null); setLocalLot(null); }} className="h-9 rounded-lg px-3 text-xs">{label} <span className="ml-2 rounded-full bg-background/20 px-2 tabular-nums">{key === 'awaiting_release' && serverPage ? (queue.summary?.awaiting_release ?? page.total) : queue[key]?.length || 0}</span></Button>)}</div>
      <ReplacementSearch mode={mode} onModeChange={changeMode} value={search} onChange={changeSearch} />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">A pesquisa filtra a fila autorizada desta célula. Selecionar uma peça não registra baixa nem libera etapas anteriores.</p>
        <label className="flex shrink-0 items-center gap-2 text-xs font-semibold text-muted-foreground">Prioridade
          <select aria-label="Ordem de prioridade da fila" value={queueOrder} onChange={event => { setQueueOrder(event.target.value); setSelectedId(null); }} className="h-9 rounded-lg border border-input bg-background px-2 text-xs font-medium text-foreground">
            {REPLACEMENT_QUEUE_ORDERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      {activeGroup === 'awaiting_release' && <p role="status" className="rounded-lg bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">Estas peças já têm solicitação de reposição e aguardam aprovação/liberação para produzir. {!serverPage && Number(queue.summary?.awaiting_release) > items.length && <>Exibindo {items.length} de {queue.summary.awaiting_release} solicitações; consulte a página Reposição para ver todas.</>}</p>}
      {pager('top')}
      {(lots.length > 0 || lot) && <div className="space-y-2" role="group" aria-label="Lotes com peças para produzir">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><p className="flex items-center gap-1.5 text-xs font-bold"><Layers className="h-4 w-4 text-primary" />Lotes com peças para produzir · mais antigo primeiro</p>
          {partialLots && <p className="text-[11px] text-muted-foreground">Contagem nas {items.length} solicitações mais antigas carregadas. Use “Mostrar todas” para ver todos os lotes.</p>}</div>
        <div className="flex max-h-48 flex-wrap gap-2 overflow-y-auto pr-1">
          <button type="button" aria-pressed={!lot} onClick={() => selectLot(null)} className={`min-h-11 rounded-lg border px-3 py-2 text-left text-xs font-semibold ${!lot ? 'border-primary bg-primary text-primary-foreground' : 'border-border/60 hover:bg-secondary/30'}`}>Todos os lotes</button>
          {lots.map(entry => <button type="button" key={entry.code} aria-pressed={lot === entry.code} onClick={() => selectLot(entry.code)} aria-label={`${replacementLotLabel(entry.code)}: ${entry.count} peça(s)`}
            className={`min-h-11 min-w-[7.5rem] rounded-lg border px-3 py-2 text-left transition-colors ${lot === entry.code ? 'border-primary bg-primary/10 ring-1 ring-primary/30' : 'border-border/60 hover:bg-secondary/30'}`}>
            <span className="block font-mono text-sm font-black">{entry.code === NO_LOT ? 'Sem lote' : entry.code}</span>
            <span className="block text-[11px] text-muted-foreground">{entry.count} peça(s){entry.orders > 1 ? ` · ${entry.orders} pedidos` : ''}{entry.oldestAt ? ` · desde ${shortDate(entry.oldestAt)}` : ''}</span>
          </button>)}
          {lot && !lots.some(entry => entry.code === lot) && <span className="self-center rounded-lg border border-primary bg-primary/10 px-3 py-2 font-mono text-sm font-black">{replacementLotLabel(lot)}</span>}
        </div>
      </div>}
    </div>
    {(loading && !items.length) || awaitingSearch ? <p role="status" className="flex gap-2 p-5"><RefreshCw className="h-4 w-4 animate-spin" />Carregando peças…</p> : !matches.length ? <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center"><PackageCheck className="mx-auto mb-2 h-6 w-6 text-muted-foreground" /><p>Nenhuma peça corresponde à busca neste grupo.</p></div> : <div className="grid items-start gap-3 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)]">
      <aside aria-label="Selecionar peça da fila" className="space-y-2 lg:max-h-[75vh] lg:overflow-y-auto">
        <p className="p-2 text-xs text-muted-foreground">{matches.length} peça(s){lot ? ` · ${replacementLotLabel(lot)}` : ''} · <span className="lg:hidden">toque para abrir os detalhes</span><span className="hidden lg:inline">selecione para conferir</span></p>
        {matches.map(renderQueueItem)}
      </aside>
      <div className="lf-queue-detail hidden min-w-0 rounded-xl border border-border/60 bg-card p-3 sm:p-4 lg:block" key={selected.replacement_order_id}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><p className="font-mono text-sm font-semibold">{selected.replacement_code}</p><div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold">{groups.find(([key]) => key === activeGroup)?.[1]}</span><Button size="sm" variant="outline" className="gap-1.5 rounded-lg" aria-haspopup="dialog" disabled={!currentOrder} onClick={() => setDialogOpen(true)}><Box className="h-4 w-4" />Detalhes e 3D</Button></div></div>
        {detail.isPending ? <p role="status">Carregando dados da peça…</p> : detail.isError ? <div role="alert"><p>Não foi possível confirmar os detalhes desta reposição.</p><Button variant="outline" className="mt-3" onClick={() => detail.refetch()}>Tentar novamente</Button></div> : <ReplacementPieceDetails order={currentOrder} currentStep={selected.current_step} completed={currentOrder.status === 'completed'} onPrint={printing.requestPrint} />}
      </div>
    </div>}
    {pendingPage && items.length > 0 && !awaitingSearch && pager('bottom')}
    {dialogOpen && currentOrder && <ReplacementPieceDetailDialog open order={currentOrder} currentStep={selected?.current_step} completed={currentOrder.status === 'completed'}
      onOpenChange={setDialogOpen} onPrint={order => { setDialogOpen(false); printing.requestPrint(order); }} />}
    {printing.element}
  </section>;
}
