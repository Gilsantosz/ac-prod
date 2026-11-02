import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { auditDateRange } from './auditDateRange.mjs';
it('includes the full last calendar day and validates impossible or inverted dates', () => {
  expect(auditDateRange('2026-10-31', '2026-10-31')).toEqual({ start: new Date('2026-10-31T00:00:00').toISOString(), end: new Date('2026-11-01T00:00:00').toISOString() });
  expect(() => auditDateRange('', '2026-02-30')).toThrow('data válida');
  expect(() => auditDateRange('2026-10-31', '2026-10-01')).toThrow('data final');
});
it('does not include next-day records after a midnight daylight-saving transition', () => {
  const code = `import {auditDateRange} from ${JSON.stringify(pathToFileURL(resolve('src/lib/auditDateRange.mjs')).href)};process.stdout.write(JSON.stringify(auditDateRange('2026-09-06','2026-09-06')));`;
  const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, TZ: 'America/Santiago' }, encoding: 'utf8' }));
  expect(result).toEqual({ start: '2026-09-06T04:00:00.000Z', end: '2026-09-07T03:00:00.000Z' });
});
