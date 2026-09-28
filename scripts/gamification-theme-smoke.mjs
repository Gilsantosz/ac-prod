import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { build } from 'vite';
import { chromium } from 'playwright';

// Render the real page, podium, ranking, month selector and score calculations.
// Only ProductionEntry.list is synthetic. No authenticated/production writes.
const repo = process.cwd();
const root = await mkdtemp(path.join(repo, '.gamification-smoke-'));
const out = path.join(root, 'dist');
const artifacts = path.join(repo, 'artifacts/gamification-theme');
const baselineSha = 'e52c642409c29461d04106b87810df45efc05a76';
const results = [];
const lightImages = new Map();
let server, browser, currentPage;
const hash = buffer => createHash('sha256').update(buffer).digest('hex');
await mkdir(artifacts, { recursive: true });
await writeFile(path.join(root, 'Original.jsx'), execFileSync('git', ['show', `${baselineSha}:src/pages/Gamification.jsx`], { encoding: 'utf8' }));
// Legacy surfaces retain pixel comparisons; collection-teams-smoke covers the full new page.
const currentSource = await readFile(path.join(repo, 'src/pages/Gamification.jsx'), 'utf8');
await writeFile(path.join(root, 'LegacyCurrent.jsx'), currentSource.replace(/^import ProductionLeaderboard.*$/m, '').replace(/^      <ProductionLeaderboard.*\n/m, '').replace(/^      <div.*Metas e conquistas por célula.*\n/m, ''));
await writeFile(path.join(root, 'data.js'), `export const base44={entities:{ProductionEntry:{list:async(...args)=>{window.fixture.calls.push(args);return window.fixture.entries}}}};`);
const html = await readFile(path.join(repo, 'index.html'), 'utf8');
await writeFile(path.join(root, 'index.html'), html.replace('src="/src/main.jsx"', 'src="./main.jsx"'));
await writeFile(path.join(root, 'main.jsx'), `
import React,{useEffect} from 'react';import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import Gamification from './LegacyCurrent';import Original from './Original';import {useTheme} from '@/hooks/useTheme';import '@/index.css';
const params=new URLSearchParams(location.search);const month=window.fixture.month,previous=window.fixture.previous;
const entries=[];const add=(cell,day,produced,target,scrap=0)=>entries.push({cell,shift:'1º Turno',date:month+'-'+String(day).padStart(2,'0'),produced,target,scrap});
if(params.get('data')==='single')add('Corte',1,0,100);
if(params.get('data')==='teams'){for(let day=1;day<=10;day++)add('Embalagem',day,100,100);add('Borda',1,87,100,2);add('Corte',1,60,100,3);}
entries.push({cell:'Mês anterior',shift:'2º Turno',date:previous+'-01',produced:50,target:100,scrap:0});window.fixture.entries=entries;
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
function Fixture(){const [,setTheme]=useTheme();useEffect(()=>{window.fixture.setTheme=setTheme},[setTheme]);const Page=params.has('baseline')?Original:Gamification;return <QueryClientProvider client={client}><main data-testid="fixture-page"><Page/></main></QueryClientProvider>}
createRoot(document.getElementById('root')).render(<Fixture/>);
`);
async function settled(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => {})));
  });
}
async function screenshot(page, name) {
  await settled(page);
  // A full-page capture can resize the viewport and Radix closes Select on
  // resize. Capture open portals in the unchanged viewport instead.
  const fullPage = await page.getByRole('listbox').count() === 0;
  return page.screenshot({ path: path.join(artifacts, `${name}.png`), fullPage, animations: 'disabled' });
}
async function darkMeasurements(page) {
  return page.evaluate(() => {
    const rgb = value => value.match(/[\d.]+/g).map(Number);
    const lum = color => color.slice(0, 3).map(v => { const s = v / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
    const ratio = (a, b) => (Math.max(lum(a), lum(b)) + .05) / (Math.min(lum(a), lum(b)) + .05);
    const composite = (a, b) => a.slice(0, 3).map((v, i) => v * (a[3] ?? 1) + b[i] * (1 - (a[3] ?? 1)));
    const token = name => { const el = document.createElement('i'); el.style.backgroundColor = `hsl(var(${name}))`; document.body.append(el); const c = rgb(getComputedStyle(el).backgroundColor); el.remove(); return c; };
    const pageRoot = document.querySelector('[data-testid="fixture-page"]');
    const endpoints = [token('--card'), token('--app-surface-end')];
    const secondary = token('--secondary');
    const surfaces = [...pageRoot.querySelectorAll('[class~="bg-white"]')].map(el => ({ tag: el.tagName, background: getComputedStyle(el).backgroundColor, gradient: getComputedStyle(el).backgroundImage }));
    const title = pageRoot.querySelector('h1');
    const titleContrast = ratio(rgb(getComputedStyle(title).color), token('--background'));
    // Worst endpoint of the actual shared gradient, including translucent badge
    // fills and the neutral table-header/row hover layer, not white assumptions.
    const text = [...pageRoot.querySelectorAll('p, span, th, td, h3, div[title]')].filter(el => el.children.length === 0 && el.textContent.trim());
    const values = text.map(el => {
      const fg = rgb(getComputedStyle(el).color);
      const bg = rgb(getComputedStyle(el).backgroundColor);
      return Math.min(...endpoints.concat([secondary]).map(base => ratio(fg, composite(bg, base))));
    });
    return { surfaces, titleContrast, minTextContrast: Math.min(...values) };
  });
}
try {
  process.env.VITE_APP_BASE = '/';
  await build({ configFile: path.join(repo, 'vite.config.js'), root, publicDir: path.join(repo, 'public'), resolve: { alias: [
    { find: '@/lib/localDb', replacement: path.join(root, 'data.js') },
    { find: '@', replacement: path.join(repo, 'src') },
  ] }, build: { outDir: out, emptyOutDir: true }, logLevel: 'warn' });
  server = createServer(async (req, res) => {
    const file = path.resolve(out, decodeURIComponent(new URL(req.url, 'http://localhost').pathname).slice(1) || 'index.html');
    if (!file.startsWith(out + path.sep)) { res.writeHead(404); res.end(); return; }
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' })[path.extname(file)] || 'application/octet-stream' });
      res.end(data);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const today = new Date();
  const month = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const lastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
  const previous = `${lastMonth.getFullYear()}-${String(lastMonth.getMonth() + 1).padStart(2, '0')}`;
  browser = await chromium.launch();
  for (const baseline of [true, false]) for (const width of [390, 1280]) for (const theme of ['light', 'dark']) for (const data of ['single', 'teams', 'empty']) {
    if (baseline && theme === 'dark' && (width !== 1280 || data !== 'single')) continue;
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await context.addInitScript(({ theme, month, previous }) => { localStorage.setItem('theme', theme); window.fixture = { calls: [], month, previous }; }, { theme, month, previous });
    const page = await context.newPage(); currentPage = page;
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    page.setDefaultTimeout(12000);
    const key = `${width}-${theme}-${data}`;
    console.log('GAMIFICATION_SCENARIO', baseline ? 'baseline' : 'fixed', key);
    await page.goto(`${origin}/?data=${data}${baseline ? '&baseline=1' : ''}`);
    await page.getByRole('heading', { name: 'Gamificação', exact: true }).waitFor();
    await page.waitForFunction(() => window.fixture.calls.length > 0);
    if (data === 'empty') await page.getByText('Nenhum dado de produção para o mês selecionado.').waitFor();
    else {
      await page.getByRole('table').waitFor();
      assert.equal(await page.locator('tbody tr').count(), data === 'teams' ? 3 : 1);
      if (data === 'teams') {
        await page.locator('tbody tr').first().getByText('Embalagem', { exact: true }).waitFor();
        await page.getByText('Ouro', { exact: true }).waitFor();
      }
    }
    assert.deepEqual(await page.evaluate(() => window.fixture.calls[0]), ['-created_date', 2000]);
    await settled(page);
    const image = await screenshot(page, `${baseline ? 'baseline' : 'fixed'}-${key}`);
    let measurement;
    if (theme === 'light') {
      if (baseline) lightImages.set(key, hash(image));
      else assert.equal(hash(image), lightImages.get(key), `Light screenshot changed: ${key}`);
    } else {
      measurement = await darkMeasurements(page);
      if (baseline) {
        assert.ok(measurement.titleContrast < 3, 'Baseline must reproduce unreadable dark heading');
        assert.ok(measurement.surfaces.some(s => s.background === 'rgb(255, 255, 255)'), 'Baseline must reproduce white cards');
      } else {
        assert.ok(measurement.surfaces.length >= 3);
        for (const surface of measurement.surfaces) {
          assert.ok(surface.gradient.includes('linear-gradient'), JSON.stringify(surface));
          assert.ok(surface.background.match(/\d+/g).map(Number).every(n => n < 100), JSON.stringify(surface));
        }
        assert.ok(measurement.titleContrast >= 7, JSON.stringify(measurement));
        assert.ok(measurement.minTextContrast >= 4.5, JSON.stringify(measurement));
      }
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Horizontal page overflow: ${key}`);
    if (!baseline) {
      const trigger = page.getByRole('combobox', { name: 'Mês', exact: true });
      await trigger.click();
      const menu = page.getByRole('listbox'); await menu.waitFor(); await settled(page);
      assert.equal(await menu.getByRole('option').count(), 12);
      if (theme === 'dark') {
        assert.ok(await menu.evaluate(el => getComputedStyle(el).backgroundColor.match(/\d+/g).map(Number).every(n => n < 100)));
      }
      await screenshot(page, `fixed-${key}-month-menu`);
      assert.equal(await menu.count(), 1, 'Evidence capture must not dismiss the real selector');
      // Radix defers arrow-key focus. Wait for each destination before issuing
      // the next key; otherwise Enter can confirm the still-focused old month.
      await page.keyboard.press('Home');
      await page.waitForFunction(() => document.activeElement === document.querySelectorAll('[role="listbox"] [role="option"]')[0]);
      await page.keyboard.press('ArrowDown');
      await page.waitForFunction(() => document.activeElement === document.querySelectorAll('[role="listbox"] [role="option"]')[1]);
      await page.keyboard.press('Enter');
      await menu.waitFor({ state: 'detached' });
      await page.getByRole('table').getByText('Mês anterior', { exact: true }).waitFor();
      assert.equal(await page.locator('tbody tr').count(), 1);
      await page.evaluate(next => window.fixture.setTheme(next), theme === 'dark' ? 'light' : 'dark');
      assert.equal(await page.evaluate(() => localStorage.getItem('theme')), theme === 'dark' ? 'light' : 'dark');
      await page.evaluate(next => window.fixture.setTheme(next), theme);
      assert.equal(await page.evaluate(() => document.documentElement.classList.contains('dark')), theme === 'dark');
    }
    assert.deepEqual(errors, []);
    results.push({ baseline, width, theme, data, lightUnchanged: !baseline && theme === 'light', monthKeyboard: !baseline, measurement });
    await context.close();
  }
  await writeFile(path.join(artifacts, 'results.json'), JSON.stringify({ passed: true, baselineSha, fixedScenarios: results.filter(r => !r.baseline).length, lightPixelComparisons: lightImages.size, results }, null, 2));
  console.log('GAMIFICATION_THEME_PASS', results.length, 'scenarios, including', lightImages.size, 'exact light-image comparisons');
} catch (error) {
  if (currentPage && !currentPage.isClosed()) {
    await screenshot(currentPage, 'failure').catch(() => {});
    await writeFile(path.join(artifacts, 'failure.html'), await currentPage.content()).catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await rm(root, { recursive: true, force: true });
}
