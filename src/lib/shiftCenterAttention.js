// "Atenção agora" e o resumo da passagem de turno. Tudo é derivado das leituras
// que a Central já faz; nenhuma consulta nova é aberta aqui.
import { PACE_STATUS } from './shiftCenterPace';
import { formatHours } from './shiftClock';

const fmt = value => Number(value || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const rate = (value, unit) => `${fmt(value)} ${unit}/h`;
const SEVERITY = { critical: 0, high: 1, medium: 2, low: 3 };

/**
 * Itens acionáveis, do mais grave ao menos grave. Cada item diz o que está
 * acontecendo, onde, e leva à página que resolve.
 */
export function buildAttentionItems({ pace = [], stalled = null, replacements = null, alerts = null, machines = null, clock = null, routeHeaviest = null, cellHref = () => '/' } = {}) {
  const items = [];
  for (const row of pace) {
    if (row.status === 'off_track' || row.status === 'at_risk') {
      items.push({ id: `pace-${row.key}`, severity: row.status === 'off_track' ? 'high' : 'medium', tone: PACE_STATUS[row.status].tone, kind: 'pace',
        title: `${row.cell}: projeção de ${fmt(row.projectedAttainment)}% da meta`,
        detail: `Ritmo atual ${rate(row.currentRate, row.unitLabel)}; precisa de ${rate(row.neededRate, row.unitLabel)} nas ${formatHours(clock?.remainingHours)} de produção que faltam.`,
        href: cellHref(row.cell) });
    } else if (row.status === 'missed') {
      items.push({ id: `pace-${row.key}`, severity: 'medium', tone: 'rose', kind: 'pace', title: `${row.cell}: meta do turno não alcançada`,
        detail: `${fmt(row.produced)} de ${fmt(row.target)} ${row.unitLabel}.`, href: cellHref(row.cell) });
    }
  }
  const unregistered = (machines || []).filter(row => row.status === 'unregistered_pause');
  if (unregistered.length) {
    items.push({ id: 'machines-unregistered', severity: 'high', tone: 'rose', kind: 'machine',
      title: `${unregistered.length} máquina(s) parada(s) sem apontamento`,
      detail: unregistered.slice(0, 3).map(row => `${row.name}${row.minutes ? ` há ${fmt(row.minutes)} min` : ''}`).join(' · ') + (unregistered.length > 3 ? ' …' : ''),
      href: '/ocorrencias' });
  }
  if (stalled?.total) {
    const worst = stalled.byLot[0];
    items.push({ id: 'stalled', severity: stalled.total >= 10 ? 'high' : 'medium', tone: 'amber', kind: 'stalled',
      title: `${fmt(stalled.total)}${stalled.truncated ? '+' : ''} peça(s) sem movimento há mais de 24 h`,
      detail: worst ? `Mais no lote ${worst.code} (${fmt(worst.count)})${stalled.byStage[0] ? ` · etapa com mais paradas: ${stalled.byStage[0].label}` : ''}.` : '',
      href: worst ? `/integridade-lote?generalLot=${encodeURIComponent(worst.code)}&batchId=${encodeURIComponent(worst.batchId)}` : '/integridade-lote' });
  }
  if (replacements && !replacements.unavailable && replacements.delayed > 0) {
    items.push({ id: 'replacements-delayed', severity: 'high', tone: 'rose', kind: 'replacement',
      title: `${fmt(replacements.delayed)} reposição(ões) aberta(s) há mais de 24 h`, detail: `${fmt(replacements.open)} abertas no total.`, href: '/reposicao?prazo=atrasadas' });
  }
  if (alerts?.critical > 0) {
    items.push({ id: 'alerts-critical', severity: 'critical', tone: 'rose', kind: 'alert',
      title: `${fmt(alerts.critical)} alerta(s) alto(s) ou crítico(s) ativo(s)`,
      detail: alerts.causes?.[0] ? `Causa mais grave: ${alerts.causes[0].label} (${fmt(alerts.causes[0].count)}).` : '', href: '/alertas-mes/dashboard' });
  }
  if (routeHeaviest?.pending > 0) {
    items.push({ id: 'route-heaviest', severity: 'low', tone: 'blue', kind: 'route', title: `Maior pendência do roteiro: ${routeHeaviest.label}`,
      detail: `Faltam ${fmt(routeHeaviest.pending)} peças nesta etapa nos lotes abertos.`, href: '/acompanhamento-lotes' });
  }
  return items.sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity]);
}

/** Etapas do lote na passagem de turno: chave, nome e cor da barra (painel e imagem). */
export const LOT_STAGES = [['production', 'Produção', 'blue'], ['released', 'Pronto para separar', 'blue'], ['separated', 'Separado', 'violet'], ['packed', 'Embalado', 'green']];
const brDay = date => (date ? date.split('-').reverse().join('/') : '');
const CRITICAL_PACE = ['off_track', 'at_risk', 'missed'];
const BAR_TONE = { green: 'green', amber: 'amber', rose: 'rose', blue: 'blue', slate: 'blue' };
const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
const ratioTone = ratio => (ratio >= 0.8 ? 'green' : ratio >= 0.5 ? 'amber' : 'rose');

/**
 * Cor da barra de uma meta: verde quando já bateu; senão segue a projeção do turno
 * (mesma regra do ritmo das células). Sem projeção ainda, fica neutra; turno
 * encerrado abaixo da meta fica vermelho.
 */
export function goalTone(row, clock) {
  if (row.attainment != null && row.attainment >= 100) return 'green';
  if (row.projection?.status) return BAR_TONE[PACE_STATUS[row.projection.status]?.tone] || 'blue';
  if (clock?.ended && row.attainment != null) return 'rose';
  return 'blue';
}

/**
 * Passagem de turno estruturada: a mesma base para o painel visual, o texto copiado,
 * a mensagem do WhatsApp e a impressão. Nenhum percentual é calculado aqui além dos
 * que a Central já calcula; meta sem atingimento oficial fica sem barra. `period` vem
 * quando a Central mostra vários dias: as metas são desse intervalo, não só de hoje.
 */
export function buildHandoverSummary({ sectorName = 'Setor', date, period = null, clock, units = [], pace = [], attention = [], route = null, replacements = null, alerts = null, lots = null, unchecked = [], generatedAt = new Date() }) {
  const goals = units.filter(row => row.target != null).map(row => ({
    key: row.key ?? row.label, label: row.label, produced: num(row.produced), target: num(row.target), attainment: row.attainment ?? null,
    projection: row.projection?.attainment ?? null, tone: goalTone(row, clock), ...(row.totalStage ? { totalStage: row.totalStage } : {}),
  }));
  const openLots = (lots || []).filter(lot => lot.loaded).map(lot => ({
    id: lot.id ?? lot.code, code: lot.code, pieces: num(lot.pieces),
    released: { percent: lot.released.percent, pieces: num(lot.released.pieces) },
    production: lot.production.percent ?? null, separated: lot.separated?.percent ?? null, packed: lot.packed?.percent ?? null,
    replacementPieces: num(lot.replacement?.pieces), replacementOrders: num(lot.replacement?.orders),
  }));
  const cells = pace.filter(row => CRITICAL_PACE.includes(row.status)).map(row => ({
    key: row.key ?? row.cell, cell: row.cell, status: row.status, statusLabel: PACE_STATUS[row.status].label, tone: BAR_TONE[PACE_STATUS[row.status].tone] || 'rose',
    produced: num(row.produced), target: num(row.target), unitLabel: row.unitLabel || '',
    percent: num(row.target) > 0 ? num(row.produced) / num(row.target) * 100 : null,
    neededRate: row.status !== 'missed' && row.neededRate != null ? row.neededRate : null, projection: row.projectedAttainment ?? null,
  }));
  const pending = attention.filter(item => item.kind !== 'pace')
    .map(({ id, kind, tone, severity, title, detail, href }) => ({ id, kind, tone, severity, title, detail, href }));
  const comparable = pace.filter(row => !['early', 'no_target'].includes(row.status));
  const onTrack = comparable.filter(row => ['on_track', 'done'].includes(row.status)).length;
  const overview = [];
  if (comparable.length) overview.push({ key: 'onTrack', label: 'Células no ritmo', value: onTrack, of: comparable.length, percent: onTrack / comparable.length * 100, tone: ratioTone(onTrack / comparable.length) });
  if (route?.totals?.progress != null) overview.push({ key: 'route', label: 'Roteiro dos lotes abertos', percent: num(route.totals.progress), tone: 'blue' });
  if (replacements && !replacements.unavailable) {
    const delayed = num(replacements.delayed);
    overview.push({ key: 'replacements', label: 'Reposições abertas', value: num(replacements.open), detail: delayed > 0 ? `${fmt(delayed)} há mais de 24 h` : null,
      tone: delayed > 0 ? 'rose' : num(replacements.open) > 0 ? 'amber' : 'green' });
  }
  if (alerts) {
    const critical = num(alerts.critical);
    overview.push({ key: 'alerts', label: 'Alertas ativos', value: num(alerts.total), detail: critical > 0 ? `${fmt(critical)} alto(s) ou crítico(s)` : null,
      tone: critical > 0 ? 'rose' : num(alerts.total) > 0 ? 'amber' : 'green' });
  }
  return {
    sectorName, day: period ? `${brDay(period.from)} a ${brDay(period.to)}` : brDay(date), goalsTitle: period ? 'Metas do período' : 'Metas do turno',
    shift: clock ? { label: clock.label, startLabel: clock.startLabel, endLabel: clock.endLabel, ended: Boolean(clock.ended), remaining: clock.ended ? null : formatHours(clock.remainingHours) } : null,
    generatedAt: generatedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }),
    goals, lots: openLots, cells, pending, overview, unchecked: [...unchecked],
    allClear: !unchecked.length && !cells.length && !pending.length,
  };
}

const pct = value => (value == null ? '—' : `${fmt(value)}%`);
const overviewLine = item => (item.key === 'onTrack' ? `Células no ritmo: ${fmt(item.value)} de ${fmt(item.of)}`
  : item.key === 'route' ? `Roteiro dos lotes abertos: ${fmt(item.percent)}% concluído`
    : `${item.label}: ${fmt(item.value)}${item.detail ? ` (${item.detail})` : ''}`);

/** Texto da passagem de turno para o botão Copiar, na mesma ordem dos blocos da página. */
export function formatHandoverText(summary) {
  const { shift } = summary;
  const lines = [`PASSAGEM DE TURNO · ${summary.sectorName} · ${summary.day}${shift ? ` · ${shift.label} (${shift.startLabel}–${shift.endLabel})` : ''}`,
    `Gerado às ${summary.generatedAt}${shift ? ` · ${shift.ended ? 'turno encerrado' : `faltam ${shift.remaining} de produção`}` : ''}`];
  // Fonte que falhou vai no topo: quem assume precisa saber antes de confiar no resto.
  if (summary.unchecked.length) lines.push('', `NÃO CONFERIDO AGORA: ${summary.unchecked.join(', ')}. Confira antes de assumir.`);
  if (summary.allClear) lines.push('', 'Nenhuma pendência identificada pela Central.');
  if (summary.overview.length) lines.push('', 'SITUAÇÃO GERAL', ...summary.overview.map(item => `- ${overviewLine(item)}`));
  if (summary.goals.length) {
    lines.push('', summary.goalsTitle.toUpperCase());
    for (const row of summary.goals) lines.push(`- ${row.label}${row.totalStage ? ` (última etapa: ${row.totalStage})` : ''}: ${fmt(row.produced)} de ${fmt(row.target)}${row.attainment != null ? ` (${fmt(row.attainment)}%)` : ''}${row.projection != null ? ` · projeção ${fmt(row.projection)}%` : ''}`);
  }
  if (summary.cells.length) {
    lines.push('', 'CÉLULAS QUE PRECISAM DE ATENÇÃO');
    for (const row of summary.cells) lines.push(`- ${row.cell}: ${row.statusLabel.toLowerCase()} · ${fmt(row.produced)} de ${fmt(row.target)} ${row.unitLabel}${row.neededRate != null ? ` · precisa de ${fmt(row.neededRate)} ${row.unitLabel}/h` : ''}`);
  }
  if (summary.pending.length) {
    lines.push('', 'PENDÊNCIAS');
    for (const item of summary.pending) lines.push(`- ${item.title}${item.detail ? `: ${item.detail}` : ''}`);
  }
  if (summary.lots.length) {
    lines.push('', 'LOTES ABERTOS');
    for (const lot of summary.lots) lines.push(`- ${lot.code}: ${pct(lot.released.percent)} pronto para separar (${fmt(lot.released.pieces)} de ${fmt(lot.pieces)} pç) · produção ${pct(lot.production)}`
      + ` · separado ${pct(lot.separated)} · embalado ${pct(lot.packed)}${lot.replacementPieces ? ` · ${fmt(lot.replacementPieces)} pç em reposição` : ''}`);
  }
  return lines.join('\n');
}

/** Legenda que acompanha a imagem no WhatsApp: diz de onde e de quando é, com negrito do próprio aplicativo. */
export function handoverCaption(summary) {
  const { shift } = summary;
  return `*PASSAGEM DE TURNO* · ${summary.sectorName} · ${summary.day}\n${shift ? `*${shift.label}* ${shift.startLabel}–${shift.endLabel} · ` : ''}Gerado às ${summary.generatedAt}`;
}

/** Texto simples da passagem de turno a partir das leituras da Central. */
export function buildHandoverText(input) {
  return formatHandoverText(buildHandoverSummary(input));
}
