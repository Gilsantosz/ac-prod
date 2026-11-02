import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const phase = process.env.DESIGN_QA_PHASE || 'after';
const out = `docs/design-revision/evidence/auth-recovery/${phase}`;

for (const [width, theme] of [[1440, 'light'], [390, 'dark']]) test(`auth recovery reference ${phase} ${width} ${theme}`, async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width, height: 1000 });
  await page.addInitScript(value => {
    localStorage.clear(); localStorage.setItem('theme', value);
    const applyTheme = () => document.documentElement.classList.toggle('dark', value === 'dark');
    if (document.documentElement) applyTheme();
    else document.addEventListener('DOMContentLoaded', applyTheme, { once: true });
  }, theme);
  const remote = [], errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['127.0.0.1', 'localhost'].includes(url.hostname)) return route.continue();
    remote.push({ url: url.origin + url.pathname, method: route.request().method() });
    return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Anonymous local visual fixture' }) });
  });
  await page.routeWebSocket('**', socket => socket.close());
  await mkdir(out, { recursive: true });
  const captures = [];
  async function shot(name) {
    await page.waitForTimeout(300);
    const path = `${out}/${name}-${width}-${theme}.png`;
    await page.screenshot({ path, fullPage: true, animations: 'disabled' });
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollWidth).toBeLessThanOrEqual(width + 1);
    captures.push({ name, path, width, scrollWidth });
  }
  await page.goto('forgot-password');
  await page.getByRole('heading', { name: 'Recuperar senha', exact: true }).waitFor();
  await page.getByLabel('E-mail', { exact: true }).fill('fixture@example.test');
  await expect(page.getByRole('button', { name: 'Enviar link', exact: true })).toBeEnabled();
  await shot('forgot-password');
  await page.goto('reset-password');
  await page.getByRole('heading', { name: 'Link inválido ou expirado', exact: true }).waitFor();
  await expect(page.getByRole('button', { name: 'Salvar Nova Senha', exact: true })).toHaveCount(0);
  await shot('reset-invalid');
  await page.getByRole('button', { name: 'Solicitar Novo Link', exact: true }).click();
  await page.getByLabel('E-mail', { exact: true }).waitFor();
  await page.goto('rota-visual-inexistente');
  await page.getByRole('heading', { name: 'Página Não Encontrada', exact: true }).waitFor();
  await shot('not-found');
  expect(remote.filter(request => request.method !== 'GET')).toEqual([]);
  expect(errors).toEqual([]);
  await writeFile(`${out}/results-${width}-${theme}.json`, JSON.stringify({ phase, theme, width, captures, remote, errors }, null, 2));
});
