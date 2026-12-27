// Lote já importado: põe as imagens e as cargas pelos caminhos próprios da tela (aba "Lote já importado" e Histórico).
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { chromium } from 'playwright';
import { SITE, acessos, adminDoAlvo, alvo } from './config.mjs';
import { entrarNoSite } from './posto.mjs';

const lote = process.argv[2], completos = `${homedir()}/.leoflow/lotes-completos`, pasta = `${homedir()}/.leoflow/lotes-usuario/${lote}/Imagens_Promob`;
const navegador = await chromium.launch(), pagina = await (await navegador.newContext({ viewport: { width: 1440, height: 1000 } })).newPage(), hora = () => new Date().toLocaleTimeString('pt-BR'); acessos();
pagina.on('response', async r => { if (r.status() >= 400) console.log(hora(), 'recusa', r.status(), new URL(r.url()).pathname.slice(0, 90), (await r.text().catch(() => '')).slice(0, 160)); });
await entrarNoSite(pagina, adminDoAlvo(), '/pcp'); await pagina.waitForTimeout(3000);
if (!process.argv.includes('--so-cargas')) {
  await pagina.getByRole('button', { name: 'Lote já importado' }).click(); await pagina.getByLabel('Lote das imagens').fill(lote); await pagina.getByRole('button', { name: 'Buscar lote' }).click();
  const seletor = pagina.getByLabel('Importação das imagens'); await seletor.waitFor({ timeout: 30_000 });
  const opcoes = await seletor.locator('option').evaluateAll(o => o.map(x => ({ v: x.value, t: x.textContent }))); console.log(opcoes.map(o => o.t).join(' || '));
  await seletor.selectOption(opcoes.filter(o => o.v).at(process.argv.includes('--segunda') ? 1 : -1).v); await pagina.waitForTimeout(1500); await pagina.getByText('Consultando imagens e peças').waitFor({ state: 'hidden', timeout: 120_000 }); await pagina.waitForTimeout(2000);
  await pagina.getByLabel('Selecionar pasta de imagens').setInputFiles(pasta, { timeout: 300_000 });
  const salvar = pagina.getByRole('button', { name: 'Salvar imagens neste lote' }); for (let i = 0; i < 120 && await salvar.isDisabled(); i += 1) await pagina.waitForTimeout(1000);
  console.log(hora(), readdirSync(pasta).length, 'imagens;', await pagina.getByText(/correspondências encontradas/).innerText().catch(() => 'sem correspondência')); await salvar.click();
  for (let i = 0; i < 160; i += 1) { await pagina.waitForTimeout(15_000); if (await pagina.getByText(/As imagens foram confirmadas/).first().isVisible().catch(() => false)) break; const b = pagina.getByRole('button', { name: 'Retomar envio de imagens' }); if (await b.isEnabled().catch(() => false)) { console.log(hora(), 'retomando o envio'); await b.click(); } }
  await pagina.screenshot({ path: `${completos}/${alvo}-${lote}-imagens.png`, fullPage: true }); console.log(hora(), 'imagens terminaram');
}
await pagina.goto(`${SITE}/pcp/historico`); await pagina.waitForTimeout(5000); await pagina.screenshot({ path: `${completos}/${alvo}-historico.png`, fullPage: true });
const vincular = pagina.getByRole('button', { name: new RegExp(`^Vincular cargas do lote ${lote}`) }).last();
if (await vincular.isVisible().catch(() => false)) {
  await vincular.click(); await pagina.getByLabel('Planilha de carga', { exact: true }).setInputFiles(`${completos}/CARGAS_90001_90002_90003.xlsx`);
  const confirmar = pagina.getByRole('dialog').getByRole('button', { name: 'Vincular cargas' }); for (let i = 0; i < 60 && await confirmar.isDisabled(); i += 1) await pagina.waitForTimeout(500);
  await confirmar.click(); console.log(hora(), 'cargas:', await pagina.getByText(/pedido\(s\) com carga atualizada|já estavam vinculadas/).innerText({ timeout: 60_000 }).catch(e => `sem confirmação: ${e.message.slice(0, 80)}`));
} else console.log(hora(), 'cargas: botão não apareceu para o lote', lote);
await navegador.close();
