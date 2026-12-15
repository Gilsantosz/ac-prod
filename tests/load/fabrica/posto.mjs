// Um operador simulado: entra no sistema, identifica a dupla e lê peças pela tela /coleta, num navegador de verdade.
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { SITE, TURNO, acessos, alvo } from './config.mjs';

// Cada posto guarda o próprio navegador, como o computador da máquina: se cair, volta com a mesma equipe.
const sessoes = `${homedir()}/.leoflow/fabrica-sessoes-${alvo}`; mkdirSync(sessoes, { recursive: true, mode: 0o700 });

export async function entrarNoSite(pagina, conta, caminho) {
  await pagina.goto(`${SITE}${caminho}`, { timeout: 60_000 });
  const email = pagina.locator('input[type=email]');
  if (await email.waitFor({ timeout: 8000 }).then(() => true, () => false)) {
    await email.fill(conta.email); await pagina.locator('input[type=password]').fill(conta.senha); await pagina.locator('input[type=password]').press('Enter');
    await email.waitFor({ state: 'detached', timeout: 60_000 }); await pagina.waitForTimeout(1500);
    if (!pagina.url().endsWith(caminho)) await pagina.goto(`${SITE}${caminho}`, { timeout: 60_000 });
  }
}

export async function abrirPosto(navegador, posto, { aoFalhar = () => {} } = {}) {
  const dados = acessos(), arquivo = `${sessoes}/${posto.id}.json`;
  const contexto = await navegador.newContext({ viewport: { width: 1280, height: 800 }, ...(existsSync(arquivo) ? { storageState: arquivo } : {}) }), pagina = await contexto.newPage();
  pagina.on('response', r => { if (r.status() >= 400) aoFalhar(`${r.status()} ${new URL(r.url()).pathname}`); });
  pagina.on('pageerror', e => aoFalhar(`erro de tela: ${String(e.message).slice(0, 120)}`));
  await entrarNoSite(pagina, dados.contas[posto.id], '/coleta');
  const entrada = pagina.locator('.lf-production-input').first(), nome = pagina.locator('#op-name');
  await Promise.race([entrada.waitFor({ timeout: 60_000 }), nome.waitFor({ timeout: 60_000 })]);
  if (await nome.isVisible()) {
    await nome.fill(`${posto.id}.a`); await pagina.locator('#op-reg').fill(dados.operadores[`${posto.id}.a`]);
    await pagina.getByRole('button', { name: /Adicionar colaborador/i }).click();
    await pagina.getByLabel('Nome/login do colaborador 2').fill(`${posto.id}.b`); await pagina.getByLabel('Matrícula do colaborador 2').fill(dados.operadores[`${posto.id}.b`]);
    await pagina.getByRole('button', { name: /Iniciar com 2 colaboradores/i }).click();
    const aviso = pagina.locator('form.lf-identification-form [role=alert]');
    const resultado = await Promise.race([entrada.waitFor({ timeout: 60_000 }).then(() => ''), aviso.waitFor({ timeout: 60_000 }).then(() => aviso.innerText())]);
    if (resultado) { await contexto.close(); throw new Error(`${posto.id}: ${resultado}`); }
  }
  const visivel = id => pagina.locator(`${id} option:checked`).textContent().then(t => t.trim().toLowerCase());
  await pagina.waitForFunction(() => document.querySelector('#traceability-machine')?.value && document.querySelector('#traceability-cell')?.value, null, { timeout: 30_000 });
  if (await visivel('#traceability-cell') !== posto.celula.toLowerCase() || await visivel('#traceability-machine') !== posto.maquina.toLowerCase()) throw new Error(`${posto.id}: abriu em ${await visivel('#traceability-cell')} / ${await visivel('#traceability-machine')}`);
  if (await pagina.locator('#traceability-shift').inputValue() !== TURNO) await pagina.locator('#traceability-shift').selectOption(TURNO);
  await contexto.storageState({ path: arquivo, indexedDB: true });
  return { posto, pagina, contexto, entrada, arquivo };
}

// Lê um código e espera a decisão gravada no banco. Devolve tempo percebido e decisão.
export async function ler({ pagina, entrada }, codigo) {
  const resposta = pagina.waitForResponse(r => /rpc\/ingest_collection_batch/.test(r.url()) && r.request().method() === 'POST' && (r.request().postData() || '').includes(codigo), { timeout: 45_000 });
  resposta.catch(() => {});
  const inicio = performance.now();
  await entrada.fill(codigo, { timeout: 15_000 }); await entrada.press('Enter');
  const r = await resposta, corpo = await r.json().catch(() => null), item = corpo?.results?.[0];
  return { ms: Math.round(performance.now() - inicio), http: r.status(), decisao: item?.decision || item?.error_code || corpo?.message || 'sem decisão', motivo: item?.result?.reason_code || '', gravada: Boolean(item?.decision_committed_at) };
}
