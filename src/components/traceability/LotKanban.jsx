import { useMemo, useRef, useState } from 'react';
import { ChevronRight, Search, X } from 'lucide-react';
import { KANBAN_STAGES } from '@/hooks/useTraceability';
import { cn } from '@/lib/utils';
import PeopleCoverageSummary from '@/components/people/PeopleCoverageSummary';
import { useAuth } from '@/lib/AuthContext';
import { canUserViewRoute } from '@/config/appRoutes';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import LotCard, { STEP_COLORS } from './LotCard';
import LotDetailsSheet from './LotDetailsSheet';
import {
  GROUP_MODES,
  LOT_FILTERS,
  STAGE_ACCENTS,
  attentionRank,
  filterTest,
  groupLots,
  matchesSearch,
  summarizeLot,
} from './kanbanModel';

const STAGE_LABEL = Object.fromEntries(KANBAN_STAGES.map((stage) => [stage.code, stage.label]));
const SCROLL_STEP = 320;

export default function LotKanban({ trace, filter: controlledFilter, onFilterChange }) {
  const { user } = useAuth();
  const canReadOrderDetails = canUserViewRoute(user, '/integridade-lote');
  const [localFilter, setLocalFilter] = useState('all');
  const filter = controlledFilter ?? localFilter;
  const setFilter = onFilterChange || setLocalFilter;
  const [query, setQuery] = useState('');
  const [groupMode, setGroupMode] = useState('cover');
  const [detailed, setDetailed] = useState(false);
  const [hideEmpty, setHideEmpty] = useState(true);
  const [collapsed, setCollapsed] = useState({});
  const [selectedId, setSelectedId] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [overStage, setOverStage] = useState(null);
  const [pendingMove, setPendingMove] = useState(null);
  const boardRef = useRef(null);

  const lots = trace.lots.data;
  const entries = useMemo(() => {
    const now = Date.now();
    return lots.map((lot) => ({ lot, summary: summarizeLot(lot, now) }));
    // dataUpdatedAt renova o "tempo sem leitura" a cada atualização do quadro.
  }, [lots, trace.lots.dataUpdatedAt]);
  const entryById = useMemo(() => new Map(entries.map((entry) => [entry.lot.id, entry])), [entries]);

  const scrollToStage = (stageCode) => {
    const board = boardRef.current;
    const column = board?.querySelector(`[data-stage="${stageCode}"]`);
    if (!board || !column) return;
    board.scrollTo({ left: column.getBoundingClientRect().left - board.getBoundingClientRect().left + board.scrollLeft, behavior: 'instant' });
    column.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  };

  if (trace.lots.isLoading || (!trace.lots.dataUpdatedAt && trace.lots.isFetching && !trace.lots.isError)) {
    return (
      <div role="status" aria-label="Carregando lotes e etapas" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {[1, 2, 3, 4].map((i) => <div key={i} className="h-64 animate-pulse rounded-2xl border border-border/40 bg-card" />)}
      </div>
    );
  }

  if (trace.lots.isError) {
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50/70 p-5 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/20 dark:text-red-300">
        Não foi possível carregar o Kanban de rastreabilidade. Atualize a página ou tente novamente.
        {trace.lots.error?.message && (
          <details className="mt-2">
            <summary className="cursor-pointer">Ver detalhes do Kanban</summary>
            <p className="mt-2 break-words">{trace.lots.error.message}</p>
          </details>
        )}
      </div>
    );
  }

  if (!lots.length) {
    return (
      <div className="rounded-xl border border-dashed border-border/40 py-12 text-center text-muted-foreground">
        <p className="font-medium text-foreground">Nenhum lote no Kanban</p>
        <p className="mt-1 text-sm">Os lotes importados aparecerão aqui após o processamento da integração.</p>
      </div>
    );
  }

  const passes = (entry) => matchesSearch(entry.summary, query) && filterTest(filter)(entry.summary);
  const visibleCount = entries.filter(passes).length;
  const narrowed = Boolean(query.trim()) || filter !== 'all';
  const stageEntries = (code) => (trace.lotsByStage?.[code] || lots.filter((lot) => lot.current_stage === code))
    .map((lot) => entryById.get(lot.id))
    .filter(Boolean);
  const maxCount = Math.max(1, ...KANBAN_STAGES.map((stage) => stageEntries(stage.code).length));

  const dragEntry = dragId ? entryById.get(dragId) : null;
  const dropTarget = dragEntry && !dragEntry.summary.isBlocked ? dragEntry.summary.nextStage : null;
  const selected = selectedId ? entryById.get(selectedId) : null;
  const busy = Boolean(trace.advanceLot?.isPending || trace.blockLot?.isPending || trace.unblockLot?.isPending);

  const requestMove = (lot, targetStage) => targetStage && setPendingMove({ lot, targetStage });
  const confirmMove = () => {
    if (pendingMove) trace.advanceLot?.mutate({ lot: pendingMove.lot, targetStage: pendingMove.targetStage });
    setPendingMove(null);
  };
  const endDrag = () => { setDragId(null); setOverStage(null); };

  return (
    <div className="lot-kanban lf-kb relative min-w-0 space-y-3">
      <PeopleCoverageSummary compact />

      <nav aria-label="Fluxo das etapas" className="rounded-2xl border border-border/60 bg-card p-3">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 px-1">
          <strong className="text-sm">Fluxo das etapas</strong>
          <span className="text-xs text-muted-foreground">Clique numa etapa para ir até a coluna</span>
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {KANBAN_STAGES.map((stage) => {
            const count = stageEntries(stage.code).length;
            return (
              <button
                key={stage.code}
                type="button"
                onClick={() => scrollToStage(stage.code)}
                aria-label={`Ir para ${stage.label}: ${count} ${count === 1 ? 'lote' : 'lotes'}`}
                className={cn('flex min-w-[84px] flex-1 flex-col gap-1.5 rounded-xl bg-secondary/50 px-2.5 py-2 text-left transition-colors hover:bg-secondary', !count && 'text-muted-foreground')}
              >
                <span className="truncate text-[11px] font-semibold">{stage.label}</span>
                <span className={cn('text-lg font-extrabold leading-none tabular-nums', count && 'text-foreground')}>{count}</span>
                <span className="block h-1 rounded-full bg-border/70" aria-hidden="true">
                  <span className="block h-1 rounded-full" style={{ width: count ? `${Math.max(6, Math.round((count * 100) / maxCount))}%` : 0, background: STAGE_ACCENTS[stage.code] }} />
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <div role="toolbar" aria-label="Filtros do quadro" className="flex flex-wrap items-center gap-3 rounded-2xl border border-border/60 bg-card p-3">
        <label className="relative flex min-w-[220px] flex-[1_1_240px] items-center sm:max-w-[340px]">
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-muted-foreground" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar lote, cliente ou carga"
            aria-label="Buscar no quadro"
            className="h-10 w-full rounded-lg border border-border/70 bg-background pl-9 pr-9 text-sm"
          />
          {query && (
            <button type="button" aria-label="Limpar busca" onClick={() => setQuery('')} className="absolute right-2 rounded p-1 text-muted-foreground hover:text-foreground">
              <X className="h-4 w-4" />
            </button>
          )}
        </label>
        <div role="group" aria-label="Filtrar lotes" className="flex flex-wrap gap-1.5">
          {LOT_FILTERS.map((item) => {
            const on = filter === item.key;
            const count = entries.filter((entry) => matchesSearch(entry.summary, query) && item.test(entry.summary)).length;
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={on}
                onClick={() => setFilter(item.key)}
                className={cn('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors', on ? 'border-foreground bg-foreground text-background' : 'border-border/70 bg-background text-foreground/80 hover:border-foreground/40')}
              >
                {item.label}<span className="tabular-nums opacity-75">{count}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
          <div role="group" aria-label="Agrupar lotes por" className="inline-flex flex-wrap gap-0.5 rounded-lg bg-secondary p-0.5">
            {GROUP_MODES.map((mode) => (
              <button
                key={mode.key}
                type="button"
                aria-pressed={groupMode === mode.key}
                onClick={() => setGroupMode(mode.key)}
                className={cn('h-8 rounded-md px-3 text-xs font-semibold', groupMode === mode.key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
              >
                {mode.label}
              </button>
            ))}
          </div>
          <button type="button" aria-pressed={detailed} onClick={() => setDetailed((value) => !value)} className="h-8 rounded-lg border border-border/70 bg-background px-3 text-xs font-semibold">
            {detailed ? 'Cartões detalhados' : 'Cartões compactos'}
          </button>
          <button type="button" aria-pressed={!hideEmpty} onClick={() => setHideEmpty((value) => !value)} className="h-8 rounded-lg border border-border/70 bg-background px-3 text-xs font-semibold">
            {hideEmpty ? 'Mostrar etapas vazias' : 'Recolher etapas vazias'}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-muted-foreground">
        <span><strong className="text-foreground">{visibleCount} de {lots.length} lotes</strong> · arraste um lote para a próxima etapa ou clique para abrir</span>
        <span className="flex flex-wrap items-center gap-3" aria-hidden="true">
          <span className="inline-flex items-center gap-1.5"><span className={cn('h-1.5 w-3.5 rounded-full', STEP_COLORS.done)} />etapa concluída</span>
          <span className="inline-flex items-center gap-1.5"><span className={cn('h-1.5 w-3.5 rounded-full', STEP_COLORS.partial)} />em andamento</span>
          <span className="inline-flex items-center gap-1.5"><span className={cn('h-1.5 w-3.5 rounded-full', STEP_COLORS.pending)} />pendente</span>
        </span>
      </div>

      <div
        ref={boardRef}
        id="kanban-columns"
        role="region"
        aria-label="Colunas das etapas de produção"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            event.preventDefault();
            boardRef.current.scrollBy({ left: event.key === 'ArrowRight' ? SCROLL_STEP : -SCROLL_STEP, behavior: 'instant' });
          }
          if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault();
            boardRef.current.scrollTo({ left: event.key === 'Home' ? 0 : boardRef.current.scrollWidth, behavior: 'instant' });
          }
        }}
        className="kanban-columns custom-horizontal-scrollbar overflow-x-auto rounded-2xl pb-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex min-w-max items-start gap-3">
          {KANBAN_STAGES.map((stage) => {
            const accent = STAGE_ACCENTS[stage.code];
            const all = stageEntries(stage.code);
            const shown = all.filter(passes).sort((a, b) => attentionRank(a.summary) - attentionRank(b.summary));
            const isTarget = dropTarget === stage.code;
            if (!all.length && hideEmpty && !isTarget) {
              return (
                <section key={stage.code} data-stage={stage.code} aria-label={`${stage.label}: nenhum lote`} className="w-[52px] shrink-0 rounded-2xl border border-t-[3px] border-border/60 bg-secondary/40" style={{ borderTopColor: accent }}>
                  <button type="button" onClick={() => setHideEmpty(false)} aria-label={`${stage.label}: nenhum lote. Mostrar etapas vazias`} className="flex w-full flex-col items-center gap-2.5 py-3 text-muted-foreground hover:text-foreground">
                    <span className="text-xs font-extrabold">0</span>
                    <span className="whitespace-nowrap text-xs font-semibold [transform:rotate(180deg)] [writing-mode:vertical-rl]">{stage.label}</span>
                  </button>
                </section>
              );
            }
            const groups = groupLots(shown, groupMode);
            const pieces = shown.reduce((sum, entry) => sum + entry.summary.pieces, 0);
            return (
              <section
                key={stage.code}
                data-stage={stage.code}
                aria-label={stage.label}
                onDragOver={(event) => { if (!isTarget) return; event.preventDefault(); if (overStage !== stage.code) setOverStage(stage.code); }}
                onDragLeave={() => isTarget && setOverStage(null)}
                onDrop={(event) => {
                  event.preventDefault();
                  if (isTarget && dragEntry) requestMove(dragEntry.lot, stage.code);
                  endDrag();
                }}
                className={cn(
                  'flex w-[288px] shrink-0 flex-col rounded-2xl border-t-[3px] transition-colors',
                  isTarget ? 'border-2 border-dashed border-emerald-500' : 'border border-border/60',
                  isTarget ? (overStage === stage.code ? 'bg-emerald-100/70 dark:bg-emerald-950/40' : 'bg-emerald-50/70 dark:bg-emerald-950/20') : 'bg-secondary/40',
                )}
                style={{ borderTopColor: accent, borderTopStyle: 'solid' }}
              >
                <header className="flex items-center gap-2 px-3.5 pb-2.5 pt-3">
                  <strong className="text-sm">{stage.label}</strong>
                  <span className="rounded-full border border-border/60 bg-background px-2 text-xs font-extrabold tabular-nums">
                    {narrowed ? `${shown.length}/${all.length}` : all.length}
                  </span>
                  <span className="ml-auto text-xs tabular-nums text-muted-foreground">{pieces.toLocaleString('pt-BR')} pç</span>
                </header>
                {isTarget && (
                  <p className="mx-2.5 mb-2 rounded-lg bg-background p-2.5 text-center text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    Solte aqui para mover para {stage.label}
                  </p>
                )}
                <div className="flex max-h-[780px] flex-col gap-2 overflow-y-auto px-2.5 pb-3">
                  {!shown.length && (
                    <p className="rounded-lg border border-dashed border-border/70 px-3 py-7 text-center text-xs text-muted-foreground">
                      {all.length ? 'Nenhum lote com esse filtro' : 'Nenhum lote nesta etapa'}
                    </p>
                  )}
                  {groups.map((group) => {
                    const groupId = `${stage.code}|${group.key}`;
                    const open = !collapsed[groupId];
                    return (
                      <div key={group.key} className="flex flex-col gap-2">
                        {groupMode !== 'none' && (
                          <button
                            type="button"
                            aria-expanded={open}
                            onClick={() => setCollapsed((current) => ({ ...current, [groupId]: open }))}
                            className="flex w-full flex-col gap-1.5 px-0.5 pt-1.5 text-left text-foreground/85"
                          >
                            <span className="flex w-full items-center gap-1.5">
                              <ChevronRight className={cn('h-3.5 w-3.5 shrink-0 transition-transform', open && 'rotate-90')} aria-hidden="true" />
                              <span className="min-w-0 flex-1 truncate text-xs font-bold" title={group.name}>{group.name}</span>
                              <span className="shrink-0 text-[11px] text-muted-foreground">
                                {group.entries.length === 1 ? '1 lote' : `${group.entries.length} lotes`} · {group.pieces.toLocaleString('pt-BR')} pç
                              </span>
                            </span>
                            <span className="ml-5 block h-[3px] rounded-full bg-border/70" aria-hidden="true">
                              <span className="block h-full rounded-full bg-[#2d9c4a]" style={{ width: `${group.percent}%` }} />
                            </span>
                          </button>
                        )}
                        {open && group.entries.map(({ lot, summary }) => (
                          <LotCard
                            key={lot.id}
                            lot={lot}
                            summary={summary}
                            detailed={detailed}
                            showCustomer={groupMode !== 'cover'}
                            selected={selectedId === lot.id}
                            draggable={Boolean(summary.nextStage && !summary.isBlocked)}
                            onOpen={() => setSelectedId(lot.id)}
                            onDragStart={(event) => {
                              try { event.dataTransfer.setData('text/plain', lot.id); event.dataTransfer.effectAllowed = 'move'; } catch { /* navegador sem dataTransfer */ }
                              setDragId(lot.id);
                            }}
                            onDragEnd={endDrag}
                          />
                        ))}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      </div>

      <LotDetailsSheet
        lot={selected?.lot}
        summary={selected?.summary}
        open={Boolean(selected)}
        onOpenChange={(open) => { if (!open) setSelectedId(null); }}
        canReadOrderDetails={canReadOrderDetails}
        busy={busy}
        onRequestMove={requestMove}
        onBlock={(reason) => selected && trace.blockLot?.mutate({ lotId: selected.lot.id, reason })}
        onUnblock={(notes) => selected && trace.unblockLot?.mutate({ lotId: selected.lot.id, notes })}
      />

      <AlertDialog open={Boolean(pendingMove)} onOpenChange={(open) => { if (!open) setPendingMove(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mover o lote {pendingMove?.lot?.lot_code}?</AlertDialogTitle>
            <AlertDialogDescription>
              O lote sai de {STAGE_LABEL[pendingMove?.lot?.current_stage] || 'sua etapa atual'} e vai para {STAGE_LABEL[pendingMove?.targetStage]}. O movimento fica registrado no histórico do lote.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction className="bg-[#2d9c4a] text-white hover:bg-[#25813d]" onClick={confirmMove}>
              Mover para {STAGE_LABEL[pendingMove?.targetStage]}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
