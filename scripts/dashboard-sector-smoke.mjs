import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { build } from 'vite';
import { chromium } from 'playwright';
import {emptyDashboardAuditHttpFixture} from '../tests/admin-completion-metrics/partition-fixtures.mjs';

// Real screens with synthetic authorization/data boundaries. No production calls.
const repo = process.cwd();
const root = await mkdtemp(path.join(repo, '.sector-smoke-'));
const out = path.join(root, 'dist');
const artifacts = path.join(repo, 'artifacts', 'dashboard-sectors');
await mkdir(artifacts, { recursive: true });
const aliases = [];
async function stub(name, code) {
  const file = path.join(root, `${aliases.length}.jsx`);
  await writeFile(file, code);
  aliases.push({ find: name, replacement: file });
}
await stub('@/lib/AuthContext', `export const useAuth=()=>({user:window.fixture.user});`);
// Preserve the isolated-page harness; full-shell workspace tests run separately.
await stub('@/components/sectors/SectorWorkspace', `export const useSectorWorkspace=()=>null;`);
aliases.push({ find: './SectorWorkspace', replacement: aliases.at(-1).replacement });
await stub('@/hooks/useCells', `export const useCells=()=>({activeCells:window.fixture.cells});`);
await stub('@/hooks/useSectors', `import {useQuery} from '@tanstack/react-query';export const useSectors=()=>{const q=useQuery({queryKey:['sectors'],queryFn:async()=>{if(window.fixture.deny)throw new Error('Denied');const f=window.fixture;return {sectors:structuredClone(f.sectors),accessStatus:{enforced:f.enforced,can_manage:f.serverAdmin??f.user.role==='admin',can_activate:!f.enforced,active_sector_count:f.sectors.length,assigned_cell_count:f.sectors.flatMap(s=>s.cells).length,authorized_profile_count:1,unassigned_profile_count:1}}}});const accessStatus=q.error?undefined:q.data?.accessStatus;return {sectors:q.error?[]:q.data?.sectors||[],isLoading:q.isPending,error:q.error,refetch:q.refetch,isAdmin:accessStatus?.can_manage===true,accessStatus,accessEnforced:accessStatus?.enforced};};`);
await stub('@/lib/sectorService', `export const getSectorOptions=async()=>({cells:window.fixture.cells.map(c=>({...c,sector_id:window.fixture.sectors.find(s=>s.cells.some(sc=>sc.id===c.id))?.id})),operators:[{id:'op1',name:'Operador sintético'}],profiles:[{id:'p1',name:'Pessoa autorizada',email:'teste@example.invalid'}]});export const saveSector=async(data)=>{window.fixture.saves.push(data);const sector={...data,id:data.id||'new-sector',updated_at:'2026-09-27T12:00:00Z',cells:window.fixture.cells.filter(c=>data.cellIds.includes(c.id)),operators:data.operatorIds.map(id=>({id,name:'Operador sintético'})),profile_ids:data.profileIds};window.fixture.sectors=[...window.fixture.sectors.filter(s=>s.id!==sector.id),sector];return sector;};export const activateSectorAccess=async()=>{window.fixture.enforced=true;return {enforced:true,can_manage:true};};`);
await stub('@/lib/KioskContext', `export const useKiosk=()=>({kiosk:false,toggleKiosk:()=>{}});`);
await stub('@/hooks/useDashboardLayout', `import {useState} from 'react';export const useDashboardLayout=(ids)=>{const [order,reorder]=useState(ids.filter(id=>id!=='generalLotProgress'));const [hidden,setHidden]=useState([]);return {order,hidden,sizes:{hourly:'half',cellChart:'half',productionMix:'half',shiftChart:'half',weeklyTrend:'half'},ready:true,saving:false,reorder:ids=>{window.fixture.reorders.push(ids);reorder(ids)},toggleHidden:id=>setHidden(h=>h.includes(id)?h.filter(x=>x!==id):[...h,id]),toggleSize:()=>{}}};`);
await stub('@/hooks/useLowEfficiencyAlert', `export const useLowEfficiencyAlert=()=>({open:false,alerts:[],dismiss:()=>{}});`);
await stub('@/hooks/usePerformanceAlert', `export const usePerformanceAlert=()=>{};`);
await stub('@/hooks/useEfficiencyDropAlert', `export const useEfficiencyDropAlert=()=>{};`);
await stub('@/components/dashboard/GeneralLotProgressPanel', `export {canShowOperationalLotProgress} from ${JSON.stringify(path.join(repo,'src/components/dashboard/GeneralLotProgressPanel.jsx'))}; export default function Unrelated(){return null;}`);
await stub('@/lib/dashboardData', `
const inScope=(r,o,field)=>!o?.cellNames||o.cellNames.includes(r[field]);
export const fetchDashboardProductionEntries=async(date,year,o)=>{window.fixture.calls.push({type:'production',date,scope:o.cellNames});return structuredClone(window.fixture.entries.filter(r=>inScope(r,o,'cell')).map(r=>({...r,date})));};
export const fetchDashboardYearBounds=async()=>({oldestDate:'2026-01-01',newestDate:'2026-09-27'});
export const fetchDashboardGoalContext=async(date,year,o)=>({goals:structuredClone(window.fixture.goals.filter(r=>inScope(r,o,'cell_name'))),calendar:[{date,is_workday:true}]});
export const fetchDashboardQualityContext=async(date,year,o)=>structuredClone(window.fixture.quality.filter(r=>inScope(r,o,'cell_name')));
`);
aliases.push({ find: '@', replacement: path.join(repo, 'src') });
const html = await readFile(path.join(repo, 'index.html'), 'utf8');
await writeFile(path.join(root, 'index.html'), html.replace('src="/src/main.jsx"', 'src="./main.jsx"'));
await writeFile(path.join(root, 'main.jsx'), `
import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,Routes,Route} from 'react-router-dom';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import Dashboard from '@/pages/Dashboard';import KioskDashboard from '@/pages/KioskDashboard';import Sectors from '@/pages/Sectors';import SortablePanels from '@/components/dashboard/SortablePanels';import {useTheme} from '@/hooks/useTheme';import '@/index.css';
const f=window.fixture={user:{id:'admin',role:'admin',active:true},enforced:true,deny:false,saves:[],calls:[],reorders:[],cells:[{id:'c1',name:'Corte',active:true,shift_hours:{shift1:8}},{id:'c2',name:'Bordo',active:true,shift_hours:{shift1:8}},{id:'c3',name:'Montagem',active:true,shift_hours:{shift1:8}}],entries:[{id:'e1',cell:'Corte',date:'2026-09-21',shift:'1º Turno',hour:'08:00',metric_unit:'pieces',produced:800,target:0,scrap:20,downtime:30},{id:'e2',cell:'Bordo',date:'2026-09-21',shift:'1º Turno',hour:'09:00',metric_unit:'pieces',produced:300,target:0,scrap:10,downtime:10}],goals:[{id:'g1',date:'2026-01-01',cell_name:'Corte',shift:'1º Turno',metric_unit:'pieces',target:1000,capacity:1200},{id:'g2',date:'2026-01-01',cell_name:'Bordo',shift:'1º Turno',metric_unit:'pieces',target:500,capacity:800}],quality:[{id:'q1',cell_name:'Corte',quantity:2,status:'open',created_at:'2026-09-21T12:00:00Z'}]};
f.sectors=[{id:'s1',name:'Preparação',active:true,cells:[f.cells[0]],operators:[],profile_ids:['p1'],updated_at:'2026-09-27T12:00:00Z'},{id:'s2',name:'Acabamento',active:true,cells:[f.cells[1]],operators:[],profile_ids:[],updated_at:'2026-09-27T12:00:00Z'}];
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});window.refreshFixture=()=>client.invalidateQueries();window.sectorClient=client;
function DragFixture(){const [order,setOrder]=React.useState(['one','two','three']);return <div className="dashboard-modern p-8"><SortablePanels order={order} sizes={{}} panels={['one','two','three'].map(id=>({id,title:id,node:<div style={{height:180,padding:40}}><label>Controle {id}<input aria-label={'Controle '+id}/></label></div>}))} onReorder={next=>{window.fixture.reorders.push(next);setOrder(next)}}/></div>}
const initial=location.hash==='#drag'?'/drag':location.hash==='#sectors'?'/setores':location.hash==='#tv'?'/quiosque?sector=s1':'/';
function ThemeLifecycle({children}){useTheme();return children;}
createRoot(document.getElementById('root')).render(<ThemeLifecycle><MemoryRouter initialEntries={[initial]}><QueryClientProvider client={client}><Routes><Route path="/" element={<Dashboard/>}/><Route path="/quiosque" element={<KioskDashboard/>}/><Route path="/setores" element={<Sectors/>}/><Route path="/drag" element={<DragFixture/>}/></Routes></QueryClientProvider></MemoryRouter></ThemeLifecycle>);
`);
let server, browser;
const results = [];
const themeChecks = [];
async function setTheme(page, theme, { tvButton = false } = {}) {
  const current = await page.evaluate(() => document.documentElement.classList.contains('dark') ? 'dark' : 'light');
  if (tvButton && current !== theme) await page.getByTitle(theme === 'dark' ? 'Ativar Modo Escuro' : 'Ativar Modo Claro').click();
  else await page.evaluate((value) => {
    localStorage.setItem('theme', value);
    window.dispatchEvent(new CustomEvent('theme-change', { detail: value }));
  }, theme);
  await page.waitForFunction((value) => document.documentElement.classList.contains('dark') === (value === 'dark') && localStorage.getItem('theme') === value, theme);
  await page.waitForFunction(() => {
    const swatch = document.createElement('span');
    swatch.style.color = 'hsl(var(--background))';
    document.body.append(swatch);
    const expected = getComputedStyle(swatch).color;
    swatch.remove();
    return getComputedStyle(document.body).backgroundColor === expected;
  });
}
async function captureTheme(page, name, theme, { tv = false, dialog = false } = {}) {
  if (dialog) await page.getByRole('dialog').evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished.catch(() => null))));
  // ResponsiveContainer measures after mounting. A screenshot of an empty SVG
  // can otherwise pass color/overflow checks while missing the actual chart.
  await page.waitForFunction(() => [...document.querySelectorAll('.recharts-responsive-container')].every((container) => {
    const chart = container.querySelector('svg.recharts-surface');
    return chart && chart.getBoundingClientRect().width > 0 && chart.querySelector('path, rect, text');
  }));
  // CSS resolves through the same useTheme hook as the application shell.
  const colors = await page.evaluate(() => {
    const swatch = document.createElement('span');
    document.body.append(swatch);
    const token = (name) => { swatch.style.color = `hsl(var(--${name}))`; return getComputedStyle(swatch).color; };
    const body = getComputedStyle(document.body);
    const result = { background: body.backgroundColor, foreground: body.color, card: token('card'), muted: token('muted-foreground') };
    swatch.remove();
    return result;
  });
  const luminance = (color) => {
    const rgb = color.match(/[\d.]+/g).slice(0, 3).map((v) => Number(v) / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return rgb.reduce((value, channel, i) => value + channel * [0.2126, 0.7152, 0.0722][i], 0);
  };
  const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05);
  assert.ok(theme === 'dark' ? luminance(colors.background) < 0.1 : luminance(colors.background) > 0.5, `${name}: ${theme} theme background ${colors.background}`);
  assert.ok(contrast(colors.foreground, colors.background) >= 4.5, `${name}: text contrast`);
  assert.ok(contrast(colors.muted, colors.card) >= 4.5, `${name}: secondary text contrast on cards`);
  const dimensions = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, scrollWidth: document.documentElement.scrollWidth, scrollHeight: document.documentElement.scrollHeight }));
  assert.ok(dimensions.scrollWidth <= dimensions.width + 1, `${name}: horizontal overflow`);
  if (tv && dimensions.scrollHeight > dimensions.height + 1) await page.screenshot({ path: path.join(artifacts, `${name}-${theme}-overflow.png`), fullPage: true });
  if (tv) assert.ok(dimensions.scrollHeight <= dimensions.height + 1, `${name}: TV content below viewport (${dimensions.scrollHeight}px)`);
  if (dialog) {
    const bounds = await page.getByRole('dialog').evaluate((el) => { const rect = el.getBoundingClientRect(); return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: el.clientWidth, scrollWidth: el.scrollWidth }; });
    const fitsViewport = bounds.left >= 0 && bounds.right <= dimensions.width && bounds.top >= 0 && bounds.bottom <= dimensions.height;
    if (!fitsViewport) await page.screenshot({ path: path.join(artifacts, `${name}-${theme}-overflow.png`), fullPage: true });
    assert.ok(fitsViewport, `${name}: dialog fits viewport ${JSON.stringify(bounds)}`);
    assert.ok(bounds.scrollWidth <= bounds.width + 1, `${name}: dialog horizontal overflow`);
  }
  await page.screenshot({ path: path.join(artifacts, `${name}-${theme}.png`), fullPage: !tv && !dialog });
  const renderedCharts = await page.locator('.recharts-responsive-container svg.recharts-surface').count();
  themeChecks.push({ surface: name, theme, colors, textContrast: contrast(colors.foreground, colors.background), cardSecondaryContrast: contrast(colors.muted, colors.card), ...dimensions, noOverflow: true, renderedCharts });
}
try {
  process.env.VITE_APP_BASE = '/ac-prod/';
  // Keep the real CSP allowlist; every request is fulfilled/aborted locally.
  process.env.VITE_SUPABASE_URL='https://uozuzdfvnufsjsonswag.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY='sb_publishable_fixture';
  await build({ configFile: path.join(repo, 'vite.config.js'), root, publicDir: path.join(repo, 'public'), resolve: { alias: aliases }, build: { outDir: out, emptyOutDir: true }, logLevel: 'warn' });
  server = createServer(async (req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const filename = path.resolve(out, pathname.replace(/^\/ac-prod\//, '') || 'index.html');
    if (!pathname.startsWith('/ac-prod/') || !filename.startsWith(out + path.sep)) { res.writeHead(404); res.end(); return; }
    try { const data = await readFile(filename); res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' })[path.extname(filename)] || 'application/octet-stream' }); res.end(data); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  browser = await chromium.launch();
  const url = `http://127.0.0.1:${server.address().port}/ac-prod/`;
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion: 'reduce' });
    await context.route('**/*.supabase.co/**', emptyDashboardAuditHttpFixture);
    const page = await context.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.getByLabel('Data do painel').fill('2026-09-21');
    // Um card por etapa na unidade dela; o setor escolhido define quais etapas aparecem.
    const stageText = (cell) => page.locator(`[data-stage-card="${cell}"]`).innerText();
    const stageHas = (cell, text) => page.waitForFunction(([name, value]) => document.querySelector(`[data-stage-card="${name}"]`)?.textContent.includes(value), [cell, text]);
    await stageHas('Corte', '800'); await stageHas('Bordo', '300');
    await page.getByLabel('Setor do painel').selectOption('s1');
    await stageHas('Corte', '80% da meta de 1.000 peças');
    await page.waitForFunction(() => !document.querySelector('[data-stage-card="Bordo"]'));
    assert.equal(await page.getByLabel('Data do painel').inputValue(), '2026-09-21');
    assert.match(await stageText('Corte'), /80% da meta/);
    assert.equal(await page.getByRole('heading', { name: 'Produção de 21/09/2026 por etapa', exact: true }).count(), 1);
    await page.getByLabel('Setor do painel').selectOption('s2');
    await stageHas('Bordo', '60% da meta de 500 peças');
    await page.waitForFunction(() => !document.querySelector('[data-stage-card="Corte"]'));
    assert.match(await stageText('Bordo'), /60% da meta/);
    assert.ok((await page.evaluate(() => window.fixture.calls)).some((call) => call.scope?.join() === 'Bordo'));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Horizontal overflow');
    const handle = page.locator('.panel-move-handle').first();
    assert.equal(await handle.evaluate((el) => getComputedStyle(el).cursor), 'grab');
    assert.ok(await page.locator('.panel-resize-handle').count() > 0);
    await handle.focus(); await page.keyboard.press('Space'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Space');
    await page.waitForFunction(() => window.fixture.reorders.length > 0);
    await page.getByLabel('Setor do painel').focus();
    for (const theme of ['light', 'dark']) {
      await setTheme(page, theme);
      await captureTheme(page, `dashboard-${width}`, theme);
    }
    await page.evaluate(async () => { window.fixture.serverAdmin = false; window.fixture.sectors = [window.fixture.sectors[0]]; await window.refreshFixture(); });
    await page.waitForFunction(() => document.querySelector('select[aria-label="Setor do painel"]')?.value === 's1');
    assert.equal(await page.getByLabel('Setor do painel').locator('option').count(), 1);
    assert.equal(await page.evaluate(() => window.fixture.user.role), 'admin', 'Server revocation must override cached AuthContext role');
    await stageHas('Corte', '800');
    await page.evaluate(async () => { window.fixture.deny = true; await window.sectorClient.invalidateQueries({ queryKey: ['sectors'] }); });
    await page.getByRole('alert').filter({ hasText: 'confirmar seu acesso' }).waitFor();
    assert.equal(await page.locator('[data-stage-card]').count(), 0);
    assert.deepEqual(errors, []); results.push({ width, sectorSwitchChangesProductionAndGoals: true, datePreserved: true, keyboardReorder: true, revocationHidesData: true, noOverflow: true });
    await context.close();
  }
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  await context.route('**/*.supabase.co/**', emptyDashboardAuditHttpFixture);
  const page = await context.newPage();
  await page.goto(`${url}#tv`); await page.getByRole('navigation', { name: 'Páginas do modo TV' }).waitFor();
  const tvBrand = page.getByRole('group', { name: 'Marca e contexto do modo TV', exact: true });
  await page.getByRole('heading', { name: 'Leo Madeiras — Preparação' }).waitFor();
  await tvBrand.waitFor();
  assert.equal(await tvBrand.count(), 1);
  assert.equal(await page.getByTestId('tv-brand-heading').innerText(), 'Preparação');
  assert.equal(await tvBrand.getByAltText('Leo Madeiras').count(), 1);
  const originalLogo = await readFile(path.join(repo, 'src/assets/leo-madeiras-logo.png'));
  assert.ok(await tvBrand.getByAltText('Leo Madeiras').getAttribute('src') === `data:image/png;base64,${originalLogo.toString('base64')}`, 'TV logo source must match the institutional PNG');
  await tvBrand.getByAltText('Leo Madeiras').evaluate((img) => {
    if (!img.complete || img.naturalWidth === 0) return img.decode();
  });
  assert.equal(await page.getByText(/AC\.Prod2/).count(), 0, 'TV must use the LEO logo, not the old system name');
  await page.getByRole('button', { name: 'Pausar alternância', exact: true }).click();
  const tvPageIndicator = page.getByTestId('tv-page-indicator');
  const tvPageCount = (await tvPageIndicator.innerText()).match(/Painel \d+ de (\d+)/);
  assert.ok(tvPageCount, 'TV header must announce the current page and total');
  const totalTvPages = Number(tvPageCount[1]);
  assert.ok(totalTvPages > 0, 'TV must expose at least one page');
  for (const theme of ['light', 'dark']) {
    await setTheme(page, theme, { tvButton: true });
    for (let index = 1; index <= totalTvPages; index += 1) {
      await tvPageIndicator.filter({ hasText: new RegExp(`Painel ${index} de ${totalTvPages}`) }).waitFor();
      await captureTheme(page, `tv-1920-page-${index}`, theme, { tv: true });
      await page.getByRole('button', { name: 'Próximo', exact: true }).click();
    }
  }
  assert.equal(await page.getByLabel('Setor do painel').inputValue(), 's1');
  await page.getByRole('button', { name: 'Próximo', exact: true }).click();
  assert.match(await tvPageIndicator.innerText(), /Painel 2/);
  await page.goto(`${url}#sectors`); await page.reload();
  await page.evaluate(async () => { window.fixture.enforced = false; await window.refreshFixture(); });
  await page.getByRole('heading', { name: 'Controle por setor', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.enforced), false);
  assert.equal(await page.getByRole('button', { name: 'Ativar controle por setor', exact: true }).isEnabled(), true);
  for (const theme of ['light', 'dark']) {
    await setTheme(page, theme);
    await captureTheme(page, 'sectors-1920', theme);
  }
  await page.getByRole('button', { name: 'Novo setor' }).click();
  await page.getByLabel('Nome do setor', { exact: true }).fill('Montagem');
  assert.equal(await page.getByRole('checkbox', { name: /Corte/ }).isDisabled(), true);
  await page.getByRole('checkbox', { name: 'Montagem', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Operador sintético', exact: true }).check();
  await page.getByRole('checkbox', { name: /Pessoa autorizada/ }).check();
  for (const theme of ['light', 'dark']) {
    await setTheme(page, theme);
    await captureTheme(page, 'sector-editor-1920', theme, { dialog: true });
  }
  await page.getByRole('button', { name: 'Salvar setor', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Montagem salvo' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.fixture.saves[0].profileIds), ['p1']);
  assert.deepEqual(await page.evaluate(() => window.fixture.saves[0].operatorIds), ['op1']);
  await page.getByRole('button', { name: 'Editar setor Montagem' }).click();
  await page.getByLabel('Descrição', { exact: true }).fill('Teste de edição com versão');
  await page.getByRole('button', { name: 'Salvar setor', exact: true }).click();
  await page.waitForFunction(() => window.fixture.saves.length === 2);
  assert.equal(await page.evaluate(() => window.fixture.saves[1].expectedUpdatedAt), '2026-09-27T12:00:00Z');
  await page.getByRole('button', { name: 'Ativar controle por setor', exact: true }).click();
  await page.getByRole('dialog').getByText(/1 contas sem vínculo/).waitFor();
  await page.getByRole('button', { name: 'Revisar cadastro', exact: true }).click();
  assert.equal(await page.evaluate(() => window.fixture.enforced), false);
  await page.getByRole('button', { name: 'Ativar controle por setor', exact: true }).click();
  await page.getByRole('button', { name: 'Confirmar ativação', exact: true }).click();
  await page.getByText(/Controle por setor ativo\. Contas sem autorização/).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.enforced), true);
  await page.goto(`${url}#drag`); await page.reload();
  await page.getByLabel('Controle one').fill('clicável');
  assert.equal(await page.evaluate(() => window.fixture.reorders.length), 0);
  const corner = await page.locator('.panel-move-handle').first().boundingBox();
  const destination = await page.locator('.dashboard-sortable-panel').nth(1).boundingBox();
  await page.mouse.move(corner.x + 12, corner.y + 12); await page.mouse.down();
  await page.mouse.move(corner.x + 15, corner.y + 35, { steps: 5 });
  await page.mouse.move(corner.x + 15, destination.y + destination.height - 10, { steps: 18 });
  await page.mouse.up();
  await page.waitForFunction(() => window.fixture.reorders.length > 0);
  assert.notEqual(await page.locator('.dashboard-sortable-panel').first().getAttribute('data-panel-id'), 'one');
  results.push({ tv: true, tvPagination: true, sectorSaveLinks: true, cellExclusivity: true, editConcurrencyVersion: true, preparationAndActivation: true, gripMouseDrag: true, contentInputsClickable: true });
  await context.close();
  const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await mobileContext.route('**/*.supabase.co/**', emptyDashboardAuditHttpFixture);
  const mobilePage = await mobileContext.newPage();
  await mobilePage.goto(`${url}#sectors`);
  await mobilePage.getByRole('button', { name: 'Novo setor' }).waitFor();
  for (const theme of ['light', 'dark']) {
    await setTheme(mobilePage, theme);
    await captureTheme(mobilePage, 'sectors-390', theme);
    await mobilePage.getByRole('button', { name: 'Novo setor' }).click();
    await mobilePage.getByLabel('Nome do setor', { exact: true }).fill('Montagem');
    await captureTheme(mobilePage, 'sector-editor-390', theme, { dialog: true });
    await mobilePage.getByRole('button', { name: 'Salvar setor', exact: true }).scrollIntoViewIfNeeded();
    await captureTheme(mobilePage, 'sector-editor-footer-390', theme, { dialog: true });
    await mobilePage.getByRole('button', { name: 'Cancelar', exact: true }).click();
  }
  await mobileContext.close();
  results.push({ themeChecks });
  await writeFile(path.join(artifacts, 'results.json'), JSON.stringify(results, null, 2));
  console.log('DASHBOARD_SECTORS_PASS', JSON.stringify(results));
} catch(error) {
  for(const context of browser?.contexts()||[])for(const page of context.pages()){
    console.error('DASHBOARD_SECTOR_FAILURE',JSON.stringify(await page.evaluate(()=>({text:document.body.innerText.slice(0,3500),queries:window.sectorClient?.getQueryCache().getAll().map(q=>({key:q.queryKey,status:q.state.status,fetch:q.state.fetchStatus,error:q.state.error?.message}))}))));
    await page.screenshot({path:path.join(artifacts,'failure.png'),fullPage:true});
  }
  throw error;
} finally {
  await browser?.close(); if (server) await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
}
