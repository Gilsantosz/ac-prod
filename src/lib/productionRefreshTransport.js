import { PRODUCTION_REALTIME_TABLES } from './productionRealtimePolicy.js';

/** Notifications only invalidate authorized queries; they never carry production totals. */
export function subscribeProductionRefresh(client, {
  channelName, sectorId, onTableChange, onRefresh, onStatus, onTransport = () => {},
  tables = PRODUCTION_REALTIME_TABLES,
}) {
  let stopped = false;
  let broadcastActive = false;
  let privateChannel = null;
  let timer = null;
  let lastRefresh = 0;
  let intervalMs = 5000;
  let pendingSignal = null;
  const pending = new Set();
  const channels = new Set();
  const close = (channel) => {
    if (!channel || !channels.delete(channel)) return;
    try { void Promise.resolve(client.removeChannel(channel)).catch(() => {}); }
    catch { /* Already closed. */ }
  };
  const legacy = client.channel(channelName);
  channels.add(legacy);
  tables.forEach(table => legacy.on('postgres_changes', { event: '*', schema: 'public', table }, payload => {
    if (!stopped && !broadcastActive) onTableChange(payload);
  }));
  legacy.subscribe(status => { if (!stopped && !broadcastActive) onStatus(status); });
  const flush = () => {
    timer = null;
    if (stopped || !pending.size) return;
    const changed = [...pending];
    const signal = pendingSignal;
    pendingSignal = null;
    pending.clear();
    lastRefresh = Date.now();
    onRefresh(changed, signal);
  };
  const receive = (message) => {
    if (stopped || !broadcastActive) return;
    const payload = message?.payload;
    if (payload?.version !== 1 || !Array.isArray(payload.tables)) return;
    if (Number.isFinite(Date.parse(payload.oldest_projected_at))) {
      const oldest = pendingSignal?.oldest_projected_at;
      pendingSignal = {
        oldest_projected_at: oldest && Date.parse(oldest) < Date.parse(payload.oldest_projected_at)
          ? oldest : payload.oldest_projected_at,
        emitted_at: payload.emitted_at,
      };
    }
    payload.tables.filter(table => tables.includes(table)).forEach(table => pending.add(table));
    if (pending.size && timer === null) timer = setTimeout(flush, Math.max(0, intervalMs - (Date.now() - lastRefresh)));
  };
  const upgrade = async () => {
    if (!sectorId || typeof client.rpc !== 'function') return;
    const { data, error } = await client.rpc('get_production_refresh_transport_v1');
    if (stopped || error || data?.transport !== 'sector_broadcast_v1'
      || data.topic !== `production:sector:${sectorId}`) return;
    intervalMs = Math.max(1000, Math.min(30000, Number(data.min_refresh_interval_ms) || 5000));
    await client.realtime?.setAuth();
    if (stopped) return;
    privateChannel = client.channel(data.topic, { config: { private: true, broadcast: { self: false, ack: false } } });
    channels.add(privateChannel);
    privateChannel.on('broadcast', { event: 'production.refresh' }, receive);
    privateChannel.subscribe(status => {
      if (stopped) return;
      if (status === 'SUBSCRIBED') {
        broadcastActive = true;
        close(legacy);
        onTransport('sector_broadcast_v1');
      }
      if (broadcastActive) onStatus(status);
      else if (['CHANNEL_ERROR', 'TIMED_OUT'].includes(status)) close(privateChannel);
    });
  };
  void upgrade().catch(() => { /* Legacy transport and recovery remain available. */ });
  return {
    stop() {
      stopped = true;
      pending.clear();
      pendingSignal = null;
      if (timer !== null) clearTimeout(timer);
      for (const channel of [...channels]) close(channel);
    },
  };
}
