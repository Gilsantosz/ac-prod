import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const repo = process.cwd();
const workflow = readFileSync(path.join(repo, '.github/workflows/deploy.yml'), 'utf8');
const release = '20260927_dashboard_sectors_v1';
const gateName = 'Confirmar release de setores do painel';
const job = (name) => workflow.match(new RegExp(`^  ${name}:\\n[\\s\\S]*?(?=^  [a-z][a-z-]*:|$(?![\\s\\S]))`, 'm'))?.[0] || '';
const databaseJob = job('database-release');
const gate = databaseJob.split(`      - name: ${gateName}\n`)[1]?.split('\n      - name: ')[0] || '';
const script = gate.split('        run: |\n')[1]?.split('\n').map((line) => line.replace(/^ {10}/, '')).join('\n') || '';
const scratchDirectories = [];

// Execute the actual workflow step with curl replaced by a local fixture.
// This checks shell failure propagation and Python validation without any
// network request, database mutation, real token or workflow secret.
function runGate(body, curlExit = 0) {
  const scratch = mkdtempSync(path.join(tmpdir(), 'sector-release-contract-'));
  scratchDirectories.push(scratch);
  const argumentsFile = path.join(scratch, 'curl-args.txt');
  writeFileSync(path.join(scratch, 'curl'), '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$GATE_CURL_ARGS"\nprintf \'%s\' "$GATE_FIXTURE_BODY"\nexit "$GATE_CURL_EXIT"\n', { mode: 0o700 });
  const result = spawnSync('bash', ['-c', script], {
    encoding: 'utf8', timeout: 10000,
    env: {
      PATH: `${scratch}:${process.env.PATH}`,
      TMPDIR: scratch,
      SUPABASE_URL: 'https://fixture.supabase.co',
      SUPABASE_ANON_KEY: 'public-fixture-key',
      REQUIRED_SECTOR_RELEASE_VERSION: release,
      GATE_CURL_ARGS: argumentsFile,
      GATE_FIXTURE_BODY: typeof body === 'string' ? body : JSON.stringify(body),
      GATE_CURL_EXIT: String(curlExit),
    },
  });
  return { ...result, arguments: readFileSync(argumentsFile, 'utf8').trim().split('\n') };
}

afterEach(() => scratchDirectories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

describe('publicação exige o release de setores no banco', () => {
  it('executa a verificação no job obrigatório entre configuração e build/publicação', () => {
    expect(workflow).toContain(`REQUIRED_SECTOR_RELEASE_VERSION: "${release}"`);
    expect(databaseJob).toContain('needs: [quality]');
    expect(databaseJob.indexOf(gateName)).toBeGreaterThan(databaseJob.indexOf('Validar configuração pública obrigatória'));
    expect(gate).toContain('SUPABASE_URL: ${{ env.PROD_SUPABASE_URL }}');
    expect(gate).toContain('SUPABASE_ANON_KEY: ${{ env.PROD_SUPABASE_ANON_KEY }}');
    expect(gate).not.toMatch(/continue-on-error|\n\s*if:/);
    expect(job('build')).toContain('needs: [database-release]');
    expect(job('deploy')).toContain('needs: [build]');
    for (const name of ['database-release', 'build', 'deploy']) {
      expect(job(name)).toContain("if: github.event_name != 'pull_request'");
      expect(job(name)).not.toMatch(/continue-on-error|always\(\)|!cancelled\(\)/);
    }
    expect(script).toContain('set -euo pipefail');
    expect(spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' }).status).toBe(0);
  });

  it('consulta somente o RPC mínimo com credencial pública e libera a versão exata pronta', () => {
    const result = runGate({ ready: true, release_version: release });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain(`DASHBOARD_SECTOR_RELEASE_OK release=${release}`);
    expect(result.arguments).toEqual([
      '--fail', '--silent', '--show-error', '--retry', '4', '--retry-delay', '5', '--retry-all-errors', '--connect-timeout', '10', '--max-time', '30',
      '--request', 'POST', '--header', 'apikey: public-fixture-key',
      '--header', 'Authorization: Bearer public-fixture-key', '--header', 'Content-Type: application/json',
      '--data', '{}', 'https://fixture.supabase.co/rest/v1/rpc/get_dashboard_sector_release_v1',
    ]);
  });

  it.each([
    { ready: false, release_version: release },
    { ready: 'true', release_version: release },
    { ready: 1, release_version: release },
    { ready: true, release_version: 'older_sector_release' },
    { ready: true },
    {}, null, [], [{ ready: true, release_version: release }], 'not-json',
  ].map((payload) => ({ payload })))('bloqueia marcador ausente, inválido ou incompatível: $payload', ({ payload }) => {
    const result = runGate(payload);
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain('DASHBOARD_SECTOR_RELEASE_OK');
  });

  it.each([7, 22, 28])('não publica após falha HTTP, rede ou timeout do curl: %s', (code) => {
    const result = runGate({ ready: true, release_version: release }, code);
    expect(result.status).toBe(code);
    expect(result.stdout).not.toContain('DASHBOARD_SECTOR_RELEASE_OK');
  });
});
