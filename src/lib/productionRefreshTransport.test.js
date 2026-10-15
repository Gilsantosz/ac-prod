import { afterEach, describe, expect, it, vi } from 'vitest';
import { subscribeProductionRefresh } from './productionRefreshTransport';
const sectorId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
function fixture(response = { transport: 'sector_broadcast_v1', topic: `production:sector:${sectorId}`, min_refresh_interval_ms: 5000 }) {
  const channels = [];
  const client = {
    rpc: vi.fn(async () => ({ data: response })), realtime: { setAuth: vi.fn(async () => {}) }, removeChannel: vi.fn(async () => {}),
    channel: vi.fn((name, options) => {
      const channel = { name, options, listeners: [], on: vi.fn((type, filter, callback) => { channel.listeners.push({ type, filter, callback }); return channel; }), subscribe: vi.fn(callback => { channel.status = callback; return channel; }) };
      channels.push(channel); return channel;
    }),
  };
  const onRefresh = vi.fn(), onTableChange = vi.fn(), onStatus = vi.fn();
  const subscription = subscribeProductionRefresh(client, { channelName: 'legacy', sectorId, onRefresh, onTableChange, onStatus });
  const receive = tables => channels[1].listeners[0].callback({ payload: { version: 1, tables } });
  return { client, channels, subscription, onRefresh, onTableChange, onStatus, receive };
}
afterEach(() => { vi.useRealTimers(); });
describe('production refresh transport', () => {
  it('keeps existing subscriptions until the authorized private channel has joined', async () => {
    const f = fixture();
    await vi.waitFor(() => expect(f.channels).toHaveLength(2));
    expect(f.client.removeChannel).not.toHaveBeenCalled();
    expect(f.channels[1].options.config.private).toBe(true);
    f.channels[1].status('SUBSCRIBED');
    expect(f.client.removeChannel).toHaveBeenCalledWith(f.channels[0]);
    f.channels[0].listeners[0].callback({ table: 'production_entries' });
    expect(f.onTableChange).not.toHaveBeenCalled();
    f.subscription.stop();
  });
  it('coalesces continuous events at a fixed cadence without starving the trailing refresh', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-13T16:00:00Z'));
    const f = fixture(); await vi.advanceTimersByTimeAsync(0); f.channels[1].status('SUBSCRIBED');
    f.receive(['production_entries', 'secret_table']); await vi.advanceTimersByTimeAsync(0);
    expect(f.onRefresh.mock.calls[0][0]).toEqual(['production_entries']);
    for (let i = 0; i < 49; i++) { f.receive(['production_lots']); await vi.advanceTimersByTimeAsync(100); }
    expect(f.onRefresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(f.onRefresh.mock.calls.at(-1)[0]).toEqual(['production_lots']);
    expect(f.onRefresh).toHaveBeenCalledTimes(2); f.subscription.stop();
  });
  it('ignores late callbacks and pending refreshes after logout or sector change', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-13T16:00:00Z'));
    const f = fixture(); await vi.advanceTimersByTimeAsync(0); f.channels[1].status('SUBSCRIBED');
    f.receive(['production_entries']); f.subscription.stop(); f.receive(['production_lots']);
    await vi.advanceTimersByTimeAsync(10000); expect(f.onRefresh).not.toHaveBeenCalled();
    expect(f.client.removeChannel).toHaveBeenCalledTimes(2);
  });
  it('rejects a capability for another sector and keeps authoritative recovery', async () => {
    const f = fixture({ transport: 'sector_broadcast_v1', topic: 'production:sector:bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' });
    await Promise.resolve(); await Promise.resolve(); expect(f.channels).toHaveLength(1);
    f.channels[0].listeners[0].callback({ table: 'production_entries' }); expect(f.onTableChange).toHaveBeenCalledTimes(1); f.subscription.stop();
  });
  it('does not deliver payloads from a private channel that failed authorization', async () => {
    const f = fixture(); await vi.waitFor(() => expect(f.channels).toHaveLength(2));
    f.channels[1].status('CHANNEL_ERROR'); f.receive(['production_entries']);
    expect(f.onRefresh).not.toHaveBeenCalled(); expect(f.client.removeChannel).toHaveBeenCalledWith(f.channels[1]); f.subscription.stop();
  });
});
