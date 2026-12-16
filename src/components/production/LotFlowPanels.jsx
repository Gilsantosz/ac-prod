import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, ArrowUpRight, Boxes, CircleCheck, CirclePause, Clock3, Cpu, Drill, Hammer, Hourglass, Layers3, LayoutGrid,
  ListChecks, OctagonAlert, Package, RotateCcw, Ruler, Scissors, Target,
} from 'lucide-react';
import { ROUTE_STAGES } from '@/lib/shiftCenter';
import { LOT_STATUS_LABEL, ORDER_STATE, PRODUCTION_STAGE_CODES, STAGE_SUSPENDED_REASON, stageStatus } from '@/lib/lotFlow';
import '@/styles/lot-flow.css';

const fmt = (value, digits = 0) => (value == null || !Number.isFinite(Number(value)) ? '—'
  : Number(value).toLocaleString('pt-BR', { maximumFractionDigits: digits }));
const pct = value => (value == null ? '—' : `${fmt(value, 1)}%`);
const time = value => (Number.isFinite(Date.parse(value || '')) ? new Date(value).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }) : '—');
const ageOf = (iso, now = Date.now()) => {
  const start = Date.parse(iso || '');
  if (!Number.isFinite(start)) return '';
  const days = Math.floor((now - start) / 86_400_000);
  if (days <= 0) return `hoje às ${time(iso)}`;
  return `há ${days} d`;
};
export const STAGE_ICON = { cut: Scissors, edge: Ruler, drill: Drill, cnc: Cpu, joinery: Hammer, separation: ListChecks, packaging: Package };
const PILL_ICON = { crit: OctagonAlert, warn: AlertTriangle, good: CircleCheck, info: Layers3, go: ArrowUpRight };
const TONE_COLOR = { blue: '#289df2', green: '#1dc89b', amber: '#f5a524', rose: '#ff4562', violet: '#9146f4', slate: '#8996a8' };

export function FlowIcon({ icon: Icon, tone = 'blue', size }) {
  return <span className="lf-flow-icon" data-size={size} style={{ '--flow-icon': TONE_COLOR[tone] || TONE_COLOR.blue }} aria-hidden="true"><Icon /></span>;
}

export function FlowPill({ tone = 'none', children }) {
  const Icon = PILL_ICON[tone];
  return <span className="lf-flow-pill" data-tone={tone}>{Icon && <Icon aria-hidden="true" />}{children}</span>;
}

/** Barra em degradê no padrão das barras da Central do Turno. */
export function FlowBar({ value, tone = 'blue', label }) {
  const width = Math.max(0, Math.min(100, Number(value) || 0));
  return <span className="lf-flow-bar" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(width)}>
    <span data-tone={tone} style={{ width: `${width}%` }} />
  </span>;
}
const progressTone = value => (value >= 100 ? 'green' : value >= 60 ? 'blue' : value >= 30 ? 'amber' : 'rose');

function FlowRow({ label, value, pieces, tone }) {
  return <div className="lf-flow-row">
    <span>{label}</span><span className="lf-flow-row-pieces">{pieces == null ? '—' : `${fmt(pieces)} pç`}</span><strong>{pct(value)}</strong>
    <FlowBar value={value} tone={tone} label={`${label}: ${pct(value)}`} />
  </div>;
}

function Note({ tone = 'none', children }) {
  return <p className="lf-flow-note" data-tone={tone}><i aria-hidden="true" /><span>{children}</span></p>;
}

/** Card de um lote: quanto foi produzido, quanto está pronto para separar, separado e embalado. */
export function LotFlowCard({ lot, selected = false, onSelect, tv = false }) {
  const [statusTone, statusLabel] = LOT_STATUS_LABEL[lot.status] || LOT_STATUS_LABEL.production;
  const tone = !lot.started ? 'violet' : (lot.released.percent ?? 0) >= 60 ? 'green' : 'blue';
  const body = <>
    <FlowIcon icon={Layers3} tone={tone} size={tv ? 'tv' : undefined} />
    <div className="lf-flow-card-head">
      <div className="lf-flow-title-row"><h3>Lote {lot.code}</h3><FlowPill tone={statusTone}>{statusLabel}</FlowPill></div>
      <p className="lf-flow-caption">{lot.orderCount ? `${fmt(lot.orderCount)} pedidos` : `${fmt(lot.customers)} clientes`} · {fmt(lot.pieces)} peças · aberto {ageOf(lot.createdAt)}</p>
      <p className="lf-flow-hero">{pct(lot.released.percent)}<small>pronto para separar</small></p>
    </div>
    <div className="lf-flow-rows">
      <FlowRow label="Produção (etapas)" value={lot.production.percent} pieces={lot.production.completed} tone="blue" />
      <FlowRow label="Pronto para separar" value={lot.released.percent} pieces={lot.loaded ? lot.released.pieces : null} tone="blue" />
      <FlowRow label="Separado" value={lot.separated?.percent ?? null} pieces={lot.separated?.pieces ?? null} tone="violet" />
      <FlowRow label="Embalado" value={lot.packed?.percent ?? null} pieces={lot.packed?.pieces ?? null} tone="green" />
    </div>
    <div className="lf-flow-notes">
      {lot.active.length ? <Note tone="good"><b>Agora em:</b> {lot.active.join(', ')}</Note>
        : <Note>{lot.started ? 'Sem bipagem nos últimos 30 min' : 'Aguardando o início do roteiro'}</Note>}
      {lot.heaviest && lot.started && <Note tone="info"><b>Maior pendência:</b> {lot.heaviest.label} · {fmt(lot.heaviest.pending)} pç</Note>}
      {lot.replacement.pieces > 0 && <Note tone="warn"><b>{fmt(lot.replacement.pieces)} pç em reposição</b> · {lot.replacement.orders} pedido(s) travado(s)</Note>}
      {lot.stalled > 0 && <Note tone="crit"><b>{fmt(lot.stalled)} pç paradas +24 h</b></Note>}
    </div>
  </>;
  if (tv || !onSelect) return <article className="lf-flow-card lf-flow-lot" data-tv={tv || undefined} data-lot-card={lot.code}>{body}</article>;
  return <button type="button" className="lf-flow-card lf-flow-lot" data-lot-card={lot.code} aria-pressed={selected} onClick={() => onSelect(lot.id)}
    aria-label={`Lote ${lot.code}: ${pct(lot.released.percent)} pronto para separar. Abrir roteiro e pedidos.`}>{body}</button>;
}

/** Faixa fixa do topo: um card por lote aberto, do mais antigo para o mais novo. */
export function LotFlowStrip({ flows = [], selectedId, onSelect, loading, error, unavailable, updatedAt, routeNote }) {
  return <section className="lf-flow-section" aria-labelledby="lf-flow-lots-title">
    <div className="lf-flow-section-head">
      <h2 id="lf-flow-lots-title"><Layers3 aria-hidden="true" />Lotes em produção</h2>
      <p>{unavailable ? 'Seu perfil não acompanha o andamento dos lotes.' : error ? 'Não foi possível consultar os lotes. Use Atualizar.'
        : `Toque no lote para ver o roteiro e os pedidos${updatedAt ? ` · lotes atualizados às ${time(new Date(updatedAt).toISOString())}` : ''}${routeNote ? ` · ${routeNote}` : ''}`}</p>
    </div>
    {!unavailable && !error && (loading && !flows.length ? <p className="lf-flow-empty" role="status">Consultando os lotes abertos…</p>
      : !flows.length ? <p className="lf-flow-empty">Nenhum lote aberto em produção neste setor.</p>
        : <div className="lf-flow-lots" role="list">{flows.map(lot => <div role="listitem" key={lot.id}><LotFlowCard lot={lot} selected={lot.id === selectedId} onSelect={onSelect} /></div>)}</div>)}
  </section>;
}

function SummaryItem({ icon, tone, label, value, unit, caption }) {
  return <div className="lf-flow-card lf-flow-summary-item">
    <FlowIcon icon={icon} tone={tone} size="sm" />
    <div><p className="lf-flow-summary-label">{label}</p><p className="lf-flow-summary-value">{value}{unit && <small>{unit}</small>}</p><p className="lf-flow-caption">{caption}</p></div>
  </div>;
}

/** Resumo do turno: os mesmos números no Painel, na Central e no Modo TV. */
export function ShiftSummaryStrip({ summary, clock, lotsAvailable = true, closed = false }) {
  const on = summary.onTrack;
  // Dia encerrado: não há ritmo nem projeção, só meta atingida ou não.
  const caption = closed ? (on ? 'dia encerrado' : 'sem meta comparável no dia')
    : on ? `projeção até ${clock?.endLabel || 'o fim do turno'}` : clock?.projectable === false ? 'projeção após 30 min de turno' : 'sem meta comparável agora';
  return <section className="lf-flow-summary" aria-label={closed ? 'Resumo do dia' : 'Resumo do turno'}>
    <SummaryItem icon={Target} tone={!on ? 'blue' : on.value === on.of ? 'green' : on.value / on.of >= 0.6 ? 'amber' : 'rose'} label={closed ? 'Etapas com meta atingida' : 'Etapas no ritmo'}
      value={on ? fmt(on.value) : '—'} unit={on ? `de ${on.of}` : ''} caption={caption} />
    {lotsAvailable && <SummaryItem icon={ListChecks} tone="blue" label="Pedidos prontos para separar" value={fmt(summary.ready.orders)} caption={`${fmt(summary.ready.pieces)} peças a separar`} />}
    {lotsAvailable && <SummaryItem icon={RotateCcw} tone={summary.replacement.pieces ? 'rose' : 'green'} label="Aguardando reposição" value={fmt(summary.replacement.pieces)} unit="pç"
      caption={`${fmt(summary.replacement.orders)} pedido(s) travado(s)`} />}
    {lotsAvailable && <SummaryItem icon={Hourglass} tone={summary.stalled?.pieces ? 'violet' : 'green'} label="Peças paradas +24 h"
      value={summary.stalled ? `${fmt(summary.stalled.pieces)}${summary.stalled.truncated ? '+' : ''}` : '—'} unit={summary.stalled ? 'pç' : ''} caption="sem movimento há mais de 1 dia" />}
    <SummaryItem icon={CirclePause} tone="amber" label="Paradas registradas" value={summary.downtime ? fmt(summary.downtime.minutes) : '—'} unit={summary.downtime ? 'min' : ''}
      caption={summary.downtime ? `${fmt(summary.downtime.occurrences)} registro(s) ${closed ? 'no dia' : 'hoje'}` : closed ? 'sem parada registrada no dia' : 'aguardando o resumo do turno'} />
  </section>;
}

/** Etapas do roteiro de um lote (peças concluídas sobre as que passam pela etapa). */
export function LotRouteSteps({ lot, tv = false }) {
  return <div className="lf-flow-route" data-tv={tv || undefined}>{lot.stages.map(stage => {
    const Icon = STAGE_ICON[stage.code] || Layers3;
    if (!stage.required) return <div key={stage.code} className="lf-flow-step" data-empty="true"><h4><Icon aria-hidden="true" />{stage.label}</h4><p className="lf-flow-caption">Não se aplica</p></div>;
    return <div key={stage.code} className="lf-flow-step">
      <h4><Icon aria-hidden="true" />{stage.label}</h4>
      <p className="lf-flow-step-value">{pct(stage.progress)}</p>
      <FlowBar value={stage.progress} tone={progressTone(stage.progress)} label={`${stage.label}: ${pct(stage.progress)}`} />
      <p className="lf-flow-caption"><b>{fmt(stage.completed)} de {fmt(stage.required)} pç</b></p>
      <p className="lf-flow-caption">{stage.pending > 0 ? `faltam ${fmt(stage.pending)} pç` : 'concluída'}{stage.replacement > 0 ? ` · ${fmt(stage.replacement)} em reposição` : ''}</p>
    </div>;
  })}</div>;
}

const STATE_COLOR = { good: '#1dc89b', info: '#289df2', go: '#2867e8', warn: '#f5a524', none: '#c9d3df' };

/** Roteiro e pedidos do lote escolhido. */
export function LotRoutePanel({ lot, id = 'roteiro-lote' }) {
  if (!lot) return null;
  return <section className="lf-flow-card lf-flow-panel" id={id} aria-labelledby={`${id}-title`}>
    <div className="lf-flow-panel-head">
      <h2 id={`${id}-title`}><Layers3 aria-hidden="true" />Roteiro do lote {lot.code}</h2>
      <Link className="lf-flow-link" to={`/acompanhamento-lotes?generalLot=${encodeURIComponent(lot.code)}`}>Acompanhamento<ArrowUpRight aria-hidden="true" /></Link>
    </div>
    <p className="lf-flow-desc">Peças de cada etapa já concluídas sobre as peças que passam por ela. Pedido pronto para separar = todas as etapas produtivas das suas peças concluídas e nenhuma peça em reposição.</p>
    {!lot.loaded ? <p className="lf-flow-empty" role="status">Consultando o roteiro deste lote…</p> : <>
      <LotRouteSteps lot={lot} />
      <h3 className="lf-flow-subtitle">Pedidos do lote {lot.code}</h3>
      {!lot.orders.length ? <p className="lf-flow-empty">Nenhum pedido com roteiro neste lote.</p>
        : <div className="lf-flow-table-scroll" tabIndex={0} role="region" aria-label={`Pedidos do lote ${lot.code}; deslize para ver todas as colunas`}>
          <table className="lf-flow-table"><thead><tr><th>Pedido</th><th>Cliente</th><th className="is-num">Peças</th><th>Produção (etapas)</th><th className="is-num">Separado</th><th className="is-num">Embalado</th><th>Situação</th></tr></thead>
            <tbody>{lot.orders.map(order => {
              const state = ORDER_STATE[order.state];
              return <tr key={order.id} style={{ '--flow-row': STATE_COLOR[state.tone] }}>
                <td><strong>{order.order || '—'}</strong></td><td>{order.customer || 'Não informado'}</td><td className="is-num">{fmt(order.pieces)}</td>
                <td><span className="lf-flow-cell-bar"><FlowBar value={order.production.percent} tone="blue" label={`Produção do pedido ${order.order}`} /><span>{pct(order.production.percent)}</span></span></td>
                <td className="is-num">{order.separated ? pct(order.separated.percent) : '—'}</td><td className="is-num">{order.packed ? pct(order.packed.percent) : '—'}</td>
                <td><FlowPill tone={state.tone}>{state.label}{order.replacement ? ` · ${fmt(order.replacement)} pç` : ''}</FlowPill></td>
              </tr>;
            })}</tbody></table>
        </div>}
    </>}
  </section>;
}

function Spark({ hourly = [] }) {
  if (!hourly.length) return null;
  const max = Math.max(1, ...hourly.map(row => row.value));
  return <div className="lf-flow-spark" aria-hidden="true">{hourly.map((row, index) => <i key={row.hour} data-current={index === hourly.length - 1 || undefined} style={{ height: `${Math.max(6, (row.value / max) * 100)}%` }} title={`${row.hour}h: ${fmt(row.value, 1)}`} />)}</div>;
}

/** Card de produção do dia de uma célula/etapa, na unidade dela. */
export function StageCard({ card, selected = false, onSelect, unitMode = 'native', tv = false }) {
  const [tone, label, color] = stageStatus(card);
  const Icon = STAGE_ICON[card.stageCode] || Boxes;
  const asPieces = unitMode === 'pieces' && card.unit !== 'pieces';
  // Como o card anterior: baixa ainda sem medição em metros/chapas aparece como "A medir", não como zero.
  const toMeasure = !asPieces && card.measurementPending > 0 && !(card.produced > 0);
  // Baixa sem turno sem meta comparável continua sinalizada, como no card anterior.
  const note = card.reason || (card.unassignedShiftCount > 0 ? 'unassigned' : null);
  const value = asPieces ? card.pieces : card.produced;
  const unit = asPieces ? 'pç' : card.unitLabel;
  const alt = card.unit === 'pieces' ? '' : asPieces ? `= ${fmt(card.produced, 1)} ${card.unitLabel}` : card.pieces ? `= ${fmt(card.pieces)} peças` : '';
  const lotMax = Math.max(1, ...card.byLot.map(lot => lot.value));
  const pace = card.pace;
  const body = <>
    <FlowIcon icon={Icon} tone={color} size={tv ? 'tv' : undefined} />
    <div className="lf-flow-card-head">
      <div className="lf-flow-title-row"><h3>{card.cell}</h3><FlowPill tone={tone}>{label}</FlowPill></div>
      <p className="lf-flow-caption">{card.nowLot ? `Agora: lote ${card.nowLot}` : 'Sem bipagem de lote nos últimos 30 min'}</p>
      <p className="lf-flow-hero">{toMeasure ? <span data-stage-value data-unavailable>A medir</span>
        : <><span data-stage-value>{fmt(value, card.unit === 'pieces' || asPieces ? 0 : 1)}</span><small>{unit}</small></>}</p>
      <p className="lf-flow-caption">{alt ? `${alt} · ` : ''}{!(card.target > 0) ? 'sem meta cadastrada nesta unidade'
        : card.share != null ? `${pct(card.share)} da meta de ${fmt(card.target, 1)} ${card.unitLabel}` : `meta de ${fmt(card.target, 1)} ${card.unitLabel}`}</p>
      {note && <p className="lf-flow-caption lf-flow-warn" data-stage-reason={note}>{STAGE_SUSPENDED_REASON[note]}</p>}
    </div>
    {card.target > 0 && card.share != null && <div className="lf-flow-full"><FlowBar value={card.share} tone={color === 'violet' ? 'blue' : color} label={`${card.cell}: ${pct(card.share)} da meta`} /></div>}
    <dl className="lf-flow-kv">
      <dt>Projeção do turno</dt><dd>{pace.projected != null ? <b>{fmt(pace.projected, card.unit === 'pieces' ? 0 : 1)} {card.unitLabel} · {pct(pace.projectedAttainment)}</b> : '—'}</dd>
      <dt>Ritmo atual</dt><dd>{pace.currentRate != null ? `${fmt(pace.currentRate, 1)} ${card.unitLabel}/h` : '—'}</dd>
      <dt>Precisa de</dt><dd>{pace.neededRate != null ? `${fmt(pace.neededRate, 1)} ${card.unitLabel}/h` : '—'}</dd>
    </dl>
    {!tv && <Spark hourly={card.hourly} />}
    {!tv && card.byLot.length > 0 && <div className="lf-flow-bylot" aria-label={`Produção de hoje de ${card.cell} por lote`}>{card.byLot.slice(0, 4).map(lot => <div key={lot.id || 'none'}>
      <span>{lot.code}</span><FlowBar value={(lot.value / lotMax) * 100} tone="blue" label={`Lote ${lot.code}`} /><span>{fmt(lot.value, card.unit === 'pieces' ? 0 : 1)} {card.unitLabel}</span></div>)}</div>}
  </>;
  if (tv || !onSelect) return <article className="lf-flow-card lf-flow-stage" data-tv={tv || undefined} data-stage-card={card.cell} data-unit={card.unit}>{body}</article>;
  return <button type="button" className="lf-flow-card lf-flow-stage" aria-pressed={selected} onClick={() => onSelect(card.key)} data-stage-card={card.cell} data-unit={card.unit}>{body}</button>;
}

export function StageProductionGrid({ cards = [], selected, onSelect, unitMode, loading, error, title = 'Produção do dia por etapa' }) {
  return <section className="lf-flow-section" aria-labelledby="lf-flow-stages-title">
    <div className="lf-flow-section-head">
      <h2 id="lf-flow-stages-title"><Target aria-hidden="true" />{title}</h2>
      <p>Cada etapa na sua unidade: Corte em chapas, Bordo em metros lineares, as demais em peças. Unidades não são somadas.</p>
    </div>
    {error ? <p className="lf-flow-empty" role="status">Não foi possível confirmar produção e metas. Use Atualizar.</p>
      : loading && !cards.length ? <p className="lf-flow-empty" role="status">Carregando produção e metas…</p>
        : !cards.length ? <p className="lf-flow-empty">Nenhuma meta ou produção registrada neste recorte.</p>
          : <div className="lf-flow-stages">{cards.map(card => <StageCard key={card.key} card={card} selected={card.key === selected} onSelect={onSelect} unitMode={unitMode} />)}</div>}
  </section>;
}

/** Matriz lotes × etapas: onde cada lote está no roteiro. */
export function LotStageMatrix({ flows = [], selectedId, onSelect, highlightStage }) {
  const columns = ROUTE_STAGES.filter(stage => PRODUCTION_STAGE_CODES.includes(stage.code));
  const cell = (value, caption) => {
    if (value == null) return <td className="lf-flow-mx-cell" data-empty="true">—</td>;
    const q = Math.round(Math.max(0, Math.min(100, value)));
    return <td className="lf-flow-mx-cell" data-strong={q >= 80 || undefined} style={{ '--q': `${q}%`, '--q2': `${Math.round(q * 0.85)}%` }}><b>{pct(value)}</b><span>{caption}</span></td>;
  };
  return <section className="lf-flow-matrix-wrap" aria-label="Lotes por etapa">
    <p className="lf-flow-desc">Onde cada lote está no roteiro, em peças. Quanto mais forte o azul, mais perto do fim. Toque no lote para abrir o roteiro dele.</p>
    {!flows.length ? <p className="lf-flow-empty">Nenhum lote aberto.</p>
      : <div className="lf-flow-table-scroll" tabIndex={0} role="region" aria-label="Matriz de lotes por etapa; deslize para ver todas as colunas">
        <table className="lf-flow-matrix"><thead><tr><th>Lote</th>{columns.map(stage => <th key={stage.code} data-selected={stage.code === highlightStage || undefined}>{stage.label}</th>)}<th>Pronto p/ separar</th><th>Separado</th><th>Embalado</th></tr></thead>
          <tbody>{flows.map(lot => <tr key={lot.id} data-selected={lot.id === selectedId || undefined}>
            <td>{onSelect ? <button type="button" onClick={() => onSelect(lot.id)}>Lote {lot.code}</button> : <strong>Lote {lot.code}</strong>}</td>
            {columns.map(column => { const stage = lot.stages.find(item => item.code === column.code); return <Fragment key={column.code}>{lot.loaded && stage?.required
              ? cell(stage.progress, `${fmt(stage.completed)}/${fmt(stage.required)} pç`) : <td className="lf-flow-mx-cell" data-empty="true">{lot.loaded ? '—' : '…'}</td>}</Fragment>; })}
            {lot.loaded ? <>{cell(lot.released.percent, `${fmt(lot.released.pieces)} pç`)}{cell(lot.separated?.percent ?? null, lot.separated ? `${fmt(lot.separated.pieces)} pç` : '')}{cell(lot.packed?.percent ?? null, lot.packed ? `${fmt(lot.packed.pieces)} pç` : '')}</>
              : <><td className="lf-flow-mx-cell" data-empty="true">…</td><td className="lf-flow-mx-cell" data-empty="true">…</td><td className="lf-flow-mx-cell" data-empty="true">…</td></>}
          </tr>)}</tbody></table>
      </div>}
  </section>;
}

/** Atingimento por etapa nos últimos dias (vermelho < 85%, amarelo 85–99%). */
export function StageHistoryTable({ rows = [], dates = [], todayDate, todayProjection = new Map() }) {
  const label = date => (date === todayDate ? 'hoje' : new Date(`${date}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', timeZone: 'UTC' }).replace('.', ''));
  const chronic = rows.map(row => ({ row, count: row.days.filter(day => day.date !== todayDate && day.attainment != null && day.attainment < 100).length }))
    .sort((a, b) => b.count - a.count)[0];
  return <section aria-label="Atingimento por etapa nos últimos dias">
    {chronic?.count > 0 && <p className="lf-flow-desc">{chronic.row.cell} ficou abaixo da meta em {chronic.count} dos {dates.filter(date => date !== todayDate).length} dias anteriores.</p>}
    {!rows.length ? <p className="lf-flow-empty">Sem metas comparáveis nos últimos dias.</p>
      : <div className="lf-flow-table-scroll" tabIndex={0} role="region" aria-label="Tabela de atingimento por etapa; deslize para ver todas as colunas">
        <table className="lf-flow-table lf-flow-days"><thead><tr><th>Etapa</th>{dates.map(date => <th key={date} className="is-num">{label(date)}{date === todayDate && todayProjection.size ? '*' : ''}</th>)}</tr></thead>
          <tbody>{rows.map(row => <tr key={row.key}><td><strong>{row.cell}</strong> <span className="lf-flow-caption">{row.unitLabel}</span></td>
            {row.days.map(day => { const value = day.date === todayDate && todayProjection.has(row.key) ? todayProjection.get(row.key) : day.attainment;
              return <td key={day.date} className="is-num" data-level={value == null ? undefined : value < 85 ? 'low' : value < 100 ? 'mid' : undefined}>{value == null ? '—' : `${fmt(value)}%`}</td>; })}</tr>)}</tbody></table>
      </div>}
    <p className="lf-flow-caption lf-flow-foot">{todayProjection.size ? '* hoje = projeção até o fim do turno. ' : ''}Vermelho: abaixo de 85% da meta; amarelo: de 85% a 99%.</p>
  </section>;
}

/** Central: pedidos com todas as peças prontas e os que estão perto disso. */
export function SeparationQueuePanel({ queue, loading }) {
  return <section className="lf-flow-card lf-flow-panel" aria-labelledby="lf-flow-separation-title">
    <div className="lf-flow-panel-head"><h2 id="lf-flow-separation-title"><ListChecks aria-hidden="true" />Pedidos para separar</h2>
      <Link className="lf-flow-link" to="/integridade-lote?separacao=1">Integridade do lote<ArrowUpRight aria-hidden="true" /></Link></div>
    <p className="lf-flow-desc">Pedidos com todas as peças prontas, do lote mais antigo para o mais novo.</p>
    {loading ? <p className="lf-flow-empty" role="status">Consultando os pedidos dos lotes…</p>
      : !queue.ready.length ? <p className="lf-flow-empty">Nenhum pedido completo esperando a separação agora.</p>
        : <div className="lf-flow-table-scroll" tabIndex={0} role="region" aria-label="Pedidos prontos para separar">
          <table className="lf-flow-table"><thead><tr><th>Pedido</th><th>Lote</th><th>Cliente</th><th className="is-num">Peças</th><th>Situação</th></tr></thead>
            <tbody>{queue.ready.map(({ lot, order }) => { const state = ORDER_STATE[order.state]; return <tr key={order.id} style={{ '--flow-row': STATE_COLOR[state.tone] }}>
              <td><strong>{order.order || '—'}</strong></td><td>{lot.code}</td><td>{order.customer || 'Não informado'}</td><td className="is-num">{fmt(order.pieces)}</td>
              <td><FlowPill tone={state.tone}>{state.label}{order.state === 'separating' && order.separated ? ` ${pct(order.separated.percent)}` : ''}</FlowPill></td></tr>; })}</tbody></table>
        </div>}
    {!loading && queue.near.length > 0 && <>
      <h3 className="lf-flow-subtitle">Quase prontos</h3>
      <ul className="lf-flow-list">{queue.near.slice(0, 8).map(({ lot, order }) => <li key={order.id}><span><strong>{order.order || '—'}</strong> · lote {lot.code} · {order.customer || 'cliente não informado'}</span>
        <span className="lf-flow-caption">{order.replacement ? `falta(m) ${fmt(order.replacement)} pç em reposição` : `faltam ${fmt(order.missing)} pç em produção`}</span></li>)}</ul>
    </>}
  </section>;
}

/** Central: reposições, peças paradas e alertas num bloco só. */
export function BlocksPanel({ replacements, stalled, alerts, now = Date.now(), canReplacements = true, canLots = true, canAlerts = true }) {
  const age = iso => { const start = Date.parse(iso || ''); if (!Number.isFinite(start)) return null; return (now - start) / 3_600_000; };
  const ageLabel = hours => (hours == null ? '' : hours >= 24 ? `há ${Math.floor(hours / 24)} d ${Math.floor(hours % 24)} h` : hours >= 1 ? `há ${Math.floor(hours)} h` : `há ${Math.round(hours * 60)} min`);
  return <section className="lf-flow-section" aria-labelledby="lf-flow-blocks-title">
    <div className="lf-flow-section-head"><h2 id="lf-flow-blocks-title"><OctagonAlert aria-hidden="true" />Bloqueios</h2><p>Reposições, peças paradas e alertas em um só lugar.</p></div>
    <div className="lf-flow-blocks">
      {canReplacements && <div className="lf-flow-card lf-flow-panel"><div className="lf-flow-panel-head"><h3><RotateCcw aria-hidden="true" />Reposições abertas</h3><Link className="lf-flow-link" to="/reposicao?prazo=atrasadas">Atrasadas<ArrowUpRight aria-hidden="true" /></Link></div>
        {!replacements ? <p className="lf-flow-empty" role="status">Carregando…</p> : !(replacements.by_lot || []).length ? <p className="lf-flow-empty">Nenhuma reposição aberta neste recorte.</p>
          : <ul className="lf-flow-list">{replacements.by_lot.map(row => { const hours = age(row.oldest_at); return <li key={`${row.general_lot_code}-${row.lot_code}-${row.order_number}`}>
            <Link to={`/reposicao?busca=${encodeURIComponent(row.order_number || row.lot_code || '')}`}><strong>{row.order_number || row.lot_code || '—'}</strong>{row.general_lot_code ? ` · lote ${row.general_lot_code}` : ''}<br /><span className="lf-flow-caption">{row.customer_name || ''}</span></Link>
            <span className="lf-flow-list-end">{fmt(row.open)} peça(s)<br /><FlowPill tone={hours != null && hours > 24 ? 'crit' : 'warn'}>{ageLabel(hours)}</FlowPill></span></li>; })}</ul>}
      </div>}
      {canLots && <div className="lf-flow-card lf-flow-panel"><div className="lf-flow-panel-head"><h3><Hourglass aria-hidden="true" />Peças paradas há mais de 24 h</h3></div>
        {!stalled ? <p className="lf-flow-empty" role="status">Procurando peças sem movimento…</p> : !stalled.total ? <p className="lf-flow-empty">Nenhuma peça parada há mais de 24 h nos lotes abertos.</p>
          : <ul className="lf-flow-list">{stalled.byLot.slice(0, 6).map(lot => <li key={lot.batchId}>
            <Link to={`/integridade-lote?generalLot=${encodeURIComponent(lot.code)}&batchId=${encodeURIComponent(lot.batchId)}`}>Lote <strong>{lot.code}</strong></Link>
            <strong>{fmt(lot.count)} pç</strong></li>)}
            {stalled.byStage[0] && <li><span className="lf-flow-caption">Etapa com mais paradas: {stalled.byStage[0].label} ({fmt(stalled.byStage[0].count)})</span></li>}</ul>}
      </div>}
      {canAlerts && <div className="lf-flow-card lf-flow-panel"><div className="lf-flow-panel-head"><h3><AlertTriangle aria-hidden="true" />Alertas ativos por causa</h3><Link className="lf-flow-link" to="/alertas-mes/dashboard">Painel de alertas<ArrowUpRight aria-hidden="true" /></Link></div>
        {!alerts ? <p className="lf-flow-empty" role="status">Carregando…</p> : !alerts.causes.length ? <p className="lf-flow-empty">Nenhum alerta ativo neste recorte.</p>
          : <ul className="lf-flow-list">{alerts.causes.slice(0, 6).map(cause => <li key={cause.kind}><span>{cause.label}{cause.lots.length ? <><br /><span className="lf-flow-caption">Lotes {cause.lots.slice(0, 4).join(', ')}{cause.lots.length > 4 ? '…' : ''}</span></> : null}</span>
            <FlowPill tone={['critical', 'high'].includes(cause.severity) ? 'crit' : cause.severity === 'warning' ? 'warn' : 'info'}>{fmt(cause.count)}</FlowPill></li>)}</ul>}
      </div>}
    </div>
  </section>;
}

const SEVERITY_TONE = { critical: '#ff4562', high: '#ff4562', medium: '#f5a524', low: '#289df2' };
const KIND_ICON = { pace: Target, machine: CirclePause, stalled: Hourglass, replacement: RotateCcw, ready: ListChecks, alert: AlertTriangle, route: Layers3 };

/** Modo TV: uma página por lote, com o roteiro e cada pedido. */
// Na TV, os pedidos que pedem ação primeiro: travados por reposição, prontos para separar, em separação.
const TV_ORDER_RANK = { replacement: 0, ready: 1, separating: 2, production: 3, packing: 4, separated: 5, packed: 6 };
const TV_ORDERS_MAX = 24;

/** Quantos cartões de pedido cabem até o fim da página da TV (ninguém rola a tela de uma TV). */
function useTvOrderCapacity(gridRef, count) {
  const [capacity, setCapacity] = useState(null);
  useLayoutEffect(() => {
    const grid = gridRef.current;
    const host = grid?.closest('section.lf-flow-tv-page');
    if (!grid || !host) return undefined;
    const measure = () => {
      const tiles = [...grid.children];
      const tileHeight = Math.max(0, ...tiles.map(tile => tile.offsetHeight));
      if (!tileHeight) { setCapacity(null); return; }
      const style = getComputedStyle(grid);
      const columns = Math.max(1, style.gridTemplateColumns.split(' ').filter(Boolean).length);
      const gap = parseFloat(style.rowGap) || 0;
      const available = host.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(host).paddingBottom) || 0) - grid.getBoundingClientRect().top;
      setCapacity(Math.max(1, Math.floor((available + gap) / (tileHeight + gap))) * columns);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [gridRef, count]);
  return capacity;
}

export function TvLotPage({ lot }) {
  const ready = lot.orders.filter(order => order.state === 'ready' || order.state === 'separating').length;
  const gridRef = useRef(null);
  const capacity = useTvOrderCapacity(gridRef, lot.orders.length);
  const sorted = [...lot.orders].sort((a, b) => (TV_ORDER_RANK[a.state] ?? 9) - (TV_ORDER_RANK[b.state] ?? 9)
    || (b.production.percent ?? 0) - (a.production.percent ?? 0) || String(a.order).localeCompare(String(b.order), 'pt-BR', { numeric: true }));
  const limit = Math.min(capacity ?? TV_ORDERS_MAX, TV_ORDERS_MAX);
  const shown = sorted.length > limit ? sorted.slice(0, Math.max(0, limit - 1)) : sorted;
  const rest = sorted.length - shown.length;
  return <div className="lf-flow-tv-page">
    <div className="lf-flow-tv-kpis">
      <SummaryItem icon={Layers3} tone="blue" label="Produção (etapas)" value={pct(lot.production.percent)} caption={`${fmt(lot.production.completed)} de ${fmt(lot.production.required)} peças-etapa`} />
      <SummaryItem icon={ListChecks} tone="blue" label="Pronto para separar" value={pct(lot.released.percent)} caption={`${fmt(lot.released.pieces)} de ${fmt(lot.pieces)} pç · ${fmt(ready)} pedido(s) na fila`} />
      <SummaryItem icon={Boxes} tone="violet" label="Separado" value={pct(lot.separated?.percent ?? null)} caption={lot.separated ? `${fmt(lot.separated.pieces)} pç` : 'sem separação no roteiro'} />
      <SummaryItem icon={Package} tone="green" label="Embalado" value={pct(lot.packed?.percent ?? null)} caption={lot.packed ? `${fmt(lot.packed.pieces)} pç` : 'sem embalagem no roteiro'} />
    </div>
    <LotRouteSteps lot={lot} tv />
    {lot.orders.length > 0 && <div className="lf-flow-tv-orders" ref={gridRef}>{shown.map(order => {
      const state = ORDER_STATE[order.state];
      return <div key={order.id} data-tv-order={order.order || ''}><span className="lf-flow-caption">Pedido</span><strong>{order.order || '—'}</strong>
        <FlowBar value={order.production.percent} tone="blue" label={`Produção do pedido ${order.order}`} />
        <span className="lf-flow-caption">{pct(order.production.percent)} produzido · {fmt(order.pieces)} pç</span>
        <FlowPill tone={state.tone}>{state.label}</FlowPill></div>;
    })}{rest > 0 && <div className="lf-flow-tv-more" data-tv-more={rest}><strong>+{fmt(rest)}</strong>
      <span className="lf-flow-caption">pedido(s) deste lote. Lista completa no roteiro do lote, no Painel.</span></div>}</div>}
  </div>;
}

/** Modo TV: as pendências mais graves, sem links (a TV é só leitura). */
export function TvAttentionList({ items = [], loading }) {
  if (loading) return <p className="lf-flow-empty" role="status">Reunindo as pendências do turno…</p>;
  if (!items.length) return <p className="lf-flow-empty">Tudo em ordem: nenhuma etapa abaixo do ritmo, máquina parada sem apontamento, peça parada ou pedido travado.</p>;
  return <ul className="lf-flow-tv-attention" aria-label="Atenção agora">{items.slice(0, 8).map(item => {
    const Icon = KIND_ICON[item.kind] || AlertTriangle;
    return <li key={item.id} style={{ '--flow-tone': SEVERITY_TONE[item.severity] || SEVERITY_TONE.medium }}><span aria-hidden="true"><Icon /></span>
      <span><strong>{item.title}</strong>{item.detail && <p>{item.detail}</p>}</span></li>;
  })}</ul>;
}

export { LayoutGrid, Clock3 };
