import { formatLotDisplayText } from './lotDisplayText';

export function formatAlertMessage(message) {
  return formatLotDisplayText(message).replace(/lotes?\s+(?:(?:do|de)\s+)?clientes?/gi, (match) =>
    /^lotes/i.test(match) ? 'Pedidos' : 'Pedido');
}

export function alertKind(alert) {
  return alert?.metadata?.type || String(alert?.signature || 'alerta').split(':')[0];
}

export function alertPieceCount(alert) {
  const count = Number(alert?.metadata?.piece_count ?? 0);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

export function retainedPieceCount(alerts) {
  return alerts.filter((alert) => alertKind(alert) === 'stuck_pieces_group')
    .reduce((total, alert) => total + alertPieceCount(alert), 0);
}

export const countAlerts = alerts => alerts.reduce((sum, a) => sum + (a._count ?? 1), 0);

// Derive quantities from the complete server summary, never the 40-row page.
export function retentionLotSummary(alerts) {
  const lots = new Map();
  for (const alert of alerts) {
    if (alert.resolved === true || alertKind(alert) !== 'stuck_pieces_group') continue;
    const code = alert.metadata?.general_lot_code || '';
    const lot = lots.get(code) || { code, groups: 0, pieces: 0 };
    lot.groups += alert._count ?? 1;
    lot.pieces += alertPieceCount(alert);
    lots.set(code, lot);
  }
  return [...lots.values()].sort((a, b) => b.pieces - a.pieces || a.code.localeCompare(b.code));
}

export async function fetchMesAlerts(client, signal, filters = {}) {
  const { responsible, ...rpcFilters } = filters;
  let query = client.rpc('get_mes_dashboard_summary_v1', { p_filters: rpcFilters });
  if (signal) query = query.abortSignal(signal);
  const { data, error } = await query;
  if (error) throw error;
  if (data?.complete !== true || !Array.isArray(data.groups)) throw new Error('Resumo MES incompleto. Nenhum total parcial será exibido.');
  // Only offered when the complete facet summary actually includes attribution.
  // Current MES producers do not populate it; never infer it from last_operator.
  return responsible ? data.groups.filter(group => group.metadata?.responsible_name === responsible) : data.groups;
}

export async function fetchMesAlertPage(client, filters = {}, page = 0, signal, period = null) {
  const { responsible, ...rpcFilters } = filters;
  let query = client.rpc('get_mes_dashboard_alerts_v1', { p_filters: rpcFilters }, { count: 'exact' }).select('*');
  if (responsible) query = query.eq('metadata->>responsible_name', responsible);
  if (period) {
    // Filter the existing SETOF RPC on the server, preserving invoker RLS,
    // exact counts and one bounded page. Match the summary's coalesce date.
    query = query.or(`and(triggered_at.gte.${period.from},triggered_at.lt.${period.until}),and(triggered_at.is.null,created_at.gte.${period.from},created_at.lt.${period.until})`);
  }
  query = query.order('triggered_at', { ascending: false }).order('id').range(page * 40, page * 40 + 39);
  if (signal) query = query.abortSignal(signal);
  const { data, error, count } = await query;
  if (error) throw error;
  // Summary groups deliberately lack identity and traceability. Never expose
  // them as actionable alerts or silently render their missing fields as N/A.
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('A lista MES não confirmou o total. Atualize e tente novamente.');
  if (!Array.isArray(data) || data.some(alert => !alert?.id || '_count' in alert)) {
    throw new Error('A lista MES não retornou ocorrências completas. Atualize e tente novamente.');
  }
  return { alerts: data || [], count };
}

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function buildDailyTrend(alerts, now = new Date()) {
  const today = dateFormatter.format(now);
  const buckets = new Map();
  for (let offset = 13; offset >= 0; offset -= 1) {
    const date = new Date(`${today}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - offset);
    const key = date.toISOString().slice(0, 10);
    buckets.set(key, { key, name: `${key.slice(8, 10)}/${key.slice(5, 7)}`, count: 0, critical: 0, alerts: [] });
  }
  alerts.forEach((alert) => {
    const date = new Date(alert.triggered_at || alert.created_at || alert.date);
    if (Number.isNaN(date.getTime())) return;
    const bucket = buckets.get(dateFormatter.format(date));
    if (!bucket) return;
    bucket.count += alert._count ?? 1;
    bucket.alerts.push(alert);
    if (alert.severity === 'critical') bucket.critical += alert._count ?? 1;
  });
  return [...buckets.values()];
}

// The bell only needs the number of pending alerts. A dedicated count runs the
// same row rules as the list without building every alert (6x cheaper). Until
// the database has it, fall back to an exact count of the list: a serialized
// JSON argument lets the SDK issue HEAD while PostgREST parses the jsonb.
export async function fetchActiveAlertCount(client, signal) {
  let counted = client.rpc('get_active_mes_alert_count_v1');
  if (signal) counted = counted.abortSignal(signal);
  const { data, error: countError } = await counted;
  if (!countError) {
    // Never turn an empty answer into "0 pending".
    const total = typeof data === 'number' ? data : typeof data === 'string' && /^\d+$/.test(data) ? Number(data) : NaN;
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('Não foi possível confirmar os alertas pendentes.');
    return total;
  }
  if (countError.code !== 'PGRST202') throw countError;
  let query = client.rpc('get_mes_dashboard_alerts_v1', { p_filters: JSON.stringify({ resolved: false }) }, { count: 'exact', head: true }).select('id');
  if (signal) query = query.abortSignal(signal);
  const { error, count } = await query;
  if (error) throw error;
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('Não foi possível confirmar os alertas pendentes.');
  return count;
}
