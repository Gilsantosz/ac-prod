import { defineConfig } from 'vitest/config';
import { cloudflareTest } from '@cloudflare/vitest-plugin';

export default defineConfig({
  plugins: [cloudflareTest({
    wrangler: { configPath: './wrangler.jsonc' },
    miniflare: { bindings: { ADMIN_TOKEN: 'local-test-only-32-characters-long-secret', PILOT_PHONE: '5511999990000', WHATSAPP_SCHEDULE_SECRET: 'local-scheduler-only-32-characters-long-secret' } },
  })],
  test: { include: ['test/**/*.test.ts'], testTimeout: 20_000 },
});
