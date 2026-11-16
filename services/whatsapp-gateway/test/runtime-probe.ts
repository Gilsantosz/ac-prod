import { DurableObject } from 'cloudflare:workers';
import { createProtocolStore } from '../src/storage';
import { createAuthenticationState, setLoggerSink } from '@oxidezap/baileyrs/host';
import { initSync } from '@oxidezap/whatsapp-rust-bridge/host';
import wasm from '../src/bridge.wasm';

setLoggerSink((_line, delivered) => delivered());
export class RuntimeProbe extends DurableObject {
  async fetch() {
    initSync({ module: wasm });
    const store = createProtocolStore(this.ctx.storage);
    let auth = await createAuthenticationState(store);
    // Bootstrap alone does not persist an unpaired account. Seed the minimal
    // documented native device record to test hydration, without claiming a
    // real pairing or contacting WhatsApp from an automated test.
    if (!await store.get('device', 'device')) {
      await store.set('device', 'device', new TextEncoder().encode(JSON.stringify({
        noise_key: [...auth.creds.noiseKey.private, ...auth.creds.noiseKey.public],
        pn: { user: '5511999990000', server: 's.whatsapp.net', device: 1 },
      })));
      auth = await createAuthenticationState(store);
    }
    return Response.json({ publicKey: [...auth.creds.noiseKey.public], registered: auth.creds.registered });
  }
}
export default {
  fetch(request: Request, env: { PROBE: DurableObjectNamespace }) {
    return env.PROBE.getByName('runtime-probe').fetch(request);
  },
};
