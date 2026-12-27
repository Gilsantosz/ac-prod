// Prova curta: a mesma peça passa por um posto de cada etapa do seu roteiro.
import { readFileSync } from 'node:fs'; import { homedir } from 'node:os'; import { chromium } from 'playwright';
import { POSTOS, alvo } from './config.mjs'; import { abrirPosto, ler } from './posto.mjs';
const pasta = `${homedir()}/.leoflow/fabrica-lotes-${alvo}`, plano = JSON.parse(readFileSync(`${pasta}/plano-${process.argv[2] || '01'}.json`));
const peca = plano.filter(p => p.rota.length === 5 && p.l <= Number(process.argv[3] || 6)).at(-1), navegador = await chromium.launch();
for (const etapa of peca.rota) {
  const posto = POSTOS.find(p => p.etapa === etapa), falhas = new Set(), t = Date.now();
  try {
    const aberto = await abrirPosto(navegador, posto, { aoFalhar: f => falhas.add(f) }), abriu = Date.now() - t;
    const leitura = await ler(aberto, peca.codigo); await aberto.pagina.waitForTimeout(2500);
    await aberto.pagina.screenshot({ path: `${pasta}/prova-${posto.id}.png` });
    console.log(posto.id, etapa, `abriu em ${abriu} ms`, JSON.stringify(leitura), [...falhas].join('; ')); await aberto.contexto.close();
  } catch (e) {
    const p = navegador.contexts().at(-1)?.pages()[0]; await p?.screenshot({ path: `${pasta}/prova-${posto.id}.png` });
    console.log(posto.id, etapa, 'FALHOU', String(e.message).slice(0, 400), [...falhas].join('; '));
  }
}
await navegador.close();
