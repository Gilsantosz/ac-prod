export function formatAlertMessage(message) {
  return String(message || '').replace(/lotes?\s+(?:(?:do|de)\s+)?clientes?/gi, (match) =>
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

// Keyset pagination does not lose older alerts to the API row limit. The
// caller's authenticated Supabase client continues to enforce the existing RLS.
export async function fetchMesAlerts(client, signal) {
  const alerts = [];
  let cursor;
  while (true) {
    let query = client.from('alert_logs').select('*').order('id', { ascending: true }).limit(500);
    if (cursor) query = query.gt('id', cursor);
    if (signal) query = query.abortSignal(signal);
    const { data, error } = await query;
    if (error) throw error;
    if (!data?.length) break;
    alerts.push(...data);
    const nextCursor = data[data.length - 1].id;
    if (nextCursor === cursor || alerts.length > 20000) {
      throw new Error('O volume de alertas excedeu o limite de consulta. Nenhum total parcial será exibido.');
    }
    cursor = nextCursor;
  }
  return alerts.sort((a, b) => String(b.triggered_at || b.created_at || '').localeCompare(String(a.triggered_at || a.created_at || '')));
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
    bucket.count += 1;
    bucket.alerts.push(alert);
    if (alert.severity === 'critical') bucket.critical += 1;
  });
  return [...buckets.values()];
}
