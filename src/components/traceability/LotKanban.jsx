import { useState, useRef, useEffect, useCallback } from 'react';
import { KANBAN_STAGES, STAGE_NEXT } from '@/hooks/useTraceability';
import LotCard from './LotCard';
import {
  ChevronRight,
  ChevronLeft,
  Layers,
  User,
  Package,
  Box,
  Lock,
  Settings,
  Truck,
  CheckCircle2,
  FileText,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import PeopleCoverageSummary from '@/components/people/PeopleCoverageSummary';
import { useAuth } from '@/lib/AuthContext';
import { canUserViewRoute } from '@/config/appRoutes';

export default function LotKanban({ trace }) {
  const { user } = useAuth();
  const canReadOrderDetails = canUserViewRoute(user, '/integridade-lote');
  const [expandedStages, setExpandedStages] = useState(
    Object.fromEntries(KANBAN_STAGES.map((s) => [s.code, true])),
  );
  const [groupMode, setGroupMode] = useState('cover'); // 'none' | 'cover' | 'batch'

  const kanbanRef = useRef(null);
  const stickyScrollRef = useRef(null);
  const [scroll, setScroll] = useState({ width: 0, viewport: 0, left: 0 });

  const updateScrollWidth = useCallback(() => {
    if (kanbanRef.current) {
      const {
        scrollWidth: width,
        clientWidth: viewport,
        scrollLeft: left,
      } = kanbanRef.current;
      setScroll((previous) =>
        previous.width === width &&
        previous.viewport === viewport &&
        previous.left === left
          ? previous
          : { width, viewport, left },
      );
    }
  }, []);

  useEffect(() => {
    updateScrollWidth();
    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(updateScrollWidth)
        : null;
    if (kanbanRef.current) observer?.observe(kanbanRef.current);
    const timer = setTimeout(updateScrollWidth, 150);
    window.addEventListener('resize', updateScrollWidth);
    return () => {
      clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener('resize', updateScrollWidth);
    };
  }, [trace.lots.data, groupMode, expandedStages, updateScrollWidth]);

  const handleMainScroll = () => {
    updateScrollWidth();
    if (kanbanRef.current && stickyScrollRef.current) {
      if (
        Math.abs(
          stickyScrollRef.current.scrollLeft - kanbanRef.current.scrollLeft,
        ) > 1
      )
        stickyScrollRef.current.scrollLeft = kanbanRef.current.scrollLeft;
    }
  };

  const handleStickyScroll = () => {
    if (kanbanRef.current && stickyScrollRef.current) {
      if (
        Math.abs(
          kanbanRef.current.scrollLeft - stickyScrollRef.current.scrollLeft,
        ) > 1
      )
        kanbanRef.current.scrollLeft = stickyScrollRef.current.scrollLeft;
      updateScrollWidth();
    }
  };

  const scrollByAmount = (amount) => {
    if (kanbanRef.current) {
      kanbanRef.current.scrollBy({
        left: amount,
        behavior: 'instant',
      });
    }
  };

  const scrollToStage = (stageCode) => {
    const stageEl = kanbanRef.current?.querySelector(
      `[data-stage="${stageCode}"]`,
    );
    if (stageEl && kanbanRef.current) {
      const board = kanbanRef.current;
      board.scrollTo({
        left:
          stageEl.getBoundingClientRect().left -
          board.getBoundingClientRect().left +
          board.scrollLeft,
        behavior: 'instant',
      });
      // The picker can be above the board on narrow screens. Bring the
      // selected column header into view as well as scrolling horizontally.
      stageEl.firstElementChild?.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: 'instant',
      });
    }
  };

  const toggleStage = (code) =>
    setExpandedStages((p) => ({ ...p, [code]: !p[code] }));

  // Agrupa os lotes de um estágio baseado no modo selecionado
  const getGroupedLotsForStage = (stageLots) => {
    if (groupMode === 'none') {
      return stageLots.map((lot) => ({ type: 'lot', data: lot }));
    }

    const groups = {};
    stageLots.forEach((lot) => {
      let key, name;
      if (groupMode === 'cover') {
        if (lot.customer_cover_id) {
          key = lot.customer_cover_id;
          name = lot.customer_name || 'Sem nome';
        } else {
          key = `nocover-${lot.customer_name || 'vazio'}`;
          name = lot.customer_name || 'Cliente não informado';
        }
      } else if (groupMode === 'batch') {
        key = lot.pcp_import_batch_id || 'nobatch';
        name =
          lot.pcp_import_batch?.general_lot_code ||
          lot.lot_code ||
          'Sem lote';
      }

      if (!groups[key]) {
        groups[key] = {
          key,
          name,
          lots: [],
        };
      }
      groups[key].lots.push(lot);
    });

    const result = [];
    Object.values(groups).forEach((group) => {
      result.push({
        type: 'header',
        key: `header-${group.key}`,
        name: group.name,
        count: group.lots.length,
      });
      group.lots.forEach((lot) => {
        result.push({
          type: 'lot',
          key: lot.id,
          data: lot,
        });
      });
    });

    return result;
  };

  if (
    trace.lots.isLoading ||
    (!trace.lots.dataUpdatedAt && trace.lots.isFetching && !trace.lots.isError)
  ) {
    return (
      <div
        role="status"
        aria-label="Carregando lotes e etapas"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4"
      >
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-64 bg-card border border-border/40 rounded-2xl animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (trace.lots.isError) {
    return (
      <div
        role="alert"
        className="border border-red-200 dark:border-red-900/50 bg-red-50/70 dark:bg-red-950/20 rounded-xl p-5 text-sm text-red-700 dark:text-red-300"
      >
        Não foi possível carregar o Kanban de rastreabilidade. Atualize a página
        ou tente novamente.
        {trace.lots.error?.message && (
          <details className="mt-2">
            <summary className="cursor-pointer">Ver detalhes do Kanban</summary>
            <p className="mt-2 break-words">{trace.lots.error.message}</p>
          </details>
        )}
      </div>
    );
  }

  if (!trace.lots.data.length) {
    return (
      <div className="text-center py-12 text-muted-foreground border border-dashed border-border/40 rounded-xl">
        <p className="font-medium text-foreground">Nenhum lote no Kanban</p>
        <p className="text-sm mt-1">
          Os lotes importados aparecerão aqui após o processamento da
          integração.
        </p>
      </div>
    );
  }

  return (
    // kanban-page escopa o kanban-design.css (navegação por etapas, colunas,
    // botões). A página redesenhada não usa mais essa classe no contêiner.
    <div className="lot-kanban kanban-page space-y-3 relative">
      <PeopleCoverageSummary compact />
      {/* Controles de agrupamento */}
      <div className="kanban-grouping flex items-center justify-between bg-card border border-border/60 rounded-xl p-3 shadow-sm flex-wrap gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-xs font-bold text-muted-foreground">
            Agrupar por:
          </span>
          <div
            className="flex items-center gap-2 flex-wrap"
            role="group"
            aria-label="Agrupar lotes por"
          >
            <button
              onClick={() => setGroupMode('none')}
              aria-pressed={groupMode === 'none'}
              className={cn(
                'px-3.5 py-1.5 text-xs font-semibold rounded-full border transition-all flex items-center gap-2 select-none',
                groupMode === 'none'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 shadow-sm'
                  : 'bg-background text-muted-foreground border-border/60 hover:text-foreground hover:border-border',
              )}
            >
              <span
                className={cn(
                  'w-2 h-2 rounded-full',
                  groupMode === 'none'
                    ? 'bg-emerald-500'
                    : 'bg-muted-foreground/30',
                )}
              />
              <Layers className="w-3.5 h-3.5" /> Lista
            </button>

            <button
              onClick={() => setGroupMode('cover')}
              aria-pressed={groupMode === 'cover'}
              className={cn(
                'px-3.5 py-1.5 text-xs font-semibold rounded-full border transition-all flex items-center gap-2 select-none',
                groupMode === 'cover'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 shadow-sm'
                  : 'bg-background text-muted-foreground border-border/60 hover:text-foreground hover:border-border',
              )}
            >
              <span
                className={cn(
                  'w-2 h-2 rounded-full',
                  groupMode === 'cover'
                    ? 'bg-emerald-500'
                    : 'bg-muted-foreground/30',
                )}
              />
              <User className="w-3.5 h-3.5 text-purple-500" /> Capa / Cliente
            </button>

            <button
              onClick={() => setGroupMode('batch')}
              aria-pressed={groupMode === 'batch'}
              className={cn(
                'px-3.5 py-1.5 text-xs font-semibold rounded-full border transition-all flex items-center gap-2 select-none',
                groupMode === 'batch'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 shadow-sm'
                  : 'bg-background text-muted-foreground border-border/60 hover:text-foreground hover:border-border',
              )}
            >
              <span
                className={cn(
                  'w-2 h-2 rounded-full',
                  groupMode === 'batch'
                    ? 'bg-emerald-500'
                    : 'bg-muted-foreground/30',
                )}
              />
              <Package className="w-3.5 h-3.5 text-blue-500" /> Lote
            </button>
          </div>
        </div>
        <div className="text-xs text-muted-foreground font-semibold">
          Total de{' '}
          <span className="text-foreground font-bold">
            {trace.lots.data.length}
          </span>{' '}
          lotes listados
        </div>
      </div>

      <nav
        className="kanban-navigation"
        aria-label="Navegar pelas etapas do Kanban"
      >
        <div className="kanban-navigation-copy">
          <strong>Etapas de produção</strong>
          <span>Use as setas ou escolha uma etapa</span>
        </div>
        <label className="kanban-stage-picker">
          Ir para etapa
          <select
            aria-label="Ir para etapa"
            defaultValue=""
            onChange={(event) => {
              scrollToStage(event.target.value);
              event.target.value = '';
            }}
          >
            <option value="" disabled>
              Selecionar etapa
            </option>
            {KANBAN_STAGES.map((stage) => (
              <option key={stage.code} value={stage.code}>
                {stage.label} · {(trace.lotsByStage[stage.code] || []).length}{' '}
                lotes
              </option>
            ))}
          </select>
        </label>
        <div className="kanban-direction-buttons">
          <button
            type="button"
            aria-label="Rolar para esquerda"
            aria-controls="kanban-columns"
            disabled={scroll.left <= 1}
            onClick={() => scrollByAmount(-320)}
          >
            <ChevronLeft size={18} />
            <span>Voltar</span>
          </button>
          <button
            type="button"
            aria-label="Rolar para direita"
            aria-controls="kanban-columns"
            disabled={scroll.left + scroll.viewport >= scroll.width - 1}
            onClick={() => scrollByAmount(320)}
          >
            <span>Avançar</span>
            <ChevronRight size={18} />
          </button>
        </div>
      </nav>

      {/* Container principal do Kanban com scroll horizontal */}
      <div
        ref={kanbanRef}
        id="kanban-columns"
        role="region"
        aria-label="Colunas das etapas de produção"
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            event.preventDefault();
            scrollByAmount(event.key === 'ArrowRight' ? 320 : -320);
          }
          if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault();
            kanbanRef.current.scrollTo({
              left: event.key === 'Home' ? 0 : scroll.width,
              behavior: 'instant',
            });
          }
        }}
        onScroll={handleMainScroll}
        className="kanban-columns overflow-x-auto pb-3 pt-1 custom-horizontal-scrollbar"
      >
        <div className="flex gap-3 min-w-max items-stretch">
          {KANBAN_STAGES.map((stage) => {
            const stageLots = trace.lotsByStage[stage.code] || [];
            const StageIcon =
              stage.code === 'released'
                ? Lock
                : ['cut', 'cnc', 'joinery'].includes(stage.code)
                  ? Settings
                  : ['shipping', 'waiting_shipping'].includes(stage.code)
                    ? Truck
                    : stage.code === 'completed'
                      ? CheckCircle2
                      : Box;

            const stageLotsGrouped = getGroupedLotsForStage(stageLots);

            return (
              <div
                key={stage.code}
                id={`kanban-stage-${stage.code}`}
                data-stage={stage.code}
                className="kanban-column shrink-0"
              >
                {/* Header da coluna */}
                <div
                  className={cn(
                    'kanban-column-header w-full flex items-center justify-between px-4 py-3',
                    stage.bg,
                    'border-border/40',
                  )}
                >
                  <div className="flex items-center gap-2.5">
                    <StageIcon className={cn('h-5 w-5', stage.color)} />
                    <span className={cn('font-bold text-sm', stage.color)}>
                      {stage.label}
                    </span>
                    <span
                      className={cn(
                        'text-xs font-extrabold px-2 py-0.5 rounded-full',
                        stageLots.length > 0
                          ? stage.color
                          : 'text-muted-foreground',
                        'bg-background/80 shadow-xs',
                      )}
                    >
                      {stageLots.length}
                    </span>
                  </div>

                  <button
                    onClick={() => toggleStage(stage.code)}
                    className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-background/50 transition-colors"
                    title={
                      expandedStages[stage.code]
                        ? 'Recolher coluna'
                        : 'Expandir coluna'
                    }
                    aria-label={`${expandedStages[stage.code] ? 'Recolher' : 'Expandir'} ${stage.label}`}
                    aria-expanded={expandedStages[stage.code]}
                  >
                    <ChevronRight
                      className={cn(
                        'w-4 h-4',
                        stage.color,
                        'transition-transform',
                        expandedStages[stage.code] ? 'rotate-90' : '',
                      )}
                    />
                  </button>
                </div>

                {/* Lotes da coluna */}
                {expandedStages[stage.code] && (
                  <div className="kanban-column-body space-y-2">
                    {stageLots.length === 0 && (
                      <div className="kanban-empty-column text-center text-muted-foreground text-xs">
                        <FileText className="h-9 w-9" />
                        <strong>Nenhum lote</strong>
                        <span>Não há lotes nesta etapa no momento.</span>
                      </div>
                    )}
                    {stageLotsGrouped.map((item) => {
                      if (item.type === 'header') {
                        const isCover = groupMode === 'cover';
                        return (
                          <div
                            key={item.key}
                            className={cn(
                              'flex items-center justify-between px-3 py-1.5 rounded-lg border text-[11px] font-semibold mt-3 first:mt-0 shadow-sm',
                              isCover
                                ? 'bg-purple-500/5 border-purple-500/20 text-purple-700 dark:text-purple-300'
                                : 'bg-blue-500/5 border-blue-500/20 text-blue-700 dark:text-blue-300',
                            )}
                          >
                            <div className="flex items-center gap-1.5 truncate max-w-[80%]">
                              <span
                                className={cn(
                                  'text-[9px] font-bold uppercase px-1 py-0.5 rounded',
                                  isCover
                                    ? 'bg-purple-100 dark:bg-purple-900/40 text-purple-800 dark:text-purple-300'
                                    : 'bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-300',
                                )}
                              >
                                {isCover ? 'Capa' : 'Geral'}
                              </span>
                              <span className="truncate" title={item.name}>
                                {item.name}
                              </span>
                            </div>
                            <span className="text-[10px] font-bold opacity-80 shrink-0">
                              {item.count} {item.count === 1 ? 'lote' : 'lotes'}
                            </span>
                          </div>
                        );
                      }

                      return (
                        <LotCard
                          key={item.data.id}
                          lot={item.data}
                          canReadOrderDetails={canReadOrderDetails}
                          stage={stage}
                          onAdvance={() => {
                            const next = STAGE_NEXT[stage.code];
                            if (next)
                              trace.advanceLot.mutate({
                                lot: item.data,
                                targetStage: next,
                              });
                          }}
                          onBlock={(reason) =>
                            trace.blockLot.mutate({
                              lotId: item.data.id,
                              reason,
                            })
                          }
                          onUnblock={(notes) =>
                            trace.unblockLot.mutate({
                              lotId: item.data.id,
                              notes,
                            })
                          }
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div
        ref={stickyScrollRef}
        onScroll={handleStickyScroll}
        className="kanban-scroll-rail overflow-x-auto custom-horizontal-scrollbar"
        aria-label="Barra horizontal das etapas"
      >
        <div style={{ width: `${scroll.width}px`, height: '2px' }} />
      </div>
    </div>
  );
}
