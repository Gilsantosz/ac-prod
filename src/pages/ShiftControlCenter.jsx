import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity, ArrowUpRight, BellRing, CheckCircle2, ClipboardCheck, Factory, Gauge, Layers3, Package, Radar, RefreshCw, RotateCcw,
  ScanLine, ShieldCheck, Target, UsersRound, XCircle,
} from 'lucide-react';
import VisualIcon from '@/components/ui/VisualIcon';
import { Button } from '@/components/ui/button';
import { ReferenceMetric, ReferencePage, ReferencePageHeader, ReferencePanel } from '@/components/design/ReferencePage';
import { useAuth } from '@/lib/AuthContext';
import { useSectors } from '@/hooks/useSectors';
import { useCells } from '@/hooks/useCells';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { resolveDashboardSectorScope } from '@/lib/dashboardSectorScope';
import { canUserViewRoute } from '@/config/appRoutes';
import { supabase } from '@/lib/supabaseClient';
import { ANNUAL_FILTER_DISABLED } from '@/lib/dashboardPeriod';
import { fetchDashboardGoalContext, fetchDashboardProductionEntries } from '@/lib/dashboardData';
import { fetchDashboardExternalCompletionMetrics } from '@/lib/dashboardExternalCompletion';
import { buildDashboardGoalAnalysis } from '@/lib/dashboardGoalAnalysis';
import { isAuditedCompletionEntry } from '@/lib/productionMetrics';
import { fetchMesAlerts } from '@/lib/mesAlertsDashboard';
import { canShowOperationalLotProgress } from '@/components/dashboard/GeneralLotProgressPanel';
import {
  ageLabel, buildCellBoard, buildDataHealth, fetchShiftCenterSummary, groupAlertsByCause, isOlderThan, rankLots,
} from '@/lib/shiftCenter';
import ShiftCenterShortcuts from '@/components/management/ShiftCenterShortcuts';
import { markShiftCenterTrail } from '@/lib/shiftCenterNavigation';
import '@/styles/reference-pages.css';
import '@/styles/shift-center.css';

const REFRESH_MS = 60_000;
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

/** Cartão de indicador que leva à fonte do número. */
function MetricLink({ to, ...metric }) {
  const card = <ReferenceMetric {...metric}>{to && <span className="lf-shift-card-hint" aria-hidden="true">Abrir <ArrowUpRight className="h-3 w-3" /></span>}</ReferenceMetric>;
  return to ? <Link to={to} className="lf-shift-card">{card}</Link> : card;
}

const cellHref = cell => `/?cell=${encodeURIComponent(cell)}`;

function CellBoard({ board, loading, error, partialExternal }) {
  return <ReferencePanel title="Meta x realizado por célula" icon={Target}
    description="Hoje, na mesma base do painel de produtividade. Peças, metros e chapas não são somados. Toque na célula para abrir o painel dela."
    actions={<PanelLink to="/">Painéis</PanelLink>}>
    <PanelState loading={loading} error={error} empty={!board.rows.length && 'Nenhuma meta ou produção registrada hoje neste setor.'}>
      <ul className="space-y-2.5" aria-label="Células do turno">
        {board.rows.map(row => {
          const tone = row.state === 'confirmed' ? toneFor(row.attainment) : 'slate';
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
                {row.state === 'confirmed' ? (row.gap ? `Faltam ${fmt(row.gap)} ${row.unitLabel} para a meta do dia.` : <><Inline icon={CheckCircle2} />Meta do dia alcançada.</>)
                  : row.state === 'partial' ? 'Parcial: inclui baixas confirmadas sem turno ou meta incompatível; o percentual fica suspenso.'
                    : row.state === 'no_production' ? 'Meta prevista sem apontamento até agora.' : 'Produção sem meta cadastrada nesta unidade.'}
                {row.readings > 0 && <> · <Inline icon={ScanLine} />{fmt(row.readings)} bipagens, última às {timeLabel(row.lastReadingAt)}</>}
              </p>
            </Link>
          </li>;
        })}
      </ul>
      {partialExternal && <p className="mt-3 text-[11px] text-muted-foreground">Baixas confirmadas por arquivo oficial contam no volume, mas não informam operador, turno nem parada.</p>}
    </PanelState>
  </ReferencePanel>;
}

function LotsPanel({ lots, loading, error }) {
  const rows = [...lots.active, ...lots.done].slice(0, 8);
  return <ReferencePanel title="Lotes em produção" icon={Layers3}
    description="Mais adiantados primeiro: são os próximos a liberar pedidos para a separação. Toque no lote para o acompanhamento."
    actions={<PanelLink to="/acompanhamento-lotes">Acompanhamento</PanelLink>}>
    <PanelState loading={loading} error={error} empty={!rows.length && 'Nenhum lote em produção neste setor.'}>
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
    <PanelState loading={loading} error={error} empty={replacements && !replacements.open && 'Nenhuma reposição aberta.'}>
      {replacements && <>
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

function AlertsPanel({ alerts, loading, error }) {
  const max = Math.max(1, ...((alerts?.causes || []).map(cause => cause.count)));
  return <ReferencePanel title="Alertas por causa" icon={BellRing}
    description="Alertas ativos agrupados pelo motivo. Resolva a causa, não cada aviso."
    actions={<PanelLink to="/alertas-mes/dashboard">Painel de alertas</PanelLink>}>
    <PanelState loading={loading} error={error} empty={alerts && !alerts.causes.length && 'Nenhum alerta ativo.'}>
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

function ShiftCenterContent({ scope, userId, user }) {
  const queryClient = useQueryClient();
  const today = todayInSaoPaulo();
  const [shift, setShift] = useState('all');
  const { activeCells: authorizedCells } = useCells();
  const cellNames = useMemo(() => (scope.cellNames === undefined ? (authorizedCells || []).map(cell => cell.name) : scope.cellNames)
    .map(name => String(name).trim().replace(/\s+/g, ' ')).filter(Boolean), [scope.cellNames, authorizedCells]);
  const period = useMemo(() => ({ mode: 'range', valid: true, from: today, to: today }), [today]);
  const readOptions = { cellNames: scope.cellNames, period };
  const key = ['shift-center', userId, scope.id, today];
  const can = {
    lots: canShowOperationalLotProgress(user), replacements: canUserViewRoute(user, '/reposicao'),
    alerts: canUserViewRoute(user, '/alertas-mes'), quality: canUserViewRoute(user, '/qualidade'),
  };

  const production = useQuery({ queryKey: [...key, 'production', scope.cellNames], ...QUERY,
    queryFn: ({ signal }) => fetchDashboardProductionEntries(today, ANNUAL_FILTER_DISABLED, { ...readOptions, signal }) });
  const goals = useQuery({ queryKey: [...key, 'goals', scope.cellNames], ...QUERY, refetchInterval: 5 * REFRESH_MS,
    queryFn: ({ signal }) => fetchDashboardGoalContext(today, ANNUAL_FILTER_DISABLED, { ...readOptions, signal }) });
  const external = useQuery({ queryKey: [...key, 'external', scope.cellNames], ...QUERY, refetchInterval: 5 * REFRESH_MS,
    queryFn: ({ signal }) => fetchDashboardExternalCompletionMetrics(today, ANNUAL_FILTER_DISABLED, { ...readOptions, dateRange: { from: today, to: today }, partitioned: true, signal }) });
  const summary = useQuery({ queryKey: [...key, 'summary'], ...QUERY, queryFn: ({ signal }) => fetchShiftCenterSummary({ signal }) });
  const alerts = useQuery({ queryKey: [...key, 'alerts'], ...QUERY, enabled: can.alerts,
    queryFn: ({ signal }) => fetchMesAlerts(supabase, signal, { resolved: false }) });

  const shifts = useMemo(() => [...new Set((goals.data?.goals || []).map(goal => String(goal.shift || '').trim()).filter(Boolean))].sort(), [goals.data]);
  const analysisStatus = production.isError || goals.isError || external.isError ? 'error'
    : production.data && goals.data && external.data ? 'ready' : 'loading';
  const analysis = useMemo(() => {
    const physical = (production.data || []).filter(entry => !isAuditedCompletionEntry(entry));
    return buildDashboardGoalAnalysis([...physical, ...(external.data?.entries || [])], goals.data?.goals || [], {
      period: { from: today, to: today }, filters: { cell: 'all', shift }, validCells: cellNames,
      calendar: goals.data?.calendar || [], status: analysisStatus, includeInsights: false,
    });
  }, [production.data, external.data, goals.data, today, shift, cellNames, analysisStatus]);
  const board = useMemo(() => buildCellBoard(analysisStatus === 'ready' ? analysis.cells : [], summary.data?.collection), [analysis, analysisStatus, summary.data]);
  const lots = useMemo(() => rankLots(summary.data?.lots), [summary.data]);
  const alertCauses = useMemo(() => (alerts.data ? groupAlertsByCause(alerts.data) : null), [alerts.data]);
  // Células produtivas = as que têm meta ou produção hoje (ADM, almoxarifado etc. não entram na cobrança de bipagem).
  const productiveCells = useMemo(() => {
    const names = [...new Set(board.rows.map(row => row.cell))];
    return names.length ? names : cellNames;
  }, [board.rows, cellNames]);
  const health = useMemo(() => buildDataHealth({ summary: summary.data, board, cellNames: productiveCells, analysisStatus, missingTargets: analysis.missingTargets || 0 }),
    [summary.data, board, productiveCells, analysisStatus, analysis.missingTargets]);
  const replacements = summary.data?.replacements;
  const quality = summary.data?.quality;
  const refreshing = [production, goals, external, summary, alerts].some(query => query.isFetching);
  const updatedAt = Math.max(production.dataUpdatedAt || 0, summary.dataUpdatedAt || 0);

  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  const mainLoading = analysisStatus === 'loading';
  const partialExternal = board.rows.some(row => row.state === 'partial');
  // Qualquer link aberto daqui mantém os atalhos da central na página de destino.
  const rememberTrail = event => { if (event.target.closest?.('a[href]')) markShiftCenterTrail(userId); };

  return <ReferencePage className="lf-shift-center" data-reference-page="shift-center" onClickCapture={rememberTrail}>
    <ReferencePageHeader eyebrow="Gestão" title="Central do Turno" icon={Radar}
      description={`${scope.name || 'Setor'} · ${today.split('-').reverse().join('/')} · meta, lotes, problemas e confiabilidade dos dados em uma tela. Atualiza a cada minuto.`}
      filters={<label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">Turno
        <select aria-label="Turno da central" value={shift} onChange={event => setShift(event.target.value)}
          className="h-9 rounded-lg border border-input bg-background px-3 text-xs font-semibold text-foreground">
          <option value="all">Dia inteiro</option>{shifts.map(item => <option key={item} value={item}>{item}</option>)}
        </select></label>}
      actions={<>
        <span className="text-[11px] text-muted-foreground">{updatedAt ? `Atualizado às ${timeLabel(new Date(updatedAt).toISOString())}` : ''}</span>
        <Button variant="outline" size="sm" onClick={refresh} disabled={refreshing} className="gap-2"><RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />Atualizar</Button>
      </>} />

    <ShiftCenterShortcuts user={user} pathname="/central-turno" />

    <div className="lf-reference-metrics" aria-label="Indicadores do turno">
      <MetricLink to="/" label="Meta do dia" icon={Gauge} tone={toneFor(board.attainment)}
        value={mainLoading ? '…' : board.attainment == null ? '—' : `${fmt(board.attainment)}%`}
        caption={board.comparable ? `${board.onTarget} de ${board.comparable} células na meta` : 'Sem célula com meta e produção comparáveis'} />
      <MetricLink to={board.bottleneck ? cellHref(board.bottleneck.cell) : '/'} label="Gargalo agora" icon={Activity} tone={board.bottleneck ? 'rose' : 'green'}
        value={mainLoading ? '…' : board.bottleneck?.cell || 'Nenhum'}
        caption={board.bottleneck ? `${fmt(board.bottleneck.attainment)}% · faltam ${fmt(board.bottleneck.gap)} ${board.bottleneck.unitLabel}` : 'Nenhuma célula comparável abaixo da meta'} />
      {can.lots && <MetricLink to="/acompanhamento-lotes" label="Lotes em produção" icon={Factory} tone="blue"
        value={summary.isLoading ? '…' : fmt(lots.total)} caption={lots.average == null ? 'Sem lotes abertos' : `Andamento médio ${fmt(lots.average)}% · ${lots.done.length} com produção concluída`} />}
      {can.replacements && <MetricLink to={replacements?.delayed ? '/reposicao?prazo=atrasadas' : '/reposicao'} label="Reposições abertas" icon={RotateCcw}
        tone={replacements?.delayed ? 'rose' : replacements?.open ? 'amber' : 'green'} value={summary.isLoading ? '…' : fmt(replacements?.open)}
        caption={replacements?.open ? `${fmt(replacements.delayed)} há mais de 24 h · mais antiga há ${ageLabel(replacements.oldest_at)}` : 'Nada aguardando reposição'} />}
      {can.alerts && <MetricLink to="/alertas-mes/dashboard" label="Alertas ativos" icon={BellRing}
        tone={alertCauses?.critical ? 'rose' : alertCauses?.total ? 'amber' : 'green'} value={alerts.isLoading ? '…' : alerts.isError ? '—' : fmt(alertCauses?.total)}
        caption={alertCauses ? `${fmt(alertCauses.critical)} altos/críticos em ${alertCauses.causes.length} causa(s)` : 'Alertas indisponíveis'} />}
      {can.quality && <MetricLink to="/qualidade/nao-conformidades" label="Não conformidades" icon={ClipboardCheck}
        tone={quality?.critical || quality?.overdue ? 'rose' : quality?.open ? 'amber' : 'green'} value={summary.isLoading ? '…' : fmt(quality?.open)}
        caption={quality?.open ? `${fmt(quality.critical)} graves · ${fmt(quality.overdue)} com prazo vencido` : 'Nenhuma NC aberta'} />}
    </div>

    <div className="lf-reference-columns">
      <CellBoard board={board} loading={mainLoading} error={analysisStatus === 'error'} partialExternal={partialExternal} />
      {can.lots ? <LotsPanel lots={lots} loading={summary.isLoading} error={summary.isError} /> : <span />}
      {can.replacements && <ReplacementsPanel replacements={replacements} loading={summary.isLoading} error={summary.isError} />}
      {can.alerts && <AlertsPanel alerts={alertCauses} loading={alerts.isLoading} error={alerts.isError} />}
    </div>

    <DataHealthPanel items={health} loading={summary.isLoading} />
  </ReferencePage>;
}

export default function ShiftControlCenter() {
  const { user } = useAuth();
  const { sectors = [], isLoading, error, refetch, accessEnforced, isAdmin: serverAdmin } = useSectors();
  const workspace = useSectorWorkspace();
  const isAdmin = serverAdmin === true && user?.active !== false;
  const scope = useMemo(() => resolveDashboardSectorScope({ sectors, selectedId: workspace?.context?.id, isAdmin, enforced: accessEnforced }),
    [sectors, workspace?.context?.id, isAdmin, accessEnforced]);
  if (isLoading) return <div className="p-8" role="status">Verificando acesso aos setores…</div>;
  if (error) return <div className="space-y-3 p-8" role="alert"><p>Não foi possível confirmar seu acesso aos setores.</p><Button variant="outline" onClick={() => refetch()}>Tentar novamente</Button></div>;
  if (!user || !scope.allowed) return <div className="space-y-2 p-8" role="status"><h1 className="text-xl font-semibold">Nenhum setor autorizado</h1><p className="text-muted-foreground">Solicite ao administrador a autorização para visualizar os indicadores do seu setor.</p></div>;
  return <ShiftCenterContent key={`${user.id}:${scope.id}`} scope={scope} userId={user.id} user={user} />;
}
