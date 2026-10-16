import { it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

it('validates consultation classification, counting, pagination and client scope isolation', async () => {
  await promisify(execFile)(process.execPath,
    ['--experimental-vm-modules', 'tests/order-consultation/check.mjs'],
    { cwd: process.cwd(), timeout: 30000 });
}, 30000);

it('keeps PCP source consultation bounded by authorized lots and sector without repeated scalar authorization', async () => {
  await promisify(execFile)(process.execPath,
    ['tests/order-consultation/item-source-access-database.mjs',
      'supabase/migrations/20261016212243_consultation_item_source_read_performance.sql'],
    { cwd: process.cwd(), timeout: 30000 });
}, 30000);
