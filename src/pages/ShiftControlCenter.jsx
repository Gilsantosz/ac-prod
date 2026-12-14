import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, ArrowUpRight, BellRing, CalendarDays, CheckCircle2, Factory, FilterX, Layers3, Package, RefreshCw, RotateCcw,
  ScanLine, Search, ShieldCheck, Target, UsersRound, XCircle,
} from 'lucide-react';
import VisualIcon from '@/components/ui/VisualIcon';
import { Button } from '@/components/ui/button';
import { ReferencePanel } from '@/components/design/ReferencePage';
import { MesKpi, MesRankedChart, MesTrendChart } from '@/components/traceability/MesDashboardCharts';
import { useAuth } from '@/lib/AuthContext';
import { useSectors } from '@/hooks/useSectors';
import { useCells } from '@/hooks/useCells';
import { getCells } from '@/lib/cellsGoalsService';
import { useShiftCenterRouteQueue } from '@/hooks/useShiftCenterRouteQueue';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { resolveDashboardSectorScope } from '@/lib/dashboardSectorScope';
import { canUserViewRoute } from '@/config/appRoutes';
import { supabase } from '@/lib/supabaseClient';
import { ANNUAL_FILTER_DISABLED } from '@/lib/dashboardPeriod';
import { fetchDashboardGoalContext, fetchDashboardProductionEntries } from '@/lib/dashboardData';
import { fetchDashboardExternalCompletionMetrics } from '@/lib/dashboardExternalCompletion';
import { buildShiftCenterGoalAnalysis } from '@/lib/shiftCenterGoals';
import ShiftGoalCard from '@/components/management/ShiftGoalCard';
import SortablePanels from '@/components/dashboard/SortablePanels';
import DashboardLayoutSettings from '@/components/dashboard/DashboardLayoutSettings';
import LayoutLockControl from '@/components/dashboard/LayoutLockControl';
import { useDashboardLayout } from '@/hooks/useDashboardLayout';
import '@/styles/dashboard-modern.css';
import '@/styles/productivity-workspace.css';
import { isAuditedCompletionEntry } from '@/lib/productionMetrics';
import { buildDailyTrend, fetchMesAlerts } from '@/lib/mesAlertsDashboard';
import { canShowOperationalLotProgress } from '@/components/dashboard/GeneralLotProgressPanel';
import {
  ageLabel, alertServerSearch, applyShiftFilters, buildCellBoard, buildDataHealth, buildProductionTrend, consolidateRoute, fetchLotOrders, fetchLotRouteMetrics,
  fetchShiftCenterSummary, fetchStalledPieces, groupAlertsByCause, isOlderThan, orderRouteRows, rankLots, ROUTE_STAGES, sameName, shiftPeriod, stageCodeForCell,
  summarizeStalledPieces,
} from '@/lib/shiftCenter';
import { currentShiftName, defaultShiftFor, shiftClock } from '@/lib/shiftClock';
import { buildCellPace, PACE_STATUS, unitProjection } from '@/lib/shiftCenterPace';
import { buildAttentionItems, buildHandoverText } from '@/lib/shiftCenterAttention';
import { buildMachineStatus, fetchShiftMachineStatusSources } from '@/lib/shiftMachineStatus';
import { AttentionPanel, HandoverPanel, PaceChart, ShiftClockStrip, StalledPanel } from '@/components/management/ShiftCenterLive';
import ShiftCenterShortcuts from '@/components/management/ShiftCenterShortcuts';
import ShiftMachineStatusPanel from '@/components/management/ShiftMachineStatusPanel';
import { markShiftCenterTrail } from '@/lib/shiftCenterNavigation';
import '@/styles/reference-pages.css';
import '@/styles/mes-reference.css';
import '@/styles/shift-center.css';

const REFRESH_MS = 60_000;
const SLOW_REFRESH_MS = 5 * REFRESH_MS;
// Hoje: a assinatura de produção renova as leituras a cada bipe, no máximo a cada 20 s.
const LIVE_REFRESH_MS = 20_000;
const SEARCH_DELAY_MS = 400;
const EMPTY = Object.freeze([]);
// Orçamento de atualização, como no painel: avisos remotos não relêem antes do intervalo e erro espera o Atualizar.
const budget = ms => ({ manualRecoveryOnError: true, minRefreshIntervalMs: ms, recoveryStaleTimeMs: ms });
const QUERY = { refetchOnWindowFocus: false, refetchOnReconnect: false, retry: 1, staleTime: 30_000, refetchInterval: REFRESH_MS };
const todayInSaoPaulo = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const fmt = value => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const timeLabel = iso => (Number.isFinite(Date.parse(iso)) ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '—');
const toneFor = percent => percent == null ? 'slate' : percent >= 100 ? 'green' : percent >= 80 ? 'amber' : 'rose';
// Degradês no padrão do progresso consolidado do painel (GeneralLotProgressPanel).
const BAR = {
  green: 'bg-gradient-to-r from-emerald-500 via-emerald-400 to-teal-400 shadow-[0_0_10px_rgba(16,185,129,0.35)]',
  amber: 'bg-gradient-to-r from-amber-500 via-orange-400 to-yellow-400 shadow-[0_0_10px_rgba(245,158,11,0.35)]',
  rose: 'bg-gradient-to-r from-rose-500 via-red-500 to-orange-500 shadow-[0_0_10px_rgba(244,63,94,0.35)]',
  slate: 'bg-gradient-to-r from-slate-400 to-slate-300',
  blue: 'bg-gradient-to-r from-blue-500 via-sky-500 to-indigo-600 shadow-[0_0_12px_rgba(59,130,246,0.4)]',
};
const DOT = { green: 'bg-emerald-500', amber: 'bg-amber-500', rose: 'bg-rose-500', slate: 'bg-slate-400', blue: 'bg-blue-500' };
/** Ponto de situação (verde/âmbar/vermelho) no lugar de emoji. */
function StatusDot({ tone }) {
  return <span aria-hidden="true" className={`lf-shift-dot ${DOT[tone] || DOT.slate}`} />;
}
/** Selo de identidade visual do sistema (mesmo do Resumo diário e do menu). */
const Mark = ({ kind, name, category = 'management', size = 'sm' }) => <VisualIcon kind={kind} name={name} category={category}
  className={size === 'sm' ? 'size-7 rounded-lg' : 'size-9 rounded-xl'} iconClassName={size === 'sm' ? 'size-4' : 'size-5'} />;
const Inline = ({ icon: Icon }) => <Icon aria-hidden="true" className="mr-0.5 inline h-3 w-3 -translate-y-px" />;
const SEVERITY = {
  critical: ['Crítico', 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'],
  high: ['Alto', 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'],
  warning: ['Atenção', 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'],
  info: ['Informativo', 'border-border bg-secondary/40 text-muted-foreground'],
};

function Bar({ value, tone = 'blue', label }) {
  const width = Math.max(0, Math.min(100, Number(value) || 0));
  return <div className="lf-shift-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(width)}>
    <div className={BAR[tone]} style={{ width: `${width}%` }} />
  </div>;
}

function PanelState({ loading, error, empty, children }) {
  if (error) return <p role="alert" className="flex items-center gap-1.5 text-xs text-rose-600"><XCircle aria-hidden="true" className="h-3.5 w-3.5" />Não foi possível carregar agora. Use Atualizar.</p>;
  if (loading) return <p role="status" className="text-xs text-muted-foreground">Carregando…</p>;
  if (empty) return <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />{empty}</p>;
  return children;
}

function PanelLink({ to, children }) {
  return <Link to={to} className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">{children}<ArrowUpRight aria-hidden="true" className="h-3 w-3" /></Link>;
}

const cellHref = cell => `/?cell=${encodeURIComponent(cell)}`;

function CellBoard({ board, loading, error, partialExternal, periodLabel = 'Hoje', paceByKey = {} }) {
  return <ReferencePanel title="Metas e ritmo por célula" icon={Target}
    description={`${periodLabel}, na mesma base do painel de produtividade. Peças, metros e chapas não são somados. Ritmo e projeção consideram o turno escolhido. Toque na célula para abrir o painel dela.`}
    actions={<PanelLink to="/">Painéis</PanelLink>}>
    <PanelState loading={loading} error={error} empty={!board.rows.length && 'Nenhuma meta ou produção registrada neste recorte.'}>
      <ul className="space-y-2.5" aria-label="Células do turno">
        {board.rows.map(row => {
          const pace = paceByKey[row.key];
          const paceInfo = pace && PACE_STATUS[pace.status];
          // No meio do turno a cor segue a projeção: 50% às 09h pode estar no ritmo.
          const projecting = pace && ['on_track', 'at_risk', 'off_track'].includes(pace.status);
          const tone = projecting ? paceInfo.tone : row.state === 'confirmed' ? toneFor(row.attainment) : 'slate';
          const isBottleneck = board.bottleneck?.key === row.key;
          return <li key={row.key}>
            <Link to={cellHref(row.cell)} className={`lf-shift-row border px-3.5 py-3 ${isBottleneck ? 'border-rose-500/40 bg-rose-500/[0.05]' : 'border-border/50 bg-secondary/20'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex min-w-0 items-center gap-2.5 text-sm font-bold text-foreground"><Mark name={row.cell} category="cell" />
                  <StatusDot tone={tone} />{row.cell}
                  {isBottleneck && <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300"><Activity aria-hidden="true" className="h-3 w-3" />Gargalo</span>}
                </p>
                <p className="text-xs tabular-nums text-muted-foreground">
                  <strong className="text-foreground">{fmt(row.produced)}</strong>{row.target != null && <> de {fmt(row.target)}</>} {row.unitLabel}
                  {row.state === 'confirmed' && <strong className={`ml-2 text-base ${tone === 'green' ? 'text-emerald-600' : tone === 'amber' ? 'text-amber-600' : 'text-rose-600'}`}>{fmt(row.attainment)}%</strong>}
                </p>
              </div>
              <div className="mt-2"><Bar value={row.progress ?? 0} tone={tone} label={`Andamento de ${row.cell}`} /></div>
              <p className="mt-1.5 text-[11px] text-muted-foreground">
                {row.state === 'confirmed' ? (row.gap ? `Faltam ${fmt(row.gap)} ${row.unitLabel} para a meta.` : <><Inline icon={CheckCircle2} />Meta alcançada.</>)
                  : row.state === 'partial' ? 'Parcial: inclui baixas confirmadas sem turno ou meta incompatível; o percentual fica suspenso.'
                    : row.state === 'no_production' ? 'Meta prevista sem apontamento até agora.' : 'Produção sem meta cadastrada nesta unidade.'}
                {row.readings > 0 && <> · <Inline icon={ScanLine} />{fmt(row.readings)} bipagens, última às {timeLabel(row.lastReadingAt)}</>}
              </p>
              {pace && ['on_track', 'at_risk', 'off_track'].includes(pace.status) && <p className="lf-shift-pace-line" data-tone={paceInfo.tone}>
                <strong>{paceInfo.label}</strong> · ritmo {fmt(pace.currentRate)} {row.unitLabel}/h · precisa de {fmt(pace.neededRate)} {row.unitLabel}/h · projeção {fmt(pace.projected)} ({fmt(pace.projectedAttainment)}%)
              </p>}
            </Link>
          </li>;
        })}
      </ul>
      {partialExternal && <p className="mt-3 text-[11px] text-muted-foreground">Baixas confirmadas por arquivo oficial contam no volume, mas não informam operador, turno nem parada.</p>}
    </PanelState>
  </ReferencePanel>;
}

function LotsPanel({ lots, loading, error, selectedId, onSelect }) {
  const rows = [...lots.active, ...lots.done].slice(0, 8);
  return <ReferencePanel title="Lotes em produção" icon={Layers3}
    description="Mais adiantados primeiro: são os próximos a liberar pedidos para a separação. Toque no lote para o acompanhamento."
    actions={<PanelLink to="/acompanhamento-lotes">Acompanhamento</PanelLink>}>
    <PanelState loading={loading} error={error} empty={!rows.length && 'Nenhum lote em produção neste recorte.'}>
      <ul className="space-y-2.5" aria-label="Lotes em produção">
        {rows.map(lot => {
          const tone = lot.progress >= 100 ? 'green' : lot.progress >= 50 ? 'blue' : 'amber';
          return <li key={lot.batch_id} className="rounded-xl border border-border/50 bg-secondary/20">
            <Link to={`/acompanhamento-lotes?generalLot=${encodeURIComponent(lot.code)}`} className="lf-shift-row px-3.5 pt-3 pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex min-w-0 items-center gap-2.5 text-sm font-bold text-foreground"><Mark kind="lots" />Lote <span className="font-mono">{lot.code}</span>
                  {lot.progress >= 100 && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300"><CheckCircle2 aria-hidden="true" className="h-3 w-3" />Produção concluída</span>}
                </p>
                <p className="text-xs tabular-nums text-muted-foreground"><strong className={`text-base ${tone === 'green' ? 'text-emerald-600' : tone === 'blue' ? 'text-blue-600 dark:text-blue-400' : 'text-amber-600'}`}>{fmt(lot.progress)}%</strong> das operações</p>
              </div>
              <div className="mt-2"><Bar value={lot.progress} tone={tone} label={`Andamento do lote ${lot.code}`} /></div>
              <p className="mt-1.5 text-[11px] text-muted-foreground"><Inline icon={Package} />{fmt(lot.completedParts)}/{fmt(lot.totalParts)} peças finalizadas · <Inline icon={UsersRound} />{fmt(lot.customers_count)} clientes</p>
            </Link>
            <div className="flex flex-wrap gap-x-4 gap-y-1 px-3.5 pb-2.5">
              <button type="button" aria-pressed={selectedId === lot.batch_id} onClick={() => onSelect(lot.batch_id)} className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">{selectedId === lot.batch_id ? 'Ver todos os lotes' : 'Roteiro e pedidos aqui'}</button>
              <PanelLink to={`/integridade-lote?generalLot=${encodeURIComponent(lot.code)}&separacao=1`}>Qual pedido sai primeiro?</PanelLink>
              <PanelLink to={`/consulta-pedidos?kind=general_lot&id=${encodeURIComponent(lot.batch_id)}`}>Composição e especiais</PanelLink>
            </div>
          </li>;
        })}
      </ul>
    </PanelState>
  </ReferencePanel>;
}

function ReplacementsPanel({ replacements, loading, error }) {
  const now = new Date();
  const max = Math.max(1, ...((replacements?.by_cell || []).map(cell => Number(cell.open) || 0)));
  return <ReferencePanel title="Reposições abertas" icon={RotateCcw}
    description="Pedidos esperando peça de reposição, da mais antiga para a mais nova. Acima de 24 h trava a separação."
    actions={<PanelLink to="/reposicao?prazo=atrasadas">Atrasadas</PanelLink>}>
    <PanelState loading={loading} error={error} empty={replacements && replacements.open === 0 && 'Nenhuma reposição aberta neste recorte.'}>
      {replacements && <>
        {replacements.unavailable && <p role="note" className="mb-2 text-[11px] text-muted-foreground">A reposição é registrada por pedido e por célula de origem em contagens separadas; com célula e lote ou pedido juntos, os pedidos abaixo incluem todas as células.</p>}
        <ul className="space-y-2" aria-label="Reposições por pedido">
          {(replacements.by_lot || []).map(row => {
            const late = isOlderThan(row.oldest_at, 24, now);
            const order = row.order_number || row.lot_code || '';
            return <li key={`${row.general_lot_code}-${row.lot_code}-${row.order_number}`}>
              <Link to={`/reposicao?busca=${encodeURIComponent(order)}`} className="lf-shift-row flex items-center justify-between gap-3 border border-border/50 bg-secondary/20 px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5"><Mark kind="replacements" /><div className="min-w-0">
                  <p className="flex items-center gap-1.5 truncate text-xs font-bold text-foreground"><StatusDot tone={late ? 'rose' : 'amber'} />Pedido {order || '—'}{row.general_lot_code ? ` · lote ${row.general_lot_code}` : ''}</p>
                  {row.customer_name && <p className="truncate text-[11px] text-muted-foreground" title={row.customer_name}>{row.customer_name}</p>}
                </div></div>
                <div className="shrink-0 text-right text-[11px]">
                  <p className="font-bold tabular-nums text-foreground">{fmt(row.open)} peça(s)</p>
                  <p className={late ? 'font-semibold text-rose-600' : 'text-muted-foreground'}>há {ageLabel(row.oldest_at, now)}</p>
                </div>
              </Link>
            </li>;
          })}
        </ul>
        {(replacements.by_cell || []).length > 0 && <div className="mt-3 space-y-1.5" aria-label="Reposições por célula de origem">
          <p className="text-[11px] font-semibold text-muted-foreground">Origem das reposições</p>
          {(replacements.by_cell || []).map(cell => <div key={cell.cell} className="grid grid-cols-[130px_1fr_44px] items-center gap-2 text-[11px]">
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground" title={cell.cell}><VisualIcon name={cell.cell} category="cell" className="size-5 rounded-md" iconClassName="size-3" /><span className="truncate">{cell.cell}</span></span>
            <Bar value={(Number(cell.open) / max) * 100} tone="rose" label={`Reposições de ${cell.cell}`} />
            <strong className="text-right tabular-nums text-foreground">{fmt(cell.open)}</strong>
          </div>)}
        </div>}
      </>}
    </PanelState>
  </ReferencePanel>;
}

function AlertsPanel({ alerts, loading, error, quality }) {
  const max = Math.max(1, ...((alerts?.causes || []).map(cause => cause.count)));
  return <ReferencePanel title="Alertas por causa" icon={BellRing}
    description="Alertas ativos agrupados pelo motivo. Resolva a causa, não cada aviso."
    actions={<>{quality && <PanelLink to="/qualidade/nao-conformidades">{fmt(quality.open)} NC aberta(s)</PanelLink>}<PanelLink to="/alertas-mes/dashboard">Painel de alertas</PanelLink></>}>
    <PanelState loading={loading} error={error} empty={alerts && !alerts.causes.length && 'Nenhum alerta ativo neste recorte.'}>
      {alerts && <ul className="space-y-2" aria-label="Alertas por causa">
        {alerts.causes.slice(0, 7).map(cause => {
          const [label, className] = SEVERITY[cause.severity] || SEVERITY.info;
          const tone = ['critical', 'high'].includes(cause.severity) ? 'rose' : cause.severity === 'warning' ? 'amber' : 'slate';
          return <li key={cause.kind}>
            <Link to="/alertas-mes/dashboard" className="lf-shift-row border border-border/50 bg-secondary/20 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5"><Mark kind="alerts" /><div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-bold text-foreground"><StatusDot tone={tone} />{cause.label}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {cause.lots.length ? <><Inline icon={Factory} />Lotes {cause.lots.slice(0, 4).join(', ')}{cause.lots.length > 4 ? '…' : ''}</> : 'Sem lote informado'}
                    {cause.pieces > 0 && <> · <Inline icon={Package} />{fmt(cause.pieces)} peças</>}
                  </p>
                </div></div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${className}`}>{label}</span>
                  <strong className="w-10 text-right text-sm tabular-nums text-foreground">{fmt(cause.count)}</strong>
                </div>
              </div>
              <div className="mt-2"><Bar value={(cause.count / max) * 100} tone={tone} label={`Volume de ${cause.label}`} /></div>
            </Link>
          </li>;
        })}
      </ul>}
    </PanelState>
  </ReferencePanel>;
}

function DataHealthPanel({ items, loading }) {
  return <ReferencePanel title="Confiabilidade dos números" icon={ShieldCheck}
    description="O que falta registrar para a central refletir a fábrica. Nenhum valor é estimado para cobrir a falta.">
    <PanelState loading={loading} empty={!items.length && 'Os dados de hoje estão completos.'}>
      <ul className="grid gap-2 md:grid-cols-2" aria-label="Pendências de dados">
        {items.map(item => {
          const body = <>
            <Mark kind={item.id} size="md" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-foreground">{item.title}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{item.detail}</p>
              {item.action && <span className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-primary">{item.action.label}<ArrowUpRight aria-hidden="true" className="h-3 w-3" /></span>}
            </div>
          </>;
          const tone = item.tone === 'rose' ? 'border-rose-500/30 bg-rose-500/[0.04]' : item.tone === 'amber' ? 'border-amber-500/30 bg-amber-500/[0.05]' : 'border-border/60';
          return <li key={item.id}>
            {item.action ? <Link to={item.action.path} className={`lf-shift-row flex gap-3 border px-3.5 py-3 ${tone}`}>{body}</Link>
              : <div className={`flex gap-3 rounded-xl border px-3.5 py-3 ${tone}`}>{body}</div>}
          </li>;
        })}
      </ul>
    </PanelState>
  </ReferencePanel>;
}

const KPI_COLOR = { rose: '#ff4562', violet: '#9146f4', green: '#1dc89b', blue: '#289df2', amber: '#f5a524' };
const stageColor = progress => progress >= 100 ? '#19bf99' : progress >= 60 ? '#289df2' : progress >= 30 ? '#ffd231' : '#ff963d';
const EMPTY_FILTERS = { cell: '', lot: '', orderId: '', status: '', search: '' };
// "Situação do roteiro" (rosca) repetia o % do card Roteiro concluído e "Meta x
// realizado por célula" repetia o detalhamento por célula: viraram o Ritmo das
// células (realizado x projeção) e o painel único Metas e ritmo por célula.
const SHIFT_PANEL_IDS = ['goals', 'routeKpi', 'replacementsKpi', 'alertsKpi', 'attention', 'pace', 'productionTrend', 'routeStages', 'stalled', 'handover',
  'orders', 'machines', 'cellBoard', 'lots', 'replacements', 'alerts', 'health'];
const SHIFT_GRID = {
  ...Object.fromEntries(SHIFT_PANEL_IDS.slice(0, 4).map((id, index) => [id, { x: index * 3, y: 0, w: 3, h: 6 }])),
  attention: { x: 0, y: 6, w: 6, h: 12 }, pace: { x: 6, y: 6, w: 6, h: 12 },
  productionTrend: { x: 0, y: 18, w: 6, h: 9 }, routeStages: { x: 6, y: 18, w: 6, h: 9 },
  stalled: { x: 0, y: 27, w: 6, h: 12 }, handover: { x: 6, y: 27, w: 6, h: 12 },
  orders: { x: 0, y: 39, w: 12, h: 10 }, machines: { x: 0, y: 49, w: 12, h: 16 },
  cellBoard: { x: 0, y: 65, w: 6, h: 14 }, lots: { x: 6, y: 65, w: 6, h: 14 },
  replacements: { x: 0, y: 79, w: 6, h: 12 }, alerts: { x: 6, y: 79, w: 6, h: 12 },
  health: { x: 0, y: 91, w: 12, h: 8 },
};
const SHIFT_LAYOUT = { profileField: 'shift_center_layout', normalWidth: 3, defaultHeight: 8, rowHeight: 27, gap: 16,
  defaultHalfPanels: SHIFT_PANEL_IDS.filter(id => !['orders', 'machines', 'health'].includes(id)),
  initialGrid: SHIFT_GRID, defaultGrid: SHIFT_GRID };


function ChartNote({ children }) { return <p className="lf-shift-chart-note">{children}</p>; }

function OrdersPanel({ lotCode, rows, stages, loading, error, selectedId, onSelect }) {
  return <section className="mes-latest-panel" aria-label={`Pedidos do lote ${lotCode}`}>
    <div className="mes-table-heading"><h2>Pedidos do lote {lotCode}</h2>
      <p className="lf-shift-chart-note">Andamento de cada pedido por etapa do roteiro. Toque no pedido para filtrar a tela por ele.</p></div>
    {error ? <p className="mes-error" role="alert">Não foi possível carregar os pedidos deste lote. Use Atualizar.</p>
      : loading ? <p className="mes-loading" role="status">Carregando pedidos do lote…</p>
        : !rows.length ? <p className="mes-table-empty">Nenhum pedido com roteiro neste lote.</p>
          : <div className="mes-table-scroll lf-shift-orders" tabIndex={0} role="region" aria-label="Tabela de pedidos; deslize para ver todas as colunas">
            <table aria-label={`Pedidos do lote ${lotCode}`}><thead><tr><th>Pedido</th><th>Cliente</th>{stages.map(stage => <th key={stage.code}>{stage.label}</th>)}<th>Roteiro</th></tr></thead>
              <tbody>{rows.map(row => <tr key={row.id} data-status={row.progress >= 100 ? 'resolved' : 'active'} aria-selected={selectedId === row.id}>
                <td><button type="button" className="lf-shift-order-button" aria-pressed={selectedId === row.id} onClick={() => onSelect(selectedId === row.id ? '' : row.id)}>{row.order || '—'}</button></td>
                <td>{row.customer || 'Não informado'}</td>
                {stages.map(stage => <td key={stage.code} className="tabular-nums">{row.stages[stage.code] ? `${fmt(row.stages[stage.code].progress)}%` : '—'}</td>)}
                <td className="tabular-nums"><strong>{fmt(row.progress)}%</strong></td>
              </tr>)}</tbody></table></div>}
  </section>;
}

function ShiftCenterContent({ scope, userId, user, authorizedCells = EMPTY }) {
  const queryClient = useQueryClient();
  const layout = useDashboardLayout(SHIFT_PANEL_IDS, SHIFT_LAYOUT);
  const today = todayInSaoPaulo();
  const [shiftChoice, setShift] = useState(null);
  const [periodValue, setPeriodValue] = useState('today');
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60_000); return () => clearInterval(timer); }, []);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const setFilter = (name, value) => setFilters(old => ({ ...old, [name]: value, ...(name === 'lot' && { orderId: '' }) }));
  const cellNames = useMemo(() => (scope.cellNames === undefined ? (authorizedCells || []).map(cell => cell.name) : scope.cellNames)
    .map(name => String(name).trim().replace(/\s+/g, ' ')).filter(Boolean), [scope.cellNames, authorizedCells]);
  const range = useMemo(() => shiftPeriod(periodValue, today), [periodValue, today]);
  const ranged = range.days > 1;
  const period = useMemo(() => ({ mode: 'range', valid: true, from: range.from, to: range.to }), [range]);
  const readOptions = { cellNames: scope.cellNames, period };
  const key = ['shift-center', userId, scope.id, today];
  // Reusa o cadastro bruto do setor já autorizado. useCells aplica atribuições
  // operacionais individuais, que não delimitam a visão gerencial do setor.
  const cellConfiguration = useQuery({ queryKey: ['cells', userId, user?.permission_version], queryFn: getCells,
    staleTime: REFRESH_MS, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false, meta: budget(REFRESH_MS) });
  const configuredCells = useMemo(() => (cellConfiguration.data || EMPTY).filter(cell =>
    cell.active !== false && cellNames.some(name => sameName(name, cell.name))), [cellConfiguration.data, cellNames]);
  const readRoute = useShiftCenterRouteQueue({ scopeKey: `${userId}:${scope.id}:${scope.generation || 'legacy'}`, selectedLot: filters.lot });
  const can = {
    lots: canShowOperationalLotProgress(user), replacements: canUserViewRoute(user, '/reposicao'),
    alerts: canUserViewRoute(user, '/alertas-mes'), quality: canUserViewRoute(user, '/qualidade'),
  };
  // Cada período aguarda sua própria base completa. A atualização da mesma
  // consulta mantém o resultado anterior, sem atribuí-lo a um intervalo novo.
  const productionQuery = { ...QUERY, refetchInterval: ranged ? SLOW_REFRESH_MS : REFRESH_MS,
    meta: budget(ranged ? SLOW_REFRESH_MS : LIVE_REFRESH_MS) };
  const slowQuery = { ...QUERY, refetchInterval: SLOW_REFRESH_MS, meta: budget(SLOW_REFRESH_MS) };

  const production = useQuery({ queryKey: [...key, 'production', scope.cellNames, range.from], ...productionQuery,
    queryFn: ({ signal }) => fetchDashboardProductionEntries(today, ANNUAL_FILTER_DISABLED, { ...readOptions, signal }) });
  const goals = useQuery({ queryKey: [...key, 'goals', scope.cellNames, range.from], ...slowQuery,
    queryFn: ({ signal }) => fetchDashboardGoalContext(today, ANNUAL_FILTER_DISABLED, { ...readOptions, signal }) });
  const external = useQuery({ queryKey: [...key, 'external', scope.cellNames, range.from], ...slowQuery,
    queryFn: ({ signal }) => fetchDashboardExternalCompletionMetrics(today, ANNUAL_FILTER_DISABLED, { ...readOptions, dateRange: { from: range.from, to: range.to }, partitioned: true, signal }) });
  const summary = useQuery({ queryKey: [...key, 'summary'], ...QUERY, meta: budget(LIVE_REFRESH_MS), queryFn: ({ signal }) => fetchShiftCenterSummary({ signal }) });

  // A fila mantém no máximo duas leituras também nas renovações e invalidações.
  // O lote selecionado tem prioridade entre os pendentes, sem omitir os demais.
  const lotIds = useMemo(() => (can.lots ? (summary.data?.lots || []).map(lot => lot.batch_id).filter(Boolean) : []), [can.lots, summary.data]);
  const routeQueries = useQueries({ queries: lotIds.map(id => ({
    queryKey: [...key, 'route', id], queryFn: ({ signal }) => readRoute(id, signal, queuedSignal => fetchLotRouteMetrics(id, { signal: queuedSignal })),
    retry: false, retryOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false, staleTime: SLOW_REFRESH_MS,
    refetchInterval: query => (query.state.error ? false : SLOW_REFRESH_MS), meta: budget(SLOW_REFRESH_MS),
  })) });
  const routeStamp = routeQueries.map(query => query.dataUpdatedAt).join(',');
  // routeStamp resume as respostas: a lista de consultas muda de identidade a cada render.
  const routes = useMemo(() => Object.fromEntries(lotIds.map((id, index) => [id, routeQueries[index]?.data]).filter(([, data]) => data)), [lotIds, routeStamp]);
  const routeErrors = routeQueries.filter(query => query.isError).length;
  const orders = useQuery({ queryKey: [...key, 'orders', filters.lot], enabled: Boolean(filters.lot) && can.lots, ...QUERY, refetchInterval: false,
    staleTime: 2 * SLOW_REFRESH_MS, meta: budget(2 * SLOW_REFRESH_MS), queryFn: ({ signal }) => fetchLotOrders(filters.lot, { signal }) });

  const shifts = useMemo(() => [...new Set([...(goals.data?.goals || []), ...(goals.data?.machineGoals || [])].map(goal => String(goal.shift || '').trim()).filter(Boolean))].sort(), [goals.data]);
  // Hoje a Central abre no turno do relógio (quando ele tem meta e já começou); o usuário pode trocar.
  const shift = shiftChoice ?? (ranged || !goals.data ? 'all' : defaultShiftFor(shifts, now));
  const clock = useMemo(() => (ranged ? null : shiftClock(shift, { now, availableShifts: shifts })), [ranged, shift, now, shifts]);
  const analysisStatus = production.isError || goals.isError || external.isError || cellConfiguration.error ? 'error'
    : production.data && goals.data && external.data && cellConfiguration.data && cellConfiguration.isFetched ? 'ready' : 'loading';
  const analysis = useMemo(() => {
    const physical = (production.data || []).filter(entry => !isAuditedCompletionEntry(entry));
    return buildShiftCenterGoalAnalysis([...physical, ...(external.data?.entries || [])], goals.data || {}, {
      period: { from: range.from, to: range.to }, filters: { cell: 'all', shift }, validCells: cellNames,
      cells: configuredCells, displayCell: filters.cell, status: analysisStatus,
    });
  }, [production.data, external.data, goals.data, range, shift, cellNames, analysisStatus, configuredCells, filters.cell]);
  const readyCells = analysisStatus === 'ready' ? analysis.cells : EMPTY;
  // Bipagens e última leitura são de hoje; em intervalos maiores ficam fora das linhas.
  const fullBoard = useMemo(() => buildCellBoard(readyCells, ranged ? [] : summary.data?.collection), [readyCells, ranged, summary.data]);
  const board = useMemo(() => (filters.cell ? buildCellBoard(readyCells.filter(cell => sameName(cell.cell, filters.cell)), ranged ? [] : summary.data?.collection) : fullBoard),
    [filters.cell, readyCells, ranged, summary.data, fullBoard]);
  const rankedLots = useMemo(() => rankLots(summary.data?.lots), [summary.data]);
  const orderOptions = orders.data || EMPTY;
  const selectedOrder = orderOptions.find(order => order.id === filters.orderId) || null;
  // Pedido e busca filtram os alertas no servidor (o resumo não traz pedido nem cliente).
  // A busca espera a digitação parar; cada consulta usa somente seu próprio resultado.
  const [typedSearch, setTypedSearch] = useState('');
  useEffect(() => { const timer = setTimeout(() => setTypedSearch(filters.search), SEARCH_DELAY_MS); return () => clearTimeout(timer); }, [filters.search]);
  const alertSearch = alertServerSearch({ lots: rankedLots, order: selectedOrder, search: typedSearch });
  const alerts = useQuery({ queryKey: [...key, 'alerts', alertSearch], ...QUERY, meta: budget(REFRESH_MS), enabled: can.alerts,
    queryFn: ({ signal }) => fetchMesAlerts(supabase, signal, { resolved: false, ...(alertSearch && { search: alertSearch }) }) });
  const view = useMemo(() => applyShiftFilters({ lots: rankedLots, replacements: summary.data?.replacements, alerts: alerts.data || null },
    { lot: filters.lot, order: selectedOrder, cell: filters.cell, status: filters.status, search: filters.search }),
  [rankedLots, summary.data, alerts.data, filters, selectedOrder]);
  const lots = view.lots;
  const visibleLots = useMemo(() => [...lots.active, ...lots.done], [lots]);
  const route = useMemo(() => consolidateRoute({ lots: visibleLots, routes, orderId: selectedOrder?.id || '', cell: filters.cell }), [visibleLots, routes, selectedOrder, filters.cell]);
  const orderRows = useMemo(() => (filters.lot ? orderRouteRows(routes[filters.lot], orderOptions) : EMPTY), [filters.lot, routes, orderOptions]);
  const alertCauses = useMemo(() => (view.alerts ? groupAlertsByCause(view.alerts) : null), [view.alerts]);
  const alertTrend = useMemo(() => (view.alerts ? buildDailyTrend(view.alerts).slice(-Math.max(7, range.days)).map(day => day.count) : EMPTY), [view.alerts, range.days]);
  const trend = useMemo(() => buildProductionTrend(analysisStatus === 'ready' ? analysis.entries : EMPTY, { from: range.from, to: range.to, cell: filters.cell }),
    [analysis, analysisStatus, range, filters.cell]);
  // Células produtivas = as que têm meta ou produção hoje (ADM, almoxarifado etc. não entram na cobrança de bipagem).
  const productiveCells = useMemo(() => {
    const names = [...new Set(fullBoard.rows.map(row => row.cell))];
    return names.length ? names : cellNames;
  }, [fullBoard.rows, cellNames]);
  const health = useMemo(() => buildDataHealth({ summary: summary.data, board: fullBoard, cellNames: productiveCells, analysisStatus, missingTargets: analysis.missingTargets || 0 }),
    [summary.data, fullBoard, productiveCells, analysisStatus, analysis.missingTargets]);
  const replacements = view.replacements;
  const quality = summary.data?.quality;
  const refreshing = [production, goals, external, summary, alerts].some(query => query.isFetching);
  const updatedAt = Math.max(production.dataUpdatedAt || 0, summary.dataUpdatedAt || 0);

  // Atualizar renova as leituras do turno; o roteiro dos lotes segue o próprio orçamento de 5 min
  // (só o lote selecionado é relido), para não disparar uma consulta pesada por lote a cada clique.
  const refresh = () => {
    void cellConfiguration.refetch?.();
    queryClient.invalidateQueries({ queryKey: key, predicate: query => query.queryKey[4] !== 'route' });
    if (filters.lot) queryClient.invalidateQueries({ queryKey: [...key, 'route', filters.lot] });
  };
  const mainLoading = analysisStatus === 'loading';
  const partialExternal = board.rows.some(row => row.state === 'partial');
  // Qualquer link aberto daqui mantém os atalhos da central na página de destino.
  const rememberTrail = event => { if (event.target.closest?.('a[href]')) markShiftCenterTrail(userId); };

  const periodLabel = ranged ? `Últimos ${range.days} dias` : 'Hoje';
  const routeLoading = can.lots && (summary.isLoading || (route.missing > 0 && route.missing > routeErrors));
  const routeScope = selectedOrder ? `Pedido ${selectedOrder.order}` : view.selectedLot ? `Lote ${view.lotCode}` : route.loaded === 1 ? '1 lote aberto' : `${fmt(route.loaded)} lotes abertos`;
  const stageRows = route.stages.map(stage => ({ key: stage.code, name: stage.label, count: stage.progress ?? 0,
    detail: `${fmt(stage.completed)} de ${fmt(stage.required)} peças · faltam ${fmt(stage.pending)}${stage.replacement ? ` · ${fmt(stage.replacement)} aguardando reposição` : ''}` }));
  const statusRows = [
    { key: 'completed', name: 'Concluídas', count: route.totals.completed }, { key: 'pending', name: 'Pendentes', count: route.totals.pending },
    { key: 'replacement', name: 'Aguard. reposição', count: route.totals.replacement },
  ];
  const cellForStage = code => cellNames.find(name => stageCodeForCell(name) === code) || '';
  const toggleCell = name => { if (name) setFilter('cell', sameName(filters.cell, name) ? '' : name); };
  const activeFilters = Object.values(filters).filter(Boolean).length;

  // Mesma leitura do painel Máquinas agora (mesma chave): a lista de atenção não abre consulta nova.
  const machineSources = useQuery({ queryKey: [...key, 'machine-status'], queryFn: ({ signal }) => fetchShiftMachineStatusSources({ date: today, signal }),
    refetchInterval: 60_000, staleTime: 30_000, retry: false, refetchOnWindowFocus: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 60_000, recoveryStaleTimeMs: 60_000 } });
  const machineRows = useMemo(() => (machineSources.data ? buildMachineStatus({ ...machineSources.data, now: now.getTime(), cellNames: filters.cell ? [filters.cell] : cellNames }).rows : null),
    [machineSources.data, now, filters.cell, cellNames]);
  // Peças dos lotes abertos sem movimento há mais de 24 h (contagem + até 2.000 linhas mais antigas).
  const openLots = rankedLots.active;
  const stalledQuery = useQuery({ queryKey: [...key, 'stalled', openLots.map(lot => lot.batch_id).join(',')], enabled: can.lots && openLots.length > 0,
    ...QUERY, refetchInterval: SLOW_REFRESH_MS, staleTime: SLOW_REFRESH_MS, meta: budget(SLOW_REFRESH_MS),
    queryFn: ({ signal }) => fetchStalledPieces(openLots.map(lot => lot.batch_id), { signal }) });
  const stalled = stalledQuery.data ? summarizeStalledPieces(stalledQuery.data, openLots)
    : can.lots && !openLots.length && summary.data ? { total: 0, byStage: [], byLot: [] } : null;
  // Ritmo e projeção por célula no turno escolhido.
  const pace = analysisStatus === 'ready' ? buildCellPace(analysis.cells, clock) : EMPTY;
  const paceByKey = Object.fromEntries(pace.map(row => [row.key, row]));
  const visiblePace = filters.cell ? pace.filter(row => sameName(row.cell, filters.cell)) : pace;
  const attention = buildAttentionItems({
    pace: visiblePace, clock, stalled: can.lots ? stalled : null, replacements: can.replacements ? replacements : null,
    alerts: can.alerts ? alertCauses : null, machines: machineRows, routeHeaviest: can.lots ? route.heaviest : null, cellHref,
  });
  const unitsWithProjection = (analysis.displayUnits || []).map(row => ({ ...row, projection: clock?.projectable && row.target != null ? unitProjection(row, clock) : null }));
  // "Tudo em ordem" só depois de conferir todas as fontes; fonte com falha nunca vira ausência de problema.
  const attentionLoading = mainLoading || summary.isLoading || machineSources.isLoading
    || (can.alerts && alerts.isLoading) || (can.lots && openLots.length > 0 && stalledQuery.isLoading);
  const unchecked = [analysisStatus === 'error' && 'metas', summary.isError && 'lotes e reposições', machineSources.isError && 'máquinas',
    can.alerts && alerts.isError && 'alertas', can.lots && stalledQuery.isError && 'peças paradas'].filter(Boolean);
  const handoverReady = !attentionLoading;
  const handoverText = handoverReady ? buildHandoverText({ sectorName: scope.name, date: today, clock, units: unitsWithProjection, pace: visiblePace, attention,
    route: can.lots ? route : null, replacements: can.replacements ? replacements : null, alerts: can.alerts ? alertCauses : null, unchecked, generatedAt: now }) : '';
  // Capacidade abre já no recorte da Central: um dia só vira o dia do painel e um turno, o turno do painel.
  const coverageParams = new URLSearchParams({ from: range.from, to: range.to, sector: scope.id });
  for (const name of filters.cell ? [filters.cell] : cellNames) coverageParams.append('cell', name);
  if (shift !== 'all') coverageParams.append('shift', shift);
  const coverageSearch = coverageParams.toString();
  const panels = [
    { id: 'goals', title: 'Metas por unidade', node: <ShiftGoalCard units={analysis.displayUnits} loading={mainLoading} error={analysisStatus === 'error'} ranged={ranged} clock={clock} /> },
    ...(can.lots ? [{ id: 'routeKpi', title: 'Roteiro concluído', node: <MesKpi as={Link} to={view.selectedLot ? `/acompanhamento-lotes?generalLot=${encodeURIComponent(view.lotCode)}` : '/acompanhamento-lotes'} label="Roteiro concluído" icon={Factory} tone="blue" color={KPI_COLOR.blue}
        value={route.totals.progress == null ? (routeLoading ? '…' : '—') : `${fmt(route.totals.progress)}%`} sparkline={route.stages.map(stage => stage.progress ?? 0)} sparklineLabel="Andamento por etapa do roteiro (%)"
        helper={`${fmt(route.totals.completed)} de ${fmt(route.totals.required)} peças-etapa concluídas`}
        caption={route.heaviest ? `${routeScope} · maior pendência: ${route.heaviest.label}` : `${routeScope} · andamento por etapa`} /> }] : []),
    ...(can.replacements ? [{ id: 'replacementsKpi', title: 'Reposições abertas', node: <MesKpi as={Link} to={replacements?.delayed && !replacements.filtered ? '/reposicao?prazo=atrasadas' : '/reposicao'} label="Reposições abertas" icon={RotateCcw}
        tone={replacements?.unavailable ? 'blue' : replacements?.open ? 'rose' : 'green'} color={replacements?.unavailable ? KPI_COLOR.blue : replacements?.open ? KPI_COLOR.rose : KPI_COLOR.green}
        value={summary.isLoading ? '…' : replacements?.unavailable ? '—' : fmt(replacements?.open)}
        sparkline={(replacements?.by_cell || []).length > 1 ? replacements.by_cell.map(row => Number(row.open) || 0) : EMPTY} sparklineLabel="Reposições por célula de origem"
        caption={replacements?.unavailable ? 'Célula com lote ou pedido: total não disponível' : !replacements?.open ? 'Nada aguardando reposição neste recorte' : replacements.partial ? 'Recorte entre os pedidos mais antigos' : replacements.filtered ? 'Abertas com origem nesta célula'
          : `${fmt(replacements.delayed)} há mais de 24 h · mais antiga há ${ageLabel(replacements.oldest_at)}`} /> }] : []),
    ...(can.alerts ? [{ id: 'alertsKpi', title: 'Alertas ativos', node: <MesKpi as={Link} to="/alertas-mes/dashboard" label="Alertas ativos" icon={BellRing} tone="violet" color={KPI_COLOR.violet}
        value={alerts.isLoading ? '…' : alerts.isError ? '—' : fmt(alertCauses?.total)} sparkline={alertTrend} sparklineLabel="Alertas ativos por dia"
        caption={alertCauses ? `${fmt(alertCauses.critical)} altos/críticos · registros por dia` : 'Alertas indisponíveis'} /> }] : []),
    { id: 'routeStages', title: 'Roteiro produtivo por etapa', node: <section className="mes-chart-card" aria-label="Roteiro produtivo por etapa"><h2>Roteiro produtivo por etapa</h2>
        {!can.lots ? <p className="mes-chart-empty">Seu perfil não acompanha o roteiro dos lotes.</p> : route.cellOutsideRoute ? <p className="mes-chart-empty">{filters.cell} não é uma etapa do roteiro das peças.</p>
          : <MesRankedChart rows={stageRows} unit="%" max={100} valueName="Concluído" label="Filtrar pela etapa do roteiro" colorFor={row => stageColor(row.count)}
            onSelect={entry => toggleCell(cellForStage((entry?.payload || entry)?.key))}
            emptyText={routeLoading ? 'Consolidando o roteiro dos lotes…' : 'Nenhuma peça em roteiro neste recorte.'} />}
        {can.lots && route.totals.required > 0 && <ChartNote>{routeScope} · {statusRows.map(row => `${row.name}: ${fmt(row.count)}`).join(' · ')} (peças × etapas).</ChartNote>}
        {can.lots && (route.missing > 0 || routeErrors > 0) && <ChartNote>{routeErrors ? `${routeErrors} lote(s) sem roteiro confirmado; ` : ''}{fmt(route.loaded)} de {fmt(visibleLots.length)} lote(s) somados{routeLoading ? '…' : '.'}</ChartNote>}
      </section> },
    { id: 'attention', title: 'Atenção agora', node: <AttentionPanel items={attention} loading={attentionLoading} unchecked={unchecked} /> },
    { id: 'pace', title: 'Ritmo das células', node: <PaceChart pace={pace} clock={clock} loading={mainLoading} ranged={ranged} onSelect={toggleCell} /> },
    { id: 'stalled', title: 'Peças paradas', node: <StalledPanel stalled={stalled} loading={summary.isLoading || stalledQuery.isLoading} error={stalledQuery.isError} unavailable={!can.lots} /> },
    { id: 'handover', title: 'Passagem de turno', node: <HandoverPanel text={handoverText} ready={handoverReady} /> },
    { id: 'productionTrend', title: 'Evolução do realizado', node: <section className="mes-chart-card mes-trend-card" aria-label="Evolução do realizado"><h2>Evolução do realizado {trend.hourly ? 'por hora' : 'por dia'}</h2>
        {trend.series.length ? <MesTrendChart data={trend.data} series={trend.series} allowDecimals />
          : <p className="mes-chart-empty">{mainLoading ? 'Carregando produção…' : trend.hourly && trend.withoutHour ? 'As baixas de hoje não informam a hora. Use um período maior para ver a evolução por dia.' : 'Nenhum apontamento no período.'}</p>}
        {trend.series.length > 0 && trend.hourly && trend.withoutHour > 0 && <ChartNote>{fmt(trend.withoutHour)} baixa(s) sem hora ficam fora da curva.</ChartNote>}
      </section> },
    ...(can.lots && view.selectedLot ? [{ id: 'orders', title: 'Pedidos do lote', node: <OrdersPanel lotCode={view.lotCode} rows={orderRows} stages={ROUTE_STAGES.filter(stage => orderRows.some(row => row.stages[stage.code]))}
      loading={orders.isLoading || (!routes[filters.lot] && !routeQueries[lotIds.indexOf(filters.lot)]?.isError)} error={orders.isError || routeQueries[lotIds.indexOf(filters.lot)]?.isError}
      selectedId={filters.orderId} onSelect={id => setFilter('orderId', id)} /> }] : []),
    { id: 'machines', title: 'Máquinas agora', node: <ShiftMachineStatusPanel date={today} cellNames={filters.cell ? [filters.cell] : cellNames} queryKey={key} /> },
    { id: 'cellBoard', title: 'Detalhamento de metas por célula', node: <CellBoard board={board} loading={mainLoading} error={analysisStatus === 'error'} partialExternal={partialExternal} periodLabel={periodLabel} paceByKey={paceByKey} /> },
    ...(can.lots ? [{ id: 'lots', title: 'Lotes em produção', node: <LotsPanel lots={lots} loading={summary.isLoading} error={summary.isError} selectedId={filters.lot} onSelect={id => setFilter('lot', filters.lot === id ? '' : id)} /> }] : []),
    ...(can.replacements ? [{ id: 'replacements', title: 'Reposições por pedido', node: <ReplacementsPanel replacements={replacements} loading={summary.isLoading} error={summary.isError} /> }] : []),
    ...(can.alerts ? [{ id: 'alerts', title: 'Causas dos alertas', node: <AlertsPanel alerts={alertCauses} loading={alerts.isLoading} error={alerts.isError} quality={can.quality ? quality : null} /> }] : []),
    { id: 'health', title: 'Confiabilidade dos números', node: <DataHealthPanel items={health} loading={summary.isLoading} /> },
  ];

  return <div className="mes-reference mes-dashboard lf-shift-center mx-auto max-w-[1700px]" data-reference-page="shift-center" onClickCapture={rememberTrail}>
    <header className="mes-dashboard-header">
      <div className="min-w-0"><h1>Central do Turno</h1>
        <p className="lf-shift-subtitle">{scope.name || 'Setor'} · {today.split('-').reverse().join('/')}{updatedAt ? ` · Atualizado às ${timeLabel(new Date(updatedAt).toISOString())}` : ''}</p>
        <ShiftClockStrip clock={clock} live={!ranged} ranged={ranged} /></div>
      <div className="mes-primary-filters">
        <label className="mes-period-control"><span>Período</span><CalendarDays aria-hidden="true" />
          <select aria-label="Período" value={periodValue} onChange={event => setPeriodValue(event.target.value)}>
            <option value="today">Hoje</option><option value="7d">Últimos 7 dias</option><option value="14d">Últimos 14 dias</option></select></label>
        <label><span className="sr-only">Célula</span><select aria-label="Célula" value={filters.cell} onChange={event => setFilter('cell', event.target.value)}>
          <option value="">Todas as células</option>{cellNames.map(name => <option key={name} value={name}>{name}</option>)}</select></label>
        <label><span className="sr-only">Lote</span><select aria-label="Lote" value={filters.lot} disabled={!can.lots} onChange={event => setFilter('lot', event.target.value)}>
          <option value="">Todos os lotes</option>{[...rankedLots.active, ...rankedLots.done].map(lot => <option key={lot.batch_id} value={lot.batch_id}>Lote {lot.code}</option>)}</select></label>
        <DashboardLayoutSettings normalColumns={4} panels={panels} configuration={layout.configuration} onApply={layout.configure} disabled={!layout.ready} locked={layout.locked} saving={layout.saving} />
        <LayoutLockControl locked={layout.locked} standard={layout.standard} modified={layout.modified} disabled={!layout.ready} saving={layout.saving}
          onLockChange={layout.setLocked} onSaveStandard={layout.saveStandard} onRestoreStandard={layout.restoreStandard} />
        <Button variant="outline" onClick={refresh} disabled={refreshing} className="mes-refresh"><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} /> Atualizar</Button>
      </div>
    </header>
    {mainLoading && <p role="status" className="px-1 text-sm text-muted-foreground">Carregando produção e metas para {periodLabel.toLocaleLowerCase('pt-BR')}…</p>}
    <div className="mes-secondary-filters" aria-label="Filtros da Central do Turno">
      <label className="mes-search"><Search aria-hidden="true" /><span className="sr-only">Lote, pedido ou cliente</span>
        <input aria-label="Lote, pedido ou cliente" placeholder="Buscar por lote, pedido ou cliente…" value={filters.search} onChange={event => setFilter('search', event.target.value)} /></label>
      <label title={filters.lot ? undefined : 'Escolha um lote para filtrar por pedido.'}><span className="sr-only">Pedido</span>
        <select aria-label="Pedido" value={filters.orderId} disabled={!filters.lot || !orderOptions.length} onChange={event => setFilter('orderId', event.target.value)}>
          <option value="">{filters.lot ? orders.isLoading ? 'Carregando pedidos…' : 'Todos os pedidos' : 'Todos os pedidos (escolha um lote)'}</option>
          {orderOptions.map(order => <option key={order.id} value={order.id}>{order.order || order.lotCode}{order.customer ? ` · ${order.customer}` : ''}</option>)}</select></label>
      <label><span className="sr-only">Situação dos lotes</span><select aria-label="Situação dos lotes" value={filters.status} onChange={event => setFilter('status', event.target.value)}>
        <option value="">Todas as situações</option><option value="active">Em produção</option><option value="done">Produção concluída</option></select></label>
      <label><span className="sr-only">Turno</span><select aria-label="Turno da central" value={shift} onChange={event => setShift(event.target.value)}>
        <option value="all">Dia inteiro</option>{shifts.map(item => <option key={item} value={item}>{item}{!ranged && item === currentShiftName(now) ? ' (agora)' : ''}</option>)}</select></label>
      <button type="button" className="lf-shift-clear" disabled={!activeFilters} onClick={() => setFilters(EMPTY_FILTERS)}><FilterX aria-hidden="true" />Limpar filtros{activeFilters > 0 && <span aria-label={`${activeFilters} filtro(s) aplicado(s)`}>{activeFilters}</span>}</button>
    </div>

    <ShiftCenterShortcuts user={user} pathname="/central-turno" searchByPath={{ '/capacidade-turno': coverageSearch }} />

    <section aria-label="Indicadores do turno">
      <SortablePanels panels={panels} order={layout.order} sizes={layout.sizes} grid={layout.grid} layoutOptions={SHIFT_LAYOUT}
        editable={layout.ready} locked={layout.locked} onReorder={layout.reorder} onToggleHide={layout.toggleHidden} onToggleSize={layout.toggleSize}
        onCommitGrid={layout.commitGrid} onResetSize={layout.resetSize} />
    </section>
  </div>;
}

function NoAuthorizedSector() {
  return <div className="space-y-2 p-8" role="status"><h1 className="text-xl font-semibold">Nenhum setor autorizado</h1><p className="text-muted-foreground">Solicite ao administrador a autorização para visualizar os indicadores do seu setor.</p></div>;
}

function LegacyCellsContent(props) {
  const { activeCells } = useCells();
  return <ShiftCenterContent {...props} authorizedCells={activeCells} />;
}

function LegacyShiftControlCenter({ user }) {
  const { sectors = [], isLoading, error, refetch, accessEnforced, isAdmin: serverAdmin } = useSectors();
  const isAdmin = serverAdmin === true && user?.active !== false;
  const scope = useMemo(() => resolveDashboardSectorScope({ sectors, isAdmin, enforced: accessEnforced }), [sectors, isAdmin, accessEnforced]);
  if (isLoading) return <div className="p-8" role="status">Verificando acesso aos setores…</div>;
  if (error) return <div className="space-y-3 p-8" role="alert"><p>Não foi possível confirmar seu acesso aos setores.</p><Button variant="outline" onClick={() => refetch()}>Tentar novamente</Button></div>;
  if (!user || user.active === false || !scope.allowed) return <NoAuthorizedSector />;
  if (scope.cellNames === undefined) return <LegacyCellsContent key={`${user.id}:${scope.id}`} scope={scope} userId={user.id} user={user} />;
  return <ShiftCenterContent key={`${user.id}:${scope.id}`} scope={scope} userId={user.id} user={user} />;
}

export default function ShiftControlCenter() {
  const { user } = useAuth();
  const workspace = useSectorWorkspace();
  const context = workspace?.context;
  const scope = useMemo(() => {
    if (!user?.id || user.active === false || !context || context.active !== true
      || typeof context.id !== 'string' || !context.id || context.accountId !== user.id
      || !Array.isArray(context.cells) || context.cells.some(cell => !cell || typeof cell.name !== 'string')) return null;
    const cells = context.cells.filter(cell => cell.active !== false);
    return { id: context.id, name: context.name, generation: context.generation, cells,
      cellNames: [...new Set(cells.map(cell => cell.name.trim().replace(/\s+/g, ' ')).filter(Boolean))].sort() };
  }, [context, user?.id, user?.active]);
  // The workspace already confirmed this actor/sector on the server and owns
  // revalidation, revocation and cache isolation. Never fall back if it is present
  // but invalid; only standalone legacy screens use their separate access hook.
  if (!workspace) return <LegacyShiftControlCenter user={user} />;
  if (!scope) return <NoAuthorizedSector />;
  return <ShiftCenterContent key={`${user.id}:${scope.id}:${scope.generation}:${user.permission_version || ''}`} scope={scope} userId={user.id} user={user} />;
}
