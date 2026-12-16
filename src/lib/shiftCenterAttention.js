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
        detail: `Ritmo atual ${rate(row.currentRate, row.unitLabel)}; precisa de ${rate(row.neededRate, row.unitLabel)} nas ${formatHours(clock?.remainingHours)} restantes.`,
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

/** Texto simples da passagem de turno, para copiar no WhatsApp ou imprimir. */
export function buildHandoverText({ sectorName = 'Setor', date, clock, units = [], pace = [], attention = [], route = null, replacements = null, alerts = null, lots = null, unchecked = [], generatedAt = new Date() }) {
  const lines = [];
  const day = date ? date.split('-').reverse().join('/') : '';
  lines.push(`PASSAGEM DE TURNO · ${sectorName} · ${day}${clock ? ` · ${clock.label} (${clock.startLabel}–${clock.endLabel})` : ''}`);
  lines.push(`Gerado às ${generatedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })}${clock ? ` · ${clock.ended ? 'turno encerrado' : `faltam ${formatHours(clock.remainingHours)}`}` : ''}`);
  const withTarget = units.filter(row => row.target != null);
  if (withTarget.length) {
    lines.push('', 'METAS');
    for (const row of withTarget) lines.push(`- ${row.label}: ${fmt(row.produced)} de ${fmt(row.target)}${row.attainment != null ? ` (${fmt(row.attainment)}%)` : ''}${row.projection ? ` · projeção ${fmt(row.projection.attainment)}%` : ''}`);
  }
  const openLots = (lots || []).filter(lot => lot.loaded);
  if (openLots.length) {
    lines.push('', 'LOTES');
    const pct = value => (value == null ? '—' : `${fmt(value)}%`);
    for (const lot of openLots) lines.push(`- ${lot.code}: ${pct(lot.released.percent)} pronto para separar (${fmt(lot.released.pieces)} de ${fmt(lot.pieces)} pç) · produção ${pct(lot.production.percent)}`
      + ` · separado ${pct(lot.separated?.percent ?? null)} · embalado ${pct(lot.packed?.percent ?? null)}${lot.replacement.pieces ? ` · ${fmt(lot.replacement.pieces)} pç em reposição` : ''}`);
  }
  const critical = pace.filter(row => ['off_track', 'at_risk', 'missed'].includes(row.status));
  if (critical.length) {
    lines.push('', 'CÉLULAS QUE PRECISAM DE ATENÇÃO');
    for (const row of critical) lines.push(`- ${row.cell}: ${PACE_STATUS[row.status].label.toLowerCase()} · ${fmt(row.produced)} de ${fmt(row.target)} ${row.unitLabel}${row.neededRate != null && !['missed'].includes(row.status) ? ` · precisa de ${fmt(row.neededRate)} ${row.unitLabel}/h` : ''}`);
  }
  if (attention.length) {
    lines.push('', 'PENDÊNCIAS');
    for (const item of attention.filter(item => item.kind !== 'pace')) lines.push(`- ${item.title}${item.detail ? `: ${item.detail}` : ''}`);
  }
  const summary = [];
  if (route?.totals?.progress != null) summary.push(`Roteiro dos lotes abertos: ${fmt(route.totals.progress)}% concluído`);
  if (replacements && !replacements.unavailable) summary.push(`Reposições abertas: ${fmt(replacements.open)}`);
  if (alerts) summary.push(`Alertas ativos: ${fmt(alerts.total)}`);
  if (summary.length) lines.push('', 'SITUAÇÃO GERAL', ...summary.map(text => `- ${text}`));
  if (unchecked.length) lines.push('', `NÃO CONFERIDO AGORA: ${unchecked.join(', ')}. Confira antes de assumir.`);
  else if (!critical.length && !attention.length) lines.push('', 'Nenhuma pendência identificada pela Central.');
  return lines.join('\n');
}
