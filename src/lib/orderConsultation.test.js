import { it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

it('validates consultation classification, counting, pagination and client scope isolation', async () => {
  await promisify(execFile)(process.execPath,
    ['--experimental-vm-modules', 'tests/order-consultation/check.mjs'],
    { cwd: process.cwd(), timeout: 30000 });
}, 30000);
