import { it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve } from 'node:path';

it('preserves sector authorization and exact rollback with indexed write lookups', async () => {
  await promisify(execFile)(process.execPath, ['tests/sectors/workspace-write-lineage.test.mjs'], {
    cwd: process.cwd(), timeout: 60000,
    env: { ...process.env, PGLITE_MODULE: resolve(process.cwd(), 'node_modules/@electric-sql/pglite/dist/index.js') },
  });
}, 60000);
