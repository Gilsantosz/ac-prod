import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Hourglass, Layers, Lock, Moon, Package, Sun, X } from 'lucide-react';
import LeoLogo from '@/components/ui/LeoLogo';
import { useTheme } from '@/hooks/useTheme';
import { KANBAN_STAGES } from '@/hooks/useTraceability';
import { cn } from '@/lib/utils';
import { IDLE_ALERT_HOURS, STAGE_ACCENTS, attentionRank, computeBoardKpis, summarizeLot } from './kanbanModel';

export const TV_LOTS_PER_PAGE = 5;
export const TV_PAGE_SECONDS = 12;
export const TV_MAX_COLUMNS = 6;
const SEGMENT = { done: 'bg-emerald-400', partial: 'bg-amber-400', pending: 'bg-slate-300 dark:bg-slate-600' };
const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const pad = (value) => String(value).padStart(2, '0');
const fmt = (value) => Number(value || 0).toLocaleString('pt-BR');

function useTicker() {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return tick;
}

/**
 * Modo TV: tela cheia (clara ou escura, conforme o tema) para acompanhar o Kanban de longe no chão de fábrica.
 * Mostra só as etapas com lotes e troca a página de cada coluna sozinho.
 */
export default function KanbanTvMode({ trace, sectorName, onExit }) {
  const tick = useTicker();
  const [theme, setTheme] = useTheme();
  const lots = trace.lots.data;
  const summaries = useMemo(() => {
    const now = Date.now();
    return lots.map((lot) => summarizeLot(lot, now));
  }, [lots, trace.lots.dataUpdatedAt]);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onExit?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExit]);

  const kpis = computeBoardKpis(summaries);
  const page = Math.floor(tick / TV_PAGE_SECONDS);
  const now = new Date();
  const byStage = (code) => summaries.filter((summary) => summary.stage === code);
  // Etapas com lotes; se passar do limite, Finalizado sai primeiro para o chão de fábrica ver o que está em andamento.
  let stagesWithLots = KANBAN_STAGES.filter((stage) => byStage(stage.code).length);
  if (stagesWithLots.length > TV_MAX_COLUMNS) stagesWithLots = stagesWithLots.filter((stage) => stage.code !== 'completed');
  const hiddenStages = Math.max(0, stagesWithLots.length - TV_MAX_COLUMNS);
  const columns = stagesWithLots.slice(0, TV_MAX_COLUMNS).map((stage) => {
    const items = byStage(stage.code).sort((a, b) => attentionRank(a) - attentionRank(b) || (b.idleHours ?? 0) - (a.idleHours ?? 0));
    const pages = Math.max(1, Math.ceil(items.length / TV_LOTS_PER_PAGE));
    const current = page % pages;
    return { stage, items: items.slice(current * TV_LOTS_PER_PAGE, (current + 1) * TV_LOTS_PER_PAGE), total: items.length, pages, current };
  });
  const attention = summaries.filter((summary) => attentionRank(summary) < 3).sort((a, b) => attentionRank(a) - attentionRank(b));
  const kpiTiles = [
    { label: 'Em produção', value: fmt(kpis.active), unit: 'lotes', icon: Layers, chip: 'bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300' },
    { label: 'Peças pendentes', value: fmt(kpis.pendingPieces), unit: 'peças', icon: Package, chip: 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-200' },
    { label: 'Bloqueados', value: fmt(kpis.blocked), unit: kpis.blocked === 1 ? 'lote' : 'lotes', icon: Lock, chip: 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300', alert: kpis.blocked > 0, valueClass: kpis.blocked ? 'text-red-700 dark:text-red-300' : '' },
    { label: 'Atrasados', value: fmt(kpis.late), unit: kpis.late === 1 ? 'lote' : 'lotes', icon: Clock, chip: 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300', alert: kpis.late > 0, valueClass: kpis.late ? 'text-amber-700 dark:text-amber-300' : '' },
    { label: `Parados +${IDLE_ALERT_HOURS}h`, value: fmt(kpis.idle), unit: kpis.idle === 1 ? 'lote' : 'lotes', icon: Hourglass, chip: 'bg-orange-100 dark:bg-orange-950 text-orange-700 dark:text-orange-300', alert: kpis.idle > 0, valueClass: kpis.idle ? 'text-orange-700 dark:text-orange-300' : '' },
    { label: 'Finalizados', value: fmt(kpis.completed), unit: 'lotes', icon: CheckCircle2, chip: 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300', valueClass: 'text-emerald-700 dark:text-emerald-300' },
  ];
  const secondsLeft = TV_PAGE_SECONDS - (tick % TV_PAGE_SECONDS);

  return (
    <div role="dialog" aria-modal="true" aria-label="Kanban em modo TV" className="lf-kanban-tv fixed inset-0 z-[80] flex flex-col gap-[2vh] overflow-hidden bg-slate-100 dark:bg-[#0b1220] p-[2.4vh_1.8vw] font-sans text-slate-900 dark:text-slate-50">
      <header className="flex flex-none items-center gap-5">
        <LeoLogo size="lg" className="h-[6vh] w-[6vh] min-h-11 min-w-11" />
        <div className="min-w-0">
          <h1 className="text-[3vh] font-extrabold leading-tight tracking-tight">Kanban de produção</h1>
          <p className="text-[1.6vh] text-slate-500 dark:text-slate-400">{sectorName ? `Setor ${sectorName}` : 'Produção'} · atualiza a cada 30 s</p>
        </div>
        <span className="ml-4 hidden items-center gap-2 rounded-full bg-emerald-100 dark:bg-emerald-950 px-4 py-2 text-[1.5vh] font-semibold text-emerald-700 dark:text-emerald-300 md:inline-flex">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" aria-hidden="true" />Ao vivo
        </span>
        <div className="ml-auto flex items-center gap-6">
          <button type="button" onClick={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? 'Ativar Modo Claro' : 'Ativar Modo Escuro'} title={theme === 'dark' ? 'Ativar Modo Claro' : 'Ativar Modo Escuro'}
            className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-slate-300 text-slate-600 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:text-white">
            {theme === 'dark' ? <Sun className="h-5 w-5" aria-hidden="true" /> : <Moon className="h-5 w-5" aria-hidden="true" />}
          </button>
          <button type="button" onClick={onExit} className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white">
            <X className="h-4 w-4" aria-hidden="true" /> Sair do modo TV
          </button>
          <div className="text-right">
            <p className="text-[4.4vh] font-extrabold leading-none tabular-nums tracking-tight">{pad(now.getHours())}:{pad(now.getMinutes())}</p>
            <p className="text-[1.5vh] text-slate-500 dark:text-slate-400">{WEEKDAYS[now.getDay()]}, {pad(now.getDate())}/{pad(now.getMonth() + 1)}</p>
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 gap-[1.4vw]">
        <main className="flex min-w-0 flex-1 flex-col gap-[1.6vh]">
          <section aria-label="Indicadores" className="grid flex-none grid-cols-3 gap-3 xl:grid-cols-6">
            {kpiTiles.map((tile) => {
              const Icon = tile.icon;
              return (
                <div key={tile.label} className={cn('flex flex-col gap-[1vh] rounded-2xl border bg-white dark:bg-[#111a2b] p-[1.6vh_1vw]', tile.alert ? 'border-red-300 dark:border-red-900/80' : 'border-slate-200 dark:border-slate-800')}>
                  <div className="flex items-center gap-3">
                    <span className={cn('flex h-[4vh] w-[4vh] shrink-0 items-center justify-center rounded-xl', tile.chip)}><Icon className="h-[2.2vh] w-[2.2vh]" aria-hidden="true" /></span>
                    <span className="min-w-0 text-[1.6vh] font-semibold leading-tight text-slate-600 dark:text-slate-300">{tile.label}</span>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className={cn('text-[4vh] font-extrabold leading-none tabular-nums tracking-tight', tile.valueClass)}>{tile.value}</span>
                    <span className="text-[1.5vh] text-slate-500 dark:text-slate-400">{tile.unit}</span>
                  </div>
                </div>
              );
            })}
          </section>

          <nav aria-label="Fluxo das etapas" className="flex flex-none gap-2">
            {KANBAN_STAGES.map((stage) => {
              const count = byStage(stage.code).length;
              return (
                <div key={stage.code} className={cn('flex min-w-0 flex-1 flex-col gap-1.5 rounded-xl bg-white dark:bg-[#111a2b] px-2.5 py-2', !count && 'opacity-50')}>
                  <div className="flex items-baseline justify-between gap-1">
                    <span className="truncate text-[1.3vh] font-semibold text-slate-600 dark:text-slate-300">{stage.label}</span>
                    <span className="text-[2vh] font-extrabold tabular-nums">{count}</span>
                  </div>
                  <span className="block h-1 rounded-full" style={{ background: count ? STAGE_ACCENTS[stage.code] : (theme === 'dark' ? '#334155' : '#cbd5e1') }} />
                </div>
              );
            })}
          </nav>

          <section aria-label="Etapas com lotes" className="grid min-h-0 flex-1 gap-3" style={{ gridTemplateColumns: `repeat(${Math.max(1, columns.length)}, minmax(0, 1fr))` }}>
            {!columns.length && <p className="self-center text-center text-[2.4vh] text-slate-500 dark:text-slate-400">Nenhum lote no Kanban agora.</p>}
            {columns.map((column) => (
              <div key={column.stage.code} className="flex min-h-0 flex-col gap-[1vh] overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 border-t-4 bg-slate-50 dark:bg-[#0f1728] p-[1.4vh_0.8vw]" style={{ borderTopColor: STAGE_ACCENTS[column.stage.code] }}>
                <div className="flex flex-none flex-wrap items-center gap-x-2.5 gap-y-1">
                  <strong className="text-[2.2vh]">{column.stage.label}</strong>
                  <span className="rounded-full bg-slate-200 dark:bg-slate-800 px-3 text-[1.8vh] font-extrabold tabular-nums">{column.total}</span>
                  {column.pages > 1 && <span className="ml-auto whitespace-nowrap text-[1.4vh] tabular-nums text-slate-500 dark:text-slate-400">página {column.current + 1} de {column.pages}</span>}
                </div>
                {column.items.map((lot) => (
                  <div key={lot.id} className={cn('flex flex-none flex-col gap-[0.8vh] rounded-xl border p-[1.2vh_0.7vw]', lot.isBlocked ? 'border-red-600 bg-red-50 dark:bg-[#2a1514]' : lot.isLate ? 'border-amber-400 dark:border-amber-700 bg-white dark:bg-[#111a2b]' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111a2b]')}>
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <strong className="text-[2.4vh] tabular-nums tracking-tight">{lot.code}</strong>
                      {lot.isBlocked && <span className="rounded-md bg-red-600 px-2 py-0.5 text-[1.3vh] font-extrabold text-white">BLOQUEADO</span>}
                      {lot.isLate && !lot.isBlocked && <span className="rounded-md bg-amber-400 px-2 py-0.5 text-[1.3vh] font-extrabold text-slate-950">ATRASADO</span>}
                      {lot.hasReading && <span className={cn('ml-auto whitespace-nowrap text-[1.6vh] font-bold tabular-nums', lot.isIdle ? 'text-orange-700 dark:text-orange-300' : 'text-slate-500 dark:text-slate-400')}>{lot.idleLabel}</span>}
                    </div>
                    <span className="truncate text-[1.6vh] text-slate-600 dark:text-slate-300">{lot.customer}</span>
                    <div className="flex items-center gap-2.5">
                      <span className="flex flex-1 gap-[3px]">
                        {(lot.steps.length ? lot.steps : [{ key: 'none', state: 'pending' }]).map((step) => (
                          <span key={step.key} className={cn('h-[0.8vh] flex-1 rounded-full', SEGMENT[step.state])} />
                        ))}
                      </span>
                      <strong className="w-[3.2vw] text-right text-[1.8vh] tabular-nums">{lot.percent}%</strong>
                    </div>
                  </div>
                ))}
                {column.pages > 1 && (
                  <div className="mt-auto flex flex-none justify-center gap-1.5 pt-1" aria-hidden="true">
                    {Array.from({ length: column.pages }, (_, index) => (
                      <span key={index} className={cn('h-2 rounded-full', index === column.current ? 'w-6 bg-slate-800 dark:bg-slate-100' : 'w-2 bg-slate-300 dark:bg-slate-700')} />
                    ))}
                  </div>
                )}
              </div>
            ))}
          </section>
          {hiddenStages > 0 && <p className="flex-none text-[1.4vh] text-slate-500 dark:text-slate-400">Mais {hiddenStages} {hiddenStages === 1 ? 'etapa com lotes aparece' : 'etapas com lotes aparecem'} no quadro completo.</p>}
        </main>

        <aside className="hidden w-[23vw] min-w-[320px] flex-none flex-col gap-[1.6vh] lg:flex">
          <section aria-label="Precisa de atenção" className="flex min-h-0 flex-1 flex-col gap-[1.2vh] overflow-hidden rounded-2xl border border-red-200 dark:border-red-950 bg-white dark:bg-[#111a2b] p-[1.8vh_1vw]">
            <div className="flex items-center gap-3">
              <span className="flex h-[3.6vh] w-[3.6vh] items-center justify-center rounded-xl bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300"><AlertTriangle className="h-[2vh] w-[2vh]" aria-hidden="true" /></span>
              <strong className="text-[2.2vh]">Precisa de atenção</strong>
              <span className="ml-auto text-[2vh] font-extrabold text-red-700 dark:text-red-300">{attention.length}</span>
            </div>
            {!attention.length && <p className="text-[1.6vh] text-slate-500 dark:text-slate-400">Nenhum lote bloqueado, atrasado ou parado.</p>}
            {attention.slice(0, 6).map((lot) => (
              <div key={lot.id} className={cn('flex flex-none flex-col gap-1 rounded-xl border bg-slate-50 dark:bg-[#0f1728] p-[1.2vh_0.8vw]', lot.isBlocked ? 'border-red-400 dark:border-red-700' : 'border-slate-200 dark:border-slate-800')}>
                <div className="flex items-baseline gap-2">
                  <strong className="text-[2vh] tabular-nums">{lot.code}</strong>
                  <span className="text-[1.4vh] text-slate-500 dark:text-slate-400">{lot.stageLabel}</span>
                  <span className={cn('ml-auto text-[1.3vh] font-extrabold', lot.isBlocked ? 'text-red-700 dark:text-red-300' : lot.isLate ? 'text-amber-700 dark:text-amber-300' : 'text-orange-700 dark:text-orange-300')}>
                    {lot.isBlocked ? 'BLOQUEADO' : lot.isLate ? 'ATRASADO' : `PARADO ${lot.idleLabel}`}
                  </span>
                </div>
                <span className="truncate text-[1.5vh] text-slate-600 dark:text-slate-300">{lot.isBlocked && lot.blockedReason ? lot.blockedReason : lot.customer}</span>
              </div>
            ))}
            {attention.length > 6 && <p className="text-[1.5vh] font-semibold text-slate-500 dark:text-slate-400">E mais {attention.length - 6} {attention.length - 6 === 1 ? 'lote' : 'lotes'} no quadro completo.</p>}
          </section>
          <div className="flex flex-none flex-col gap-2 rounded-2xl bg-white dark:bg-[#111a2b] p-[1.4vh_1vw]">
            <span className="text-[1.4vh] text-slate-500 dark:text-slate-400">Próxima página das colunas em {secondsLeft} s</span>
            <span className="block h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800" aria-hidden="true">
              <span className="block h-full rounded-full bg-emerald-400 transition-[width] duration-1000 ease-linear" style={{ width: `${Math.round((((tick % TV_PAGE_SECONDS) + 1) * 100) / TV_PAGE_SECONDS)}%` }} />
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}
