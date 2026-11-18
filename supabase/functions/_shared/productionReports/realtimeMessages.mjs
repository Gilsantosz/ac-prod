import { cometaProgress } from './lotProgressMessage.mjs';

export const ALERT_SEVERITIES = [
  { value: 'critical', label: 'Crítico', emoji: '🔴' },
  { value: 'high', label: 'Alto', emoji: '🟠' },
  { value: 'warning', label: 'Aviso', emoji: '🟡' },
];
export const ALERT_TYPES = [
  { value: 'pending_replacement', label: 'Reposição solicitada' },
  { value: 'stuck_pieces_group', label: 'Peças paradas na etapa' },
  { value: 'late_lot', label: 'Lote com entrega vencida' },
  { value: 'blocked_lot', label: 'Lote bloqueado' },
  { value: 'special_piece', label: 'Peça especial aguardando baixa' },
  { value: 'pending_rework', label: 'Retrabalho pendente' },
  { value: 'collection_error', label: 'Falha de coleta' },
  { value: 'stuck_collection', label: 'Coleta sem finalizar' },
  { value: 'high_rejections', label: 'Rejeições frequentes' },
  { value: 'high_duplicates', label: 'Leituras duplicadas frequentes' },
];
const fail = (code = 'REPORT_QUERY_INCOMPLETE') => { throw new Error(code); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const count = value => Number.isSafeInteger(value) && value >= 0;
// WhatsApp markup and invisible/bidirectional controls never come from data.
const label = (value, max = 160) => String(value ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069*_~`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const number = value => value.toLocaleString('pt-BR');
const clock = value => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
const day = value => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(value));
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value));

export function formatSystemAlertsMessage(source) {
  if (!object(source) || source.kind !== 'system_alerts' || !Array.isArray(source.alerts) || !count(source.total)
    || !instant(source.from) || !instant(source.to) || source.alerts.length > source.total) fail();
  const total = source.total;
  if (!total) return { reportType: 'system_alerts', text: '', hasProduction: false, emptyReason: 'Nenhum alerta novo nesta janela.' };
  const lines = [`🚨 *ALERTAS DO SISTEMA* | LeoFlow · ${label(source.sectorName)}`,
    `🕒 ${clock(source.from)}–${clock(source.to)} · ${day(source.to)}`,
    `${number(total)} ${total === 1 ? 'alerta novo' : 'alertas novos'}`];
  for (const alert of source.alerts) {
    if (!object(alert) || !instant(alert.createdAt)) fail();
    const severity = ALERT_SEVERITIES.find(item => item.value === alert.severity);
    if (!severity) fail();
    const kind = label(alert.ruleName) || ALERT_TYPES.find(item => item.value === alert.type)?.label || 'Alerta';
    const repeated = count(alert.occurrences) && alert.occurrences > 1 ? ` · ${number(alert.occurrences)} ocorrências` : '';
    lines.push('', `${severity.emoji} *${severity.label} · ${kind}*`, `Célula: ${label(alert.cell)} · ${clock(alert.createdAt)}${repeated}`, label(alert.message, 300));
  }
  if (total > source.alerts.length) lines.push('', `Mais ${number(total - source.alerts.length)} ${total - source.alerts.length === 1 ? 'alerta' : 'alertas'} nesta janela. Confira em Alertas no LeoFlow.`);
  return { reportType: 'system_alerts', text: lines.join('\n'), hasProduction: true };
}

function stageLine(stage) {
  if (!object(stage) || !count(stage.required) || !count(stage.completed) || stage.completed > stage.required || !stage.required) fail();
  const { percent, bar } = cometaProgress(stage.completed, stage.required);
  const status = stage.completed === stage.required ? '✅' : stage.completed > 0 ? '▶️' : '⏳';
  return `${status} ${label(stage.name || stage.code, 60)} ${bar} ${percent}% · ${number(stage.completed)}/${number(stage.required)}`;
}

/** Same state = same text: the database skips a repeat without a stage change. */
export function formatItemTrackingMessage(source) {
  if (!object(source) || source.kind !== 'item_tracking' || !object(source.item) || !Array.isArray(source.stages)
    || !count(source.planned) || !count(source.completed) || source.completed > source.planned) fail();
  if (!source.planned) return { reportType: 'item_tracking', text: '', hasProduction: false, emptyReason: 'Nenhuma peça ativa encontrada para este item.' };
  const item = source.item;
  const title = item.kind === 'piece'
    ? `🧩 Peça ${label(item.pieceCode)}${item.pieceName ? ` · ${label(item.pieceName, 80)}` : ''}`
    : item.kind === 'order' ? `📦 Pedido ${label(item.orderNumber)} · Lote ${label(item.lotCode)}` : `📦 Lote ${label(item.lotCode)}`;
  const overall = cometaProgress(source.completed, source.planned);
  const lines = [`📍 *ACOMPANHAMENTO DA PRODUÇÃO* | LeoFlow · ${label(source.sectorName)}`, title];
  if (item.kind === 'piece') {
    if (item.orderNumber || item.lotCode) lines.push(`Pedido ${label(item.orderNumber) || '—'} · Lote ${label(item.lotCode) || '—'}`);
    lines.push(`📌 Etapa atual: ${label(item.currentStage) || 'não informada'}`);
  }
  lines.push(`Atendimento geral ${overall.bar} ${overall.percent}%`, `${number(source.completed)} de ${number(source.planned)} ${source.planned === 1 ? 'peça concluída' : 'peças concluídas'}`);
  if (source.stages.length) lines.push('', '🛠️ *Etapas do roteiro*', ...source.stages.map(stageLine));
  lines.push('', '✅ concluída · ▶️ em andamento · ⏳ aguardando', 'Você recebe uma nova mensagem quando alguma etapa avançar.');
  return { reportType: 'item_tracking', text: lines.join('\n'), hasProduction: true };
}

export async function fetchRealtimeMessage(client, runId) {
  let response;
  try { response = await client.rpc('whatsapp_realtime_source_v1', { p_run: runId }); } catch { fail(); }
  if (!object(response)) fail();
  if (response.error) fail(typeof response.error.message === 'string' && /^(?:REPORT|WORKSPACE)_[A-Z_]{1,70}$/.test(response.error.message) ? response.error.message : 'REPORT_QUERY_INCOMPLETE');
  return response.data?.kind === 'system_alerts' ? formatSystemAlertsMessage(response.data) : formatItemTrackingMessage(response.data);
}
