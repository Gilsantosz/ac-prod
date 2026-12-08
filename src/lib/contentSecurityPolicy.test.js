import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEGACY_PRODUCTION_PROJECT_REF, PRODUCTION_PROJECT_REF, TEST_PROJECT_REF } from '@/lib/runtimeEnvironment';

const indexHtml = readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');

function contentSecurityPolicy() {
  const document = new DOMParser().parseFromString(indexHtml, 'text/html');
  return document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || '';
}

describe('Content Security Policy', () => {
  it('permite a prévia local do PDF sem autorizar molduras remotas', () => {
    const directives = new Map(contentSecurityPolicy().split(';').map(part => {
      const [name, ...sources] = part.trim().split(/\s+/);
      return [name, sources];
    }));
    expect(directives.get('frame-src')).toEqual(['blob:']);
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('script-src')).not.toContain('blob:');
  });

  it.each([
    ['produção', `${PRODUCTION_PROJECT_REF}.hstgr.cloud`],
    ['produção anterior (prazo de rollback)', `${LEGACY_PRODUCTION_PROJECT_REF}.supabase.co`],
    ['teste isolado', `${TEST_PROJECT_REF}.supabase.co`],
  ])('autoriza conexões HTTPS e Realtime do Supabase de %s', (_environment, host) => {
    const policy = contentSecurityPolicy();

    expect(policy).toContain(`https://${host}`);
    expect(policy).toContain(`wss://${host}`);
  });

  it('permite o gateway próprio de WhatsApp sem liberar origens arbitrárias', () => {
    const connections = contentSecurityPolicy().split(';').find(part => part.trim().startsWith('connect-src')).trim().split(/\s+/).slice(1);
    expect(connections).toContain('https://leoflow-whatsapp-pilot.gilsantos-pereira.workers.dev');
    expect(connections).not.toContain('https:');
    expect(connections).not.toContain('*');
  });

  it('permite só as duas portas locais do Zebra Browser Print para a impressão direta', () => {
    const connections = contentSecurityPolicy().split(';').find(part => part.trim().startsWith('connect-src')).trim().split(/\s+/).slice(1);
    const local = connections.filter(source => /127\.0\.0\.1|localhost|^http:/.test(source));
    expect(local).toEqual(['http://127.0.0.1:9100', 'https://127.0.0.1:9101']);
    expect(connections).not.toContain('http:');
  });
});

