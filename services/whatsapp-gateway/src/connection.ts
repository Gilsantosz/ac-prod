import makeWASocket, { createAuthenticationState, setLoggerSink, type HostStoreCallbacks } from '@oxidezap/baileyrs/host';
import { initSync } from '@oxidezap/whatsapp-rust-bridge/host';
import wasm from './bridge.wasm';
import { currentClientRevision } from './client-revision';

// Raw library diagnostics may contain JIDs or protocol secrets. Application logs
// report only our finite state and numeric disconnect codes.
setLoggerSink((_line, delivered) => delivered());
const silent = { level: 'silent', child: () => silent, trace() {}, debug() {}, info() {}, warn() {}, error() {} };
let initialized = false;

export async function openConnection(store: HostStoreCallbacks, allowPairing: boolean) {
  if (!initialized) { initSync({ module: wasm }); initialized = true; }
  const auth = await createAuthenticationState(store);
  if (!allowPairing && !auth.creds.registered) return null;
  // The package default (1035194821) and any fixed revision age out: WhatsApp
  // answers 405 "Client outdated" and no QR is issued. See client-revision.ts.
  const { revision, source } = await currentClientRevision();
  console.log(JSON.stringify({ event: 'whatsapp_client_revision', revision, source }));
  return makeWASocket({
    auth, logger: silent,
    version: [2, 3000, revision],
    browser: ['LeoFlow', 'Chrome', '1.0.0'],
    printQRInTerminal: false, markOnlineOnConnect: false,
    syncFullHistory: false, downloadHistory: false,
    shouldSyncHistoryMessage: () => false,
    defaultQueryTimeoutMs: 20_000,
  });
}
