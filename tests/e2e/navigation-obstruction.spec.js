import { expect, test } from 'playwright/test';
import { pageInteractivityFixture, PAGE_ROUTES } from './page-interactivity-fixture';

// Nenhum botão, link ou campo pode ficar escondido: atrás do botão flutuante do Copilot,
// cortado por uma rolagem lateral ou, no app instalado no iPhone, sob o entalhe ou a barra
// de gestos. Dados fictícios e somente leitura (a cerca da fixture recusa qualquer escrita).
test.use({ serviceWorkers: 'block' });

const NO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };
const IPHONE_PORTRAIT = { top: 47, bottom: 34, left: 0, right: 0 };

// Roda no navegador. Um controle está livre quando, em alguma posição de rolagem, o ponto do
// meio dele é ele mesmo (elementFromPoint) e não cai no entalhe nem na barra de gestos.
function blockedControls({ insets, root }) {
  const selector = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=switch],[role=checkbox],[tabindex]:not([tabindex="-1"])';
  const scope = root ? document.querySelector(root) : document;
  const blocked = [];
  for (const el of scope.querySelectorAll(selector)) {
    if (el.closest('[aria-hidden="true"],[inert],[hidden],svg')) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    if (getComputedStyle(el).pointerEvents === 'none') continue;
    let rect = el.getBoundingClientRect();
    if (rect.width < 3 || rect.height < 3) continue; // textos só para leitor de tela
    let free = false, by = 'fora da tela';
    for (const block of ['center', 'end', 'start', 'nearest']) {
      el.scrollIntoView({ block, inline: 'nearest', behavior: 'instant' });
      rect = el.getBoundingClientRect();
      const x = rect.left + Math.min(rect.width / 2, 40), y = rect.top + rect.height / 2;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
      if (x < insets.left || y < insets.top || x >= innerWidth - insets.right || y >= innerHeight - insets.bottom) { by = 'entalhe ou barra de gestos'; continue; }
      const hit = document.elementFromPoint(x, y);
      const label = el.labels?.[0];
      if (hit && (hit === el || el.contains(hit) || (label && label.contains(hit)) || hit.closest('label')?.control === el)) { free = true; break; }
      by = hit ? `${hit.tagName.toLowerCase()} "${(hit.getAttribute('aria-label') || hit.textContent || '').trim().slice(0, 40)}"` : 'nada';
    }
    if (!free) blocked.push(`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 50)}" coberto por ${by}`);
  }
  return blocked;
}

// Roda no navegador: o campo com foco aparece em pelo menos um de 3 pontos (meio e dois cantos).
function focusedHidden() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const rect = el.getBoundingClientRect();
  if (!rect.width && !rect.height) return null;
  const points = [[rect.left + rect.width / 2, rect.top + rect.height / 2], [rect.left + 2, rect.top + 2], [rect.right - 2, rect.bottom - 2]];
  const seen = points.some(([x, y]) => {
    if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return hit && (hit === el || el.contains(hit) || hit.contains(el));
  });
  return seen ? null : `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 50)}"`;
}

async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
  await page.addStyleTag({ content: '*{scroll-behavior:auto!important;transition:none!important;animation:none!important}' });
}

async function openRoute(page, path) {
  const heading = PAGE_ROUTES.find(([route]) => route === path)[1];
  await page.goto(path.slice(1) || './');
  await expect(page.getByRole('heading', { name: heading, exact: typeof heading === 'string' }).first()).toBeVisible({ timeout: 12_000 });
  await settle(page);
}

const KEY_ROUTES = ['/', '/central-turno', '/relatorio-producao-manual', '/consulta-pedidos', '/pcp/historico', '/alertas-mes/dashboard', '/usuarios', '/downloads-backups'];

for (const config of [
  { name: 'celular 390x844', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
  { name: 'desktop 1280x800', viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false },
]) {
  test.describe(config.name, () => {
    test.use({ viewport: config.viewport, isMobile: config.isMobile, hasTouch: config.hasTouch });

    test('nenhum controle das telas principais fica sempre encoberto ou fora de alcance', async ({ page, baseURL }) => {
      test.setTimeout(240_000);
      const state = await pageInteractivityFixture(page, baseURL);
      const found = {};
      for (const path of KEY_ROUTES) {
        await openRoute(page, path);
        const blocked = await page.evaluate(blockedControls, { insets: NO_INSETS, root: null });
        if (blocked.length) found[path] = blocked;
      }
      expect(found).toEqual({});
      expect(state.businessWrites).toEqual([]);
    });

    // WCAG 2.4.11: o campo focado não some atrás do botão do Copilot nem da barra de abas presa no topo.
    test('foco por Tab nunca fica escondido atrás do botão do Copilot ou da barra de abas', async ({ page, baseURL }) => {
      test.setTimeout(180_000);
      await pageInteractivityFixture(page, baseURL);
      const hidden = {};
      for (const path of ['/qualidade/nao-conformidades', '/downloads-backups']) {
        await openRoute(page, path);
        await page.locator('main[data-app-scroll]').focus();
        const found = new Set();
        for (let i = 0; i < 60; i++) {
          await page.keyboard.press('Tab');
          const item = await page.evaluate(focusedHidden);
          if (item) found.add(item);
        }
        if (found.size) hidden[path] = [...found];
      }
      expect(hidden).toEqual({});
    });
  });
}

test.describe('celular 360x640', () => {
  test.use({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true });

  test('histórico do PCP e Downloads & Backups não empurram a página para o lado', async ({ page, baseURL }) => {
    await pageInteractivityFixture(page, baseURL);
    const overflow = {};
    for (const path of ['/pcp/historico', '/downloads-backups']) {
      await openRoute(page, path);
      overflow[path] = await page.locator('main[data-app-scroll]').evaluate(main => main.scrollWidth - main.clientWidth);
    }
    expect(overflow).toEqual({ '/pcp/historico': 0, '/downloads-backups': 0 });
  });

  test('seção de máquina e "⋯" da linha do relatório manual têm área de toque confortável', async ({ page, baseURL }) => {
    await pageInteractivityFixture(page, baseURL);
    await openRoute(page, '/relatorio-producao-manual');
    // No celular as seções de máquina abrem recolhidas: o cabeçalho da seção é o primeiro toque.
    // A conta desta prova só consulta: abrir a seção precisa funcionar mesmo com o formulário travado.
    const section = page.locator('.manual-section-row [role=button]').first();
    await expect(section).toBeVisible();
    expect((await section.boundingBox()).height).toBeGreaterThanOrEqual(44);
    const options = page.locator('.manual-production-table .manual-row-options > summary');
    await expect(options).toHaveCount(0);
    await section.click();
    await expect(section).toHaveAttribute('aria-expanded', 'true');
    const summary = options.first();
    await expect(summary).toBeVisible();
    const target = await summary.boundingBox();
    expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
  });
});

test.describe('app instalado no iPhone (entalhe e barra de gestos)', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('menu do celular e botão do Copilot ficam fora do entalhe e da barra de gestos', async ({ page, baseURL }) => {
    const cdp = await page.context().newCDPSession(page);
    const emulated = await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: IPHONE_PORTRAIT }).then(() => true, () => false);
    test.skip(!emulated, 'Este Chromium não simula o entalhe e a barra de gestos.');
    await pageInteractivityFixture(page, baseURL);
    await openRoute(page, '/');
    // A moldura do app cabe entre o entalhe e a barra de gestos: a página inteira não "sobra" para rolar.
    expect(await page.evaluate(() => document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(blockedControls, { insets: IPHONE_PORTRAIT, root: null })).toEqual([]);
    await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
    const menu = page.locator('aside[aria-label="Menu móvel"]');
    await expect(menu.getByRole('button', { name: 'Fechar menu', exact: true })).toBeVisible();
    await settle(page);
    expect(await page.evaluate(blockedControls, { insets: IPHONE_PORTRAIT, root: 'aside[aria-label="Menu móvel"]' })).toEqual([]);
  });
});
