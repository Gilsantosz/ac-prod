// Importa os lotes completos pela tela /pcp (plano + imagens + planilha de carga), um lote por vez, como administrador.
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { chromium } from 'playwright';
import { SITE, adminDoAlvo, alvo } from './config.mjs';

const origem = `${homedir()}/.leoflow/lotes-usuario`, completos = `${homedir()}/.leoflow/lotes-completos`, lotes = process.argv.slice(2);
const hora = () => new Date().toLocaleTimeString('pt-BR'), admin = adminDoAlvo(), navegador = await chromium.launch(), contexto = await navegador.newContext({ viewport: { width: 1440, height: 1000 } }), pagina = await contexto.newPage();
const falhas = new Map(); pagina.on('response', async r => { if (r.status() >= 400) { const k = `${r.status()} ${r.request().method()} ${new URL(r.url()).pathname.replace(/[0-9a-f-]{36}|[A-Z]{3}\d{8}\w?.*/g, '*')}`; if (!falhas.has(k)) console.log(hora(), 'recusa', k, (await r.text().catch(() => '')).slice(0, 240)); falhas.set(k, (falhas.get(k) || 0) + 1); } });
pagina.on('pageerror', e => console.log(hora(), 'erro de tela', String(e.message).slice(0, 200)));
await pagina.goto(`${SITE}/pcp`); await pagina.locator('input[type=email]').fill(admin.email); await pagina.locator('input[type=password]').fill(admin.senha); await pagina.locator('input[type=password]').press('Enter');
await pagina.waitForURL(u => !/login|entrar/.test(u.pathname), { timeout: 60_000 }); await pagina.waitForTimeout(5000);
// Com mais de um setor (como na produção), o administrador escolhe o LSM ao entrar.
const escolha = pagina.getByText('Escolha o setor de trabalho');
if (await escolha.isVisible().catch(() => false)) { await pagina.getByRole('button', { name: /Entrar no setor LSM/i }).click(); await escolha.waitFor({ state: 'hidden', timeout: 30_000 }); await pagina.waitForTimeout(3000); }
await pagina.goto(`${SITE}/pcp`);
for (const lote of lotes) {
  const csv = readdirSync(completos).find(x => x.endsWith(`_${lote}.csv`)), imagens = readdirSync(`${origem}/${lote}/Imagens_Promob`).map(x => `${origem}/${lote}/Imagens_Promob/${x}`);
  const inicio = Date.now(), seg = () => `${Math.round((Date.now() - inicio) / 1000)}s`, foto = n => pagina.screenshot({ path: `${completos}/${alvo}-${lote}-${n}.png`, fullPage: true });
  await pagina.getByLabel('Selecionar plano e imagens').setInputFiles([`${completos}/${csv}`, ...imagens], { timeout: 300_000 });
  await pagina.getByLabel('Planilha de carga', { exact: true }).setInputFiles(`${completos}/CARGAS_90001_90002_90003.xlsx`);
  const botao = pagina.getByRole('button', { name: /Importar \d+ Arquivo|Retomar importação/i }).last(); await botao.waitFor({ timeout: 600_000 });
  for (let i = 0; i < 300 && await botao.isDisabled(); i += 1) await pagina.waitForTimeout(1000);
  console.log(hora(), lote, 'prévia pronta em', seg(), (await pagina.locator('.pcp-import-readiness').innerText()).replace(/\s+/g, ' ').slice(0, 260), '|', (await pagina.getByText(/pedido\(s\) do plano/).innerText().catch(() => 'sem cruzamento de carga')));
  await foto('1-previa'); await botao.click();
  const fim = pagina.getByText('Carregamento completo').first(); let ultimo = '';
  while (!await fim.isVisible().catch(() => false)) {
    if (Date.now() - inicio > 50 * 60_000) { console.log(hora(), lote, 'passou de 50 min'); break; }
    const texto = (await pagina.locator('[role=progressbar], progress').evaluateAll(b => b.map(x => `${x.getAttribute('aria-label') || x.parentElement?.innerText || ''} ${x.getAttribute('aria-valuenow') ?? x.value ?? ''}`).join(' | ')).catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
    const erro = await pagina.locator('[role=alert]').first().innerText().catch(() => ''); if (erro) { console.log(hora(), lote, 'ALERTA', erro.slice(0, 300)); }
    const retomar = pagina.getByRole('button', { name: /^Retomar importação/i }).last(); if (await retomar.isVisible().catch(() => false) && await retomar.isEnabled().catch(() => false)) { console.log(hora(), lote, 'retomando'); await retomar.click().catch(() => {}); }
    if (texto !== ultimo) console.log(hora(), lote, seg(), texto); ultimo = texto; await pagina.waitForTimeout(15_000);
  }
  console.log(hora(), lote, 'terminou em', seg()); await foto('2-fim');
}
console.log('recusas', JSON.stringify([...falhas])); await navegador.close();
