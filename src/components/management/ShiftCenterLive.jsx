import { shownCellText } from '@/lib/cellNames';
import { useId, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  AlertTriangle, ArrowUpRight, BellRing, CalendarDays, Check, ClipboardCopy, ClipboardList, Clock3, Coffee, Factory, Hourglass, Info, Layers3,
  LayoutDashboard, MessageCircle, PackageCheck, Printer, RefreshCw, RotateCcw, Route, Siren, Target, Timer, TrendingDown, TrendingUp, Gauge, XCircle,
} from 'lucide-react';
import { ReferencePanel } from '@/components/design/ReferencePage';
import { MesStatusDonut } from '@/components/traceability/MesDashboardCharts';
import ChartGradientStops from '@/components/ui/ChartGradientStops';
import { formatHours } from '@/lib/shiftClock';
import HandoverShareDialog from '@/components/management/HandoverShareDialog';
import { LOT_STAGES, formatHandoverText } from '@/lib/shiftCenterAttention';
import { handoverPrintHtml } from '@/lib/shiftHandoverPrint';
import { FlowBar } from '@/components/production/LotFlowPanels';

const fmt = value => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const KIND_ICON = { pace: Gauge, machine: Siren, stalled: Hourglass, replacement: RotateCcw, alert: BellRing, route: Route, ready: PackageCheck };
const STAGE_COLORS = { cut: '#289df2', edge: '#a66af3', drill: '#19bf99', cnc: '#ff963d', joinery: '#ffd231', separation: '#8996a8', packaging: '#ff4562', other: '#aeb8c6' };

/** Faixa do relógio do turno: qual turno, quanto passou e quanto falta. */
export function ShiftClockStrip({ clock, live, ranged }) {
  if (ranged) return null;
  if (!clock) return <div className="lf-shift-clock" data-state="none"><Clock3 aria-hidden="true" /><span>Sem meta por turno hoje: a projeção do turno fica desligada.</span></div>;
  const percent = Math.round(clock.fraction * 100);
  const state = clock.ended ? 'ended' : clock.started ? 'running' : 'waiting';
  return <div className="lf-shift-clock" data-state={state} role="group" aria-label="Relógio do turno">
    <span className="lf-shift-clock-name"><Clock3 aria-hidden="true" /><strong>{clock.label}</strong><span>{clock.startLabel}–{clock.endLabel}</span></span>
    <span className="lf-shift-clock-bar" role="progressbar" aria-label="Tempo decorrido do turno" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
      <span style={{ width: `${percent}%` }} />
    </span>
    <span className="lf-shift-clock-text">
      {state === 'waiting' ? `Começa às ${clock.startLabel}`
        : state === 'ended' ? (clock.pause ? `Produção encerrada · ${clock.pause.label} até ${clock.pause.endLabel}` : 'Turno encerrado')
          : <><strong>{percent}%</strong> do tempo produtivo · faltam {formatHours(clock.remainingHours)} de produção</>}
    </span>
    {state === 'running' && clock.pause && <span className="lf-shift-clock-pause"><Coffee aria-hidden="true" />{clock.pause.label} até {clock.pause.endLabel}</span>}
    {live && <span className="lf-shift-live"><span aria-hidden="true" />Ao vivo</span>}
  </div>;
}

/** O que o líder precisa resolver agora, do mais grave ao menos grave. */
export function AttentionPanel({ items, loading, unchecked = [] }) {
  return <ReferencePanel title="Atenção agora" icon={AlertTriangle} aria-label="Atenção agora"
    description="Pendências do turno em ordem de gravidade, a partir de metas, máquinas, peças, reposições e alertas. Toque para resolver.">
    {!loading && unchecked.length > 0 && <p className="lf-shift-unchecked" role="alert"><AlertTriangle aria-hidden="true" />Não foi possível conferir agora: {unchecked.join(', ')}. Use Atualizar.</p>}
    {loading ? <p className="text-sm text-muted-foreground" role="status">Reunindo as pendências do turno…</p>
      : !items.length ? unchecked.length ? null : <p className="lf-shift-allclear"><Check aria-hidden="true" />Tudo em ordem: nenhuma célula abaixo do ritmo, máquina parada sem apontamento, peça parada, reposição atrasada ou alerta crítico.</p>
        : <ul className="lf-shift-attention">
          {items.map(item => {
            const Icon = KIND_ICON[item.kind] || AlertTriangle;
            return <li key={item.id} data-tone={item.tone} data-severity={item.severity}>
              <Link to={item.href}>
                <span className="lf-shift-attention-icon" aria-hidden="true"><Icon /></span>
                <span className="min-w-0"><strong>{item.title}</strong>{item.detail && <span>{item.detail}</span>}</span>
                <ArrowUpRight aria-hidden="true" className="lf-shift-attention-go" />
              </Link>
            </li>;
          })}
        </ul>}
  </ReferencePanel>;
}

function PaceTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return <div className="mes-chart-tooltip"><strong>{row.name}</strong>
    <p>Realizado: {fmt(row.produced)} de {fmt(row.target)} {row.unitLabel} ({fmt(row.done)}%)</p>
    {row.projection != null && <p>Projeção do turno: {fmt(row.projection)}%</p>}
    {row.neededRate != null && <p>Precisa de {fmt(row.neededRate)} {row.unitLabel}/h</p>}
  </div>;
}

/** Colunas por célula: realizado x projeção do turno, com a linha da meta (100%). */
export function PaceChart({ pace, clock, loading, ranged, onSelect }) {
  const id = `lf-pace-${useId().replace(/:/g, '')}`;
  const rows = pace.filter(row => row.target > 0).map(row => ({
    key: row.key, name: row.cell, unitLabel: row.unitLabel, produced: row.produced, target: row.target, neededRate: row.neededRate,
    done: Math.round(Math.min(150, row.produced / row.target * 100) * 10) / 10,
    projection: row.projectedAttainment == null ? null : Math.round(Math.min(150, row.projectedAttainment) * 10) / 10,
  }));
  const projecting = rows.some(row => row.projection != null);
  // Escala em passos de 25% até acima da meta, para a linha de 100% cair num valor redondo.
  const axisMax = Math.max(125, Math.ceil(Math.max(0, ...rows.flatMap(row => [row.done, row.projection ?? 0])) / 25) * 25);
  const axisTicks = Array.from({ length: axisMax / 25 + 1 }, (_, index) => index * 25);
  return <section className="mes-chart-card" aria-label="Ritmo das células"><h2>Ritmo das células {projecting ? '· realizado x projeção' : ''}</h2>
    {loading ? <p className="mes-chart-empty">Carregando produção e metas…</p>
      : !rows.length ? <p className="mes-chart-empty">Nenhuma célula com meta neste recorte.</p>
        : <>
          <div className="lf-shift-pace-chart"><ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} margin={{ top: 12, right: 6, bottom: 0, left: -22 }} barGap={6} barCategoryGap="30%" onClick={state => onSelect?.(state?.activeLabel)}>
              <defs>
                <ChartGradientStops id={`${id}-done`} color="#289df2" direction="vertical" />
                <ChartGradientStops id={`${id}-projection`} color="#a66af3" direction="vertical" />
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--mes-border)" vertical={false} />
              <XAxis dataKey="name" tickFormatter={shownCellText} axisLine={false} tickLine={false} interval={0} tick={{ fontSize: 9, fill: 'var(--mes-muted)' }} />
              <YAxis axisLine={false} tickLine={false} unit="%" domain={[0, axisMax]} ticks={axisTicks} tick={{ fontSize: 9, fill: 'var(--mes-muted)' }} />
              <Tooltip cursor={{ fill: 'var(--mes-hover)' }} content={<PaceTooltip />} />
              <ReferenceLine y={100} stroke="#19bf99" strokeDasharray="4 3" label={{ value: 'Meta 100%', position: 'insideBottomLeft', fontSize: 9, fill: '#12a37f' }} />
              <Bar dataKey="done" name="Realizado" fill={`url(#${id}-done)`} radius={[6, 6, 0, 0]} maxBarSize={22} cursor={onSelect ? 'pointer' : undefined} />
              {projecting && <Bar dataKey="projection" name="Projeção do turno" fill={`url(#${id}-projection)`} radius={[6, 6, 0, 0]} maxBarSize={22} cursor={onSelect ? 'pointer' : undefined} />}
              <Legend iconType="circle" iconSize={7} wrapperStyle={{ fontSize: 10 }}
                payload={[{ id: 'done', value: 'Realizado', type: 'circle', color: '#289df2' }, ...(projecting ? [{ id: 'projection', value: 'Projeção do turno', type: 'circle', color: '#a66af3' }] : [])]} />
            </BarChart>
          </ResponsiveContainer></div>
          <div className="mes-chart-keyboard-links" aria-label="Filtrar pela célula">{rows.map(row => <button type="button" key={row.key} onClick={() => onSelect?.(row.name)}>
            {row.name}: {fmt(row.done)}% realizado{row.projection != null ? `, projeção ${fmt(row.projection)}%` : ''}</button>)}</div>
          <p className="lf-shift-chart-note">{ranged ? 'Período maior que um dia: só o realizado, sem projeção.'
            : !clock ? 'Sem turno com meta hoje: só o realizado.'
              : projecting ? `Projeção = ritmo desde ${clock.startLabel} mantido até ${clock.endLabel}, só no tempo produtivo (sem refeição nem DS/DQ).` : clock.ended ? 'Turno encerrado: só o realizado.' : 'A projeção aparece após 30 min de turno.'}</p>
        </>}
  </section>;
}

/** Peças paradas há mais de 24 h nos lotes abertos: pizza por etapa e lotes mais afetados. */
export function StalledPanel({ stalled, loading, error, unavailable }) {
  const rows = (stalled?.byStage || []).map(stage => ({ key: stage.code, name: stage.label, count: stage.count }));
  return <ReferencePanel title="Peças paradas" icon={Hourglass} aria-label="Peças paradas"
    description="Peças dos lotes abertos sem nenhum movimento há mais de 24 h. Toque no lote para ver cada peça e a etapa na Integridade do lote.">
    {unavailable ? <p className="text-sm text-muted-foreground">Seu perfil não acompanha o andamento dos lotes.</p>
      : error ? <p role="alert" className="text-sm text-destructive">Não foi possível consultar as peças paradas. Use Atualizar.</p>
        : loading ? <p className="text-sm text-muted-foreground" role="status">Procurando peças sem movimento…</p>
          : !stalled?.total ? <p className="lf-shift-allclear"><Check aria-hidden="true" />Nenhuma peça parada há mais de 24 h nos lotes abertos.</p>
            : <div className="lf-shift-stalled">
              <MesStatusDonut rows={rows} colorOf={row => STAGE_COLORS[row.key] || STAGE_COLORS.other}
                centerValue={`${fmt(stalled.total)}${stalled.truncated ? '+' : ''}`} centerLabel="peças paradas" />
              <ul className="lf-shift-stalled-lots" aria-label="Lotes com peças paradas">
                {stalled.byLot.slice(0, 6).map(lot => <li key={lot.batchId}>
                  <Link to={`/integridade-lote?generalLot=${encodeURIComponent(lot.code)}&batchId=${encodeURIComponent(lot.batchId)}`}>
                    <Layers3 aria-hidden="true" /><span>Lote <strong>{lot.code}</strong></span>
                    <span className="lf-shift-stalled-count">{fmt(lot.count)} peça(s)</span><ArrowUpRight aria-hidden="true" />
                  </Link>
                </li>)}
              </ul>
              {stalled.truncated && <p className="lf-shift-chart-note">Mostrando as {fmt(stalled.byLot.reduce((sum, lot) => sum + lot.count, 0))} mais antigas de {fmt(stalled.total)}.</p>}
            </div>}
  </ReferencePanel>;
}

function printHtml(html) {
  const frame = Object.assign(document.createElement('iframe'), { title: 'Impressão da passagem de turno' });
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => frame.remove(), 1000); }, 100);
}

const pct = value => (value == null ? '—' : `${fmt(value)}%`);
const OVERVIEW_ICON = { onTrack: Gauge, route: Route, replacements: RotateCcw, alerts: BellRing };
const CELL_STATUS_ICON = { off_track: TrendingDown, at_risk: AlertTriangle, missed: XCircle };

/** Título de bloco da passagem: ícone tingido + nome em negrito (div com papel de título para não virar alça de arrastar o painel). */
function HandoverSection({ icon: Icon, tone = 'blue', title, count, children }) {
  return <section className="lf-handover-section" data-tone={tone} aria-label={title}>
    <div className="lf-handover-title" role="heading" aria-level={3}>
      <span className="lf-handover-title-icon" aria-hidden="true"><Icon /></span>{title}
      {count != null && <span className="lf-handover-count">{count}</span>}
    </div>
    {children}
  </section>;
}

/** Corpo visual da passagem de turno: mesmos dados do texto enviado, organizados para bater o olho. */
export function HandoverSummary({ summary }) {
  const { shift, overview, goals, cells, pending, lots, unchecked } = summary;
  const worstPending = pending.some(item => item.tone === 'rose') ? 'rose' : pending.length ? 'amber' : 'green';
  return <div className="lf-handover" role="group" aria-label="Resumo da passagem de turno">
    <div className="lf-handover-meta">
      <span><Factory aria-hidden="true" /><strong>{summary.sectorName}</strong></span>
      <span><CalendarDays aria-hidden="true" />{summary.day}</span>
      {shift && <span><Clock3 aria-hidden="true" /><strong>{shift.label}</strong>{shift.startLabel}–{shift.endLabel}</span>}
      {shift && <span data-tone={shift.ended ? 'slate' : 'blue'}><Hourglass aria-hidden="true" />{shift.ended ? 'Turno encerrado' : <>Faltam <strong>{shift.remaining}</strong> de produção</>}</span>}
      <span><RefreshCw aria-hidden="true" />Gerado às {summary.generatedAt}</span>
    </div>
    {unchecked.length > 0 && <p className="lf-shift-unchecked" role="alert"><AlertTriangle aria-hidden="true" />Não conferido agora: {unchecked.join(', ')}. Confira antes de assumir.</p>}
    {summary.allClear && <p className="lf-shift-allclear"><Check aria-hidden="true" />Nenhuma pendência identificada pela Central.</p>}

    {overview.length > 0 && <HandoverSection icon={LayoutDashboard} title="Situação geral">
      <div className="lf-handover-kpis">
        {overview.map(item => {
          const Icon = OVERVIEW_ICON[item.key] || Gauge;
          const value = item.key === 'onTrack' ? <>{fmt(item.value)}<small> de {fmt(item.of)}</small></> : item.key === 'route' ? pct(item.percent) : fmt(item.value);
          return <div className="lf-handover-kpi" data-tone={item.tone} key={item.key}>
            <span className="lf-handover-kpi-icon" aria-hidden="true"><Icon /></span>
            <div className="min-w-0"><span className="lf-handover-kpi-label">{item.label}</span><strong>{value}</strong>{item.detail && <small>{item.detail}</small>}</div>
            {item.percent != null && <FlowBar value={item.percent} tone={item.tone} label={`${item.label}: ${pct(item.percent)}`} />}
          </div>;
        })}
      </div>
    </HandoverSection>}

    {goals.length > 0 && <HandoverSection icon={Target} tone="green" title={summary.goalsTitle}>
      <ul className="lf-handover-bars">
        {goals.map(row => <li key={row.key} data-tone={row.tone}>
          <div className="lf-handover-bar-head"><strong>{row.label}</strong><span>{fmt(row.produced)} de {fmt(row.target)}</span><b className="lf-handover-pct">{pct(row.attainment)}</b></div>
          {row.attainment != null ? <FlowBar value={row.attainment} tone={row.tone} label={`${row.label}: ${pct(row.attainment)} da meta`} />
            : <small className="lf-handover-note"><Info aria-hidden="true" />Atingimento ainda não calculado.</small>}
          {row.totalStage && <small className="lf-handover-note"><Info aria-hidden="true" />Última etapa: {row.totalStage}. As etapas anteriores não somam.</small>}
          {row.projection != null && <small className="lf-handover-note"><TrendingUp aria-hidden="true" />Projeção do turno: <b>{pct(row.projection)}</b></small>}
        </li>)}
      </ul>
    </HandoverSection>}

    {cells.length > 0 && <HandoverSection icon={Gauge} tone="rose" title="Células que precisam de atenção" count={cells.length}>
      <ul className="lf-handover-bars">
        {cells.map(row => {
          const Icon = CELL_STATUS_ICON[row.status] || AlertTriangle;
          return <li key={row.key} data-tone={row.tone}>
            <div className="lf-handover-bar-head"><strong>{row.cell}</strong><span className="lf-handover-pill"><Icon aria-hidden="true" />{row.statusLabel}</span><b className="lf-handover-pct">{pct(row.percent)}</b></div>
            <FlowBar value={row.percent} tone={row.tone} label={`${row.cell}: ${pct(row.percent)} da meta`} />
            <small className="lf-handover-note"><Gauge aria-hidden="true" /><span>{fmt(row.produced)} de {fmt(row.target)} {row.unitLabel}
              {row.neededRate != null && <> · precisa de <b>{fmt(row.neededRate)} {row.unitLabel}/h</b></>}</span></small>
          </li>;
        })}
      </ul>
    </HandoverSection>}

    {pending.length > 0 && <HandoverSection icon={ClipboardList} tone={worstPending} title="Pendências" count={pending.length}>
      <ul className="lf-shift-attention lf-handover-pending">
        {pending.map(item => {
          const Icon = KIND_ICON[item.kind] || AlertTriangle;
          const body = <>
            <span className="lf-shift-attention-icon" aria-hidden="true"><Icon /></span>
            <span className="min-w-0"><strong>{item.title}</strong>{item.detail && <span>{item.detail}</span>}</span>
            {item.href && <ArrowUpRight aria-hidden="true" className="lf-shift-attention-go" />}
          </>;
          return <li key={item.id} data-tone={item.tone} data-severity={item.severity}>{item.href ? <Link to={item.href}>{body}</Link> : <div>{body}</div>}</li>;
        })}
      </ul>
    </HandoverSection>}

    {lots.length > 0 && <HandoverSection icon={Layers3} tone="violet" title="Lotes abertos" count={lots.length}>
      <ul className="lf-handover-lots">
        {lots.map(lot => <li key={lot.id}>
          <div className="lf-handover-lot-head"><Layers3 aria-hidden="true" /><strong>Lote {lot.code}</strong>
            {lot.replacementPieces > 0 && <span className="lf-handover-pill" data-tone="amber"><RotateCcw aria-hidden="true" />{fmt(lot.replacementPieces)} pç em reposição</span>}</div>
          <p className="lf-handover-lot-hero"><b>{pct(lot.released.percent)}</b>pronto para separar · {fmt(lot.released.pieces)} de {fmt(lot.pieces)} pç</p>
          {LOT_STAGES.map(([key, label, tone]) => {
            const value = key === 'released' ? lot.released.percent : lot[key];
            return <div className="lf-handover-stage" key={key}><span>{label}</span><b>{pct(value)}</b><FlowBar value={value} tone={tone} label={`Lote ${lot.code} · ${label}: ${pct(value)}`} /></div>;
          })}
        </li>)}
      </ul>
    </HandoverSection>}
  </div>;
}

/** Resumo automático para quem assume o próximo turno: metas, células críticas e pendências. */
export function HandoverPanel({ summary, ready }) {
  const [copied, setCopied] = useState(false);
  const text = useMemo(() => (summary ? formatHandoverText(summary) : ''), [summary]);
  // A página se atualiza sozinha; o envio guarda o resumo do momento do toque.
  const [sharing, setSharing] = useState(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  const show = ready && summary;
  return <ReferencePanel title="Passagem de turno" icon={Timer} aria-label="Passagem de turno"
    description="Resumo gerado pela Central com as metas, as células que precisam de atenção e as pendências abertas. Copie, envie ou imprima para quem assume."
    actions={show ? <div className="flex flex-wrap gap-1.5">
      <button type="button" className="lf-shift-handover-action" onClick={copy}>{copied ? <Check aria-hidden="true" /> : <ClipboardCopy aria-hidden="true" />}{copied ? 'Copiado' : 'Copiar'}</button>
      <button type="button" className="lf-shift-handover-action" data-tone="whatsapp" aria-haspopup="dialog" onClick={() => setSharing(summary)}><MessageCircle aria-hidden="true" />WhatsApp</button>
      <button type="button" className="lf-shift-handover-action" onClick={() => printHtml(handoverPrintHtml(summary))}><Printer aria-hidden="true" />Imprimir</button>
    </div> : null}>
    {show ? <HandoverSummary summary={summary} />
      : <p className="text-sm text-muted-foreground" role="status">Montando o resumo do turno…</p>}
    {sharing && <HandoverShareDialog summary={sharing} onClose={() => setSharing(null)} />}
  </ReferencePanel>;
}
