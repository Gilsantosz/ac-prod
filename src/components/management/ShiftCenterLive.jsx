import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  AlertTriangle, ArrowUpRight, BellRing, Check, ClipboardCopy, Clock3, Hourglass, Layers3, MessageCircle,
  Printer, RotateCcw, Route, Siren, Timer, Gauge,
} from 'lucide-react';
import { ReferencePanel } from '@/components/design/ReferencePage';
import { MesStatusDonut } from '@/components/traceability/MesDashboardCharts';
import ChartGradientStops from '@/components/ui/ChartGradientStops';
import { formatHours } from '@/lib/shiftClock';

const fmt = value => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const KIND_ICON = { pace: Gauge, machine: Siren, stalled: Hourglass, replacement: RotateCcw, alert: BellRing, route: Route };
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
      {state === 'waiting' ? `Começa às ${clock.startLabel}` : state === 'ended' ? 'Turno encerrado' : <><strong>{percent}%</strong> do turno · faltam {formatHours(clock.remainingHours)}</>}
    </span>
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
              <XAxis dataKey="name" axisLine={false} tickLine={false} interval={0} tick={{ fontSize: 9, fill: 'var(--mes-muted)' }} />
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
              : projecting ? `Projeção = ritmo desde ${clock.startLabel} mantido até ${clock.endLabel}.` : clock.ended ? 'Turno encerrado: só o realizado.' : 'A projeção aparece após 30 min de turno.'}</p>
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

function printText(title, text) {
  const frame = Object.assign(document.createElement('iframe'), { title: 'Impressão da passagem de turno' });
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const escaped = text.replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);
  doc.open();
  doc.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>${title}</title><style>body{font:13px/1.5 system-ui,sans-serif;margin:24px;color:#111}pre{white-space:pre-wrap;font:inherit}</style></head><body><pre>${escaped}</pre></body></html>`);
  doc.close();
  setTimeout(() => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => frame.remove(), 1000); }, 100);
}

/** Resumo automático para quem assume o próximo turno: metas, células críticas e pendências. */
export function HandoverPanel({ text, ready }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); }
  };
  return <ReferencePanel title="Passagem de turno" icon={Timer} aria-label="Passagem de turno"
    description="Resumo gerado pela Central com as metas, as células que precisam de atenção e as pendências abertas. Copie, envie ou imprima para quem assume."
    actions={ready ? <div className="flex flex-wrap gap-1.5">
      <button type="button" className="lf-shift-handover-action" onClick={copy}>{copied ? <Check aria-hidden="true" /> : <ClipboardCopy aria-hidden="true" />}{copied ? 'Copiado' : 'Copiar'}</button>
      <a className="lf-shift-handover-action" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer"><MessageCircle aria-hidden="true" />WhatsApp</a>
      <button type="button" className="lf-shift-handover-action" onClick={() => printText('Passagem de turno', text)}><Printer aria-hidden="true" />Imprimir</button>
    </div> : null}>
    {ready ? <pre className="lf-shift-handover" tabIndex={0} aria-label="Texto da passagem de turno">{text}</pre>
      : <p className="text-sm text-muted-foreground" role="status">Montando o resumo do turno…</p>}
  </ReferencePanel>;
}

