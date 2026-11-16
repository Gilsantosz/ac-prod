import makeWASocket, { createAuthenticationState, setLoggerSink, type HostStoreCallbacks } from '@oxidezap/baileyrs/host';
import { initSync } from '@oxidezap/whatsapp-rust-bridge/host';
import wasm from './bridge.wasm';

// Raw library diagnostics may contain JIDs or protocol secrets. Application logs
// report only our finite state and numeric disconnect codes.
setLoggerSink((_line, delivered) => delivered());
const silent = { level: 'silent', child: () => silent, trace() {}, debug() {}, info() {}, warn() {}, error() {} };
let initialized = false;

export async function openConnection(store: HostStoreCallbacks, allowPairing: boolean) {
  if (!initialized) { initSync({ module: wasm }); initialized = true; }
  const auth = await createAuthenticationState(store);
  if (!allowPairing && !auth.creds.registered) return null;
  return makeWASocket({
    auth, logger: silent,
    // Upstream's Cloudflare example uses this revision after WhatsApp rejected
    // the package default (1035194821). Keep pinned and verify with real pairing.
    version: [2, 3000, 1043857760],
    browser: ['LeoFlow', 'Chrome', '1.0.0'],
    printQRInTerminal: false, markOnlineOnConnect: false,
    syncFullHistory: false, downloadHistory: false,
    shouldSyncHistoryMessage: () => false,
    defaultQueryTimeoutMs: 20_000,
  });
}
