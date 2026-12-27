// Gera os arquivos do PCP (um lote por máquina de corte) e importa pela tela /pcp com o login do administrador.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { chromium } from 'playwright';
import { SITE, adminDoAlvo, alvo } from './config.mjs';

const LOTES = 6, PECAS = Number(process.env.FABRICA_PECAS || 200), pasta = `${homedir()}/.leoflow/fabrica-lotes-${alvo}`;
const rodada = process.argv[2]; // 2 dígitos: distingue cada ensaio e evita repetir código de barras
if (!/^\d{2}$/.test(rodada || '')) throw new Error('Informe a rodada com 2 dígitos. Ex.: node lotes.mjs 01');
mkdirSync(pasta, { recursive: true, mode: 0o700 });

// Toda peça passa por corte e borda; as demais etapas se dividem como numa fábrica de móveis.
const roteiro = i => ['CORTAR', 'BORDEAR', ...(i % 3 === 0 ? ['FURAR'] : []), ...(i % 3 === 1 || i % 12 === 0 ? ['USI ESPECIAL'] : []), ...(i % 6 === 2 || i % 12 === 0 ? ['MARCENARIA'] : [])];
const ETAPA = { CORTAR: 'cut', BORDEAR: 'edge', FURAR: 'drill', 'USI ESPECIAL': 'usi_especial', MARCENARIA: 'joinery' };
const nomes = ['LATERAL ESQUERDA', 'LATERAL DIREITA', 'BASE', 'TAMPO', 'PORTA', 'PRATELEIRA', 'FUNDO', 'GAVETA'];
const plano = [], arquivos = [];
for (let l = 1; l <= LOTES; l += 1) {
  const codigo = `CARGA${rodada}L${l}`, linhas = [];
  for (let i = 0; i < PECAS; i += 1) {
    const barras = `9${rodada}${l}${String(i + 1).padStart(4, '0')}`, rota = roteiro(i), f = Array(33).fill('');
    const pedido = `${rodada}${l}${String(Math.floor(i / 40) + 1).padStart(3, '0')}`;
    Object.assign(f, { 0: 'PCP', 1: 'S', 2: `CLIENTE CARGA ${l}`, 5: '720', 6: '550', 7: '18', 8: 'M', 10: 'MDF BRANCO TX 18MM', 11: nomes[i % 8], 12: String(i + 1), 13: `C${rodada}${l}${String(i + 1).padStart(4, '0')}`, 14: barras, 21: 'BRANCO', 24: barras, 25: codigo, 26: rota.join('-'), 28: pedido });
    linhas.push(f.map(v => `"${v}"`).join('\t'));
    plano.push({ codigo: barras, lote: codigo, l, rota: rota.map(r => ETAPA[r]) });
  }
  const arquivo = `${pasta}/LOTE-${codigo}.txt`; writeFileSync(arquivo, `${linhas.join('\r\n')}\r\n`); arquivos.push(arquivo);
}
writeFileSync(`${pasta}/plano-${rodada}.json`, JSON.stringify(plano));
if (process.argv.includes('--so-gerar')) { console.log(arquivos.join('\n')); process.exit(0); }

const admin = adminDoAlvo(), navegador = await chromium.launch(), pagina = await navegador.newPage({ viewport: { width: 1440, height: 900 } });
const falhas = []; pagina.on('response', r => { if (r.status() >= 400) falhas.push(`${r.status()} ${new URL(r.url()).pathname}`); });
await pagina.goto(`${SITE}/pcp`); await pagina.locator('input[type=email]').fill(admin.email); await pagina.locator('input[type=password]').fill(admin.senha); await pagina.locator('input[type=password]').press('Enter');
await pagina.waitForLoadState('networkidle').catch(() => {}); await pagina.waitForTimeout(4000);
const setor = pagina.getByRole('button', { name: /LSM/ }).first(); if (!new URL(pagina.url()).pathname.startsWith('/pcp') && await setor.isVisible().catch(() => false)) await setor.click();
await pagina.goto(`${SITE}/pcp`);
await pagina.locator('input[type=file]').first().setInputFiles(arquivos, { timeout: 60_000 });
const inicio = Date.now(), botao = pagina.getByRole('button', { name: /Importar \d+ Arquivo/i }); await botao.click({ timeout: 60_000 });
await pagina.getByText(/importad[oa]s? com sucesso|importação concluída|conclu[ií]d/i).first().waitFor({ timeout: 600_000 }).catch(() => {});
await pagina.waitForTimeout(3000); await pagina.screenshot({ path: `${pasta}/importacao-${rodada}.png` });
console.log(JSON.stringify({ alvo, lotes: LOTES, pecas: plano.length, segundos: Math.round((Date.now() - inicio) / 1000), falhas: [...new Set(falhas)] }));
await navegador.close();
