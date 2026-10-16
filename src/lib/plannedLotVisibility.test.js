import { it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

it('authorizes planned lot routes within page, cell and sector scope and restores the exact rollback', async () => {
  await promisify(execFile)(process.execPath, ['tests/lot-loading/planned-visibility.mjs'], {
    cwd: process.cwd(), timeout: 30000,
  });
}, 30000);
