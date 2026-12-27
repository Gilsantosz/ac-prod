// Navega pelas páginas com um usuário de cada perfil e anota as consultas REAIS que cada página faz ao banco.
// Só leituras entram na gravação; o ensaio as repete com os 40 usuários, cada um com o próprio login.
import { writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { chromium } from 'playwright';
import { API, acessos, alvo } from './config.mjs';
import { entrarNoSite } from './posto.mjs';

const PAGINAS = ['/', '/consulta-pedidos', '/rastreabilidade', '/acompanhamento-lotes', '/integridade-lote', '/pcp/historico', '/embalagem', '/expedicao', '/marcenaria', '/alertas-mes', '/reposicao', '/central-turno', '/resumo-diario', '/oee', '/relatorios', '/ocorrencias', '/qualidade', '/gamificacao', '/celulas-metas', '/operadores'];
const LEITURA = /^(get|list|search|fetch|count|resolve|read|find|load|consult|current|has|can|check)_/i, navegador = await chromium.launch(), gravacao = {}, fora = new Map(), recusas = new Map();
for (const [papel, id] of [['manager', 'consulta01'], ['supervisor', 'consulta09'], ['operator', 'consulta21']]) {
  const contexto = await navegador.newContext({ viewport: { width: 1366, height: 850 } }), pagina = await contexto.newPage(); let atual = null;
  pagina.on('response', async r => {
    const q = r.request(), u = new URL(r.url()); if (!r.url().startsWith(API) || !/^\/(rest|functions)\/v1\//.test(u.pathname) || q.method() === 'OPTIONS') return;
    const rota = u.pathname.replace(/^\/(rest|functions)\/v1\//, ''), rpc = rota.replace(/^rpc\//, '');
    if (r.status() >= 400) recusas.set(`${papel} ${atual} ${r.status()} ${rota} ${(await r.text().catch(() => '')).slice(0, 140)}`, 1);
    const leitura = u.pathname.startsWith('/rest/') && (['GET', 'HEAD'].includes(q.method()) || (q.method() === 'POST' && rota.startsWith('rpc/') && LEITURA.test(rpc)));
    if (!leitura) { fora.set(`${q.method()} ${rota}`, (fora.get(`${q.method()} ${rota}`) || 0) + 1); return; }
    if (r.status() >= 400 || !atual) return;
    const h = q.headers(), extra = Object.fromEntries(['prefer', 'range', 'range-unit', 'accept', 'accept-profile', 'content-profile', 'x-client-info'].filter(k => h[k]).map(k => [k, h[k]]));
    gravacao[papel][atual].push({ metodo: q.method(), caminho: u.pathname + u.search, corpo: q.postData() || undefined, extra });
  });
  gravacao[papel] = {}; await entrarNoSite(pagina, acessos().contas[id], '/consulta-pedidos');
  for (const p of PAGINAS) {
    gravacao[papel][p] = []; atual = p;
    await pagina.goto(new URL(p, pagina.url()).href, { timeout: 60_000 }).catch(() => {}); await pagina.waitForTimeout(6000);
    if (new URL(pagina.url()).pathname !== p) { delete gravacao[papel][p]; atual = null; continue; } // perfil sem acesso à página
    if (p === '/consulta-pedidos') { const busca = pagina.locator('input[type=search], input[placeholder*="edido" i], input[placeholder*="usc" i]').first(); if (await busca.isVisible().catch(() => false)) { await busca.fill('901008'); await busca.press('Enter'); await pagina.waitForTimeout(5000); } }
    atual = null;
  }
  console.log(papel, 'páginas', Object.keys(gravacao[papel]).length, 'consultas', Object.values(gravacao[papel]).flat().length, 'abertas:', Object.keys(gravacao[papel]).join(' ')); await contexto.close();
}
writeFileSync(`${homedir()}/.leoflow/fabrica-consultas-${alvo}.json`, JSON.stringify(gravacao), { mode: 0o600 });
console.log('fora da repetição (gravam algo):', [...fora].map(([k, v]) => `${k}×${v}`).join(', ')); console.log('recusas:', [...recusas.keys()].join('\n  ') || 'nenhuma'); await navegador.close();
