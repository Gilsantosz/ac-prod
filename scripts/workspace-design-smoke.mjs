import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { build } from 'vite';
import { chromium } from 'playwright';

// Real shell, login and primitives; synthetic state with external traffic blocked.
const repo = process.cwd();
const root = await mkdtemp(path.join(repo, '.workspace-design-'));
const out = path.join(root, 'dist');
const artifacts = path.join(repo, 'artifacts', 'workspace-design');
await mkdir(artifacts, { recursive: true });
const aliases = [];
async function stub(name, source) {
  const file = path.join(root, `${aliases.length}.jsx`);
  await writeFile(file, source);
  aliases.push({ find: name, replacement: file });
}
await stub('@/lib/AuthContext', `export const useAuth=()=>({user:{id:'design-test',name:'Validação sintética',role:'admin',active:true,permissions:{}},login:async()=>{},logout:async()=>{},authError:null,isAuthenticated:false,isLoadingAuth:false});`);
await stub('@/components/layout/NotificationCenter', `export default function Notifications(){return null}`);
await stub('@/components/assistant/LeoAssistantChat', `export default function Assistant(){return null}`);
await stub('@/components/promob/PcpImportStatus', `export default function ImportStatus(){return null}`);
await stub('@/components/sectors/SectorWorkspace', `export const SectorSwitcher=()=> <button type="button" aria-label="Trocar setor">LSM</button>`);
await stub('@/components/auth/ForgotPasswordModal', `export default function Forgot(){return null}`);
await writeFile(path.join(root, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1" /></head><body><div id="root"></div><script type="module" src="/main.jsx"></script></body></html>');
await writeFile(path.join(root, 'main.jsx'), `
import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route}from'react-router-dom';import AppLayout from '@/components/layout/AppLayout';import ThemeRoot from '@/components/layout/ThemeRoot';import Login from '@/pages/Login';import PageHeader from '@/components/ui/PageHeader';import{Card,CardContent,CardHeader,CardTitle}from'@/components/ui/card';import{Button}from'@/components/ui/button';import{Input}from'@/components/ui/input';import{Table,TableHeader,TableRow,TableHead,TableBody,TableCell}from'@/components/ui/table';import{Dialog,DialogContent,DialogTrigger,DialogTitle,DialogDescription}from'@/components/ui/dialog';import{UsersRound}from'lucide-react';import'@/index.css';
function Gallery(){return <div className="p-4 md:p-6 space-y-4"><PageHeader title="Pessoas e capacidade" subtitle="Planejamento da produção" icon={UsersRound} actions={<Button>Adicionar colaborador</Button>}/><div className="grid grid-cols-2 md:grid-cols-4 gap-3">{['Colaboradores','Ativos','Em férias','Células'].map((label,i)=><div className="kpi-card" key={label}><p className="text-xs text-muted-foreground">{label}</p><p className="text-3xl font-bold mt-2">{[48,42,4,7][i]}</p></div>)}</div><Card data-testid="surface"><CardHeader><CardTitle>Capacidade por célula</CardTitle></CardHeader><CardContent><Input aria-label="Buscar colaborador" placeholder="Buscar por nome ou matrícula"/><Table className="mt-4"><TableHeader><TableRow><TableHead>Célula</TableHead><TableHead>Equipe</TableHead><TableHead>Disponíveis</TableHead></TableRow></TableHeader><TableBody>{['Corte','Bordo','Usinagem','Marcenaria'].map((name,i)=><TableRow key={name}><TableCell>{name}</TableCell><TableCell>{[9,7,8,10][i]}</TableCell><TableCell>{[8,6,7,9][i]}</TableCell></TableRow>)}</TableBody></Table></CardContent></Card><Card data-testid="status" className="bg-amber-500/10 border-amber-500/30 p-4">Atenção ao período selecionado</Card><div className="flex gap-3"><Dialog><DialogTrigger asChild><Button>Detalhes existentes</Button></DialogTrigger><DialogContent data-testid="old-details"><DialogTitle>Detalhes preservados</DialogTitle><DialogDescription>Portal sem opt-in visual.</DialogDescription><Input aria-label="Campo de detalhes"/></DialogContent></Dialog><Dialog><DialogTrigger asChild><Button variant="outline">Novo organizador</Button></DialogTrigger><DialogContent className="leoflow-design-dialog" data-testid="new-dialog"><DialogTitle>Organizar cartões</DialogTitle><DialogDescription>Portal com opt-in visual.</DialogDescription><Input aria-label="Campo novo"/></DialogContent></Dialog></div></div>}
createRoot(document.getElementById('root')).render(<ThemeRoot><MemoryRouter initialEntries={[location.hash.slice(1)||'/']}><Routes><Route path="/login" element={<Login/>}/><Route element={<AppLayout/>}><Route path="*" element={<Gallery/>}/></Route></Routes></MemoryRouter></ThemeRoot>);
`);
let server;
let browser;
const results = [];
function luminance(color) {
  const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
    const normalized = value / 255;
    return normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4;
  });
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
}
try {
  process.env.VITE_APP_BASE = '/';
  await build({ configFile: path.join(repo, 'vite.config.js'), root, publicDir: path.join(repo, 'public'), resolve: { alias: aliases }, build: { outDir: out, emptyOutDir: true }, logLevel: 'warn' });
  server = createServer(async (req, res) => {
    const file = path.resolve(out, decodeURIComponent(new URL(req.url, 'http://localhost').pathname).slice(1) || 'index.html');
    if (!file.startsWith(out + path.sep)) { res.writeHead(404); res.end(); return; }
    try { res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png' })[path.extname(file)] || 'application/octet-stream' }); res.end(await readFile(file)); } catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
  for (const width of [390, 1280]) {
    for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      await context.addInitScript(value => localStorage.setItem('theme', value), theme);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin);
      await page.getByTestId('surface').waitFor();
      const workspace = await page.evaluate(() => {
        const shell = document.querySelector('.leoflow-workspace');
        const surface = document.querySelector('[data-testid="surface"]');
        const status = document.querySelector('[data-testid="status"]');
        const action = document.querySelector('button.bg-primary');
        return { background: getComputedStyle(shell).backgroundColor, card: getComputedStyle(surface).backgroundColor, radius: getComputedStyle(surface).borderRadius, primary: getComputedStyle(shell).getPropertyValue('--primary').trim(), status: getComputedStyle(status).backgroundColor, accents: [...document.querySelectorAll('.kpi-card')].map(el => getComputedStyle(el).borderTopColor), action: { background: getComputedStyle(action).backgroundColor, text: getComputedStyle(action).color }, rootPrimary: getComputedStyle(document.documentElement).getPropertyValue('--primary').trim(), width: innerWidth, scrollWidth: document.documentElement.scrollWidth };
      });
      assert.equal(workspace.radius, '12px');
      assert.notEqual(workspace.primary, workspace.rootPrimary);
      assert.notEqual(workspace.status, workspace.card, 'Status tint must remain distinct');
      assert.equal(new Set(workspace.accents).size, 4, 'Stat cards retain their four distinct accents');
      const foreground = luminance(workspace.action.text);
      const background = luminance(workspace.action.background);
      assert.ok((Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05) >= 4.5, 'Primary action label has readable contrast');
      assert.ok(workspace.scrollWidth <= width + 1);
      assert.equal(workspace.background, theme === 'dark' ? 'rgb(16, 29, 37)' : 'rgb(237, 244, 247)');
      await page.screenshot({ path: path.join(artifacts, `workspace-${width}-${theme}.png`), fullPage: true });
      await page.getByRole('button', { name: 'Detalhes existentes', exact: true }).click();
      await page.getByTestId('old-details').waitFor();
      const details = await page.getByTestId('old-details').evaluate(el => ({ primary: getComputedStyle(el).getPropertyValue('--primary').trim(), radius: getComputedStyle(el).borderRadius, backgroundImage: getComputedStyle(el).backgroundImage }));
      assert.equal(details.primary, workspace.rootPrimary, 'Existing detail portal keeps the original root tokens');
      await page.screenshot({ path: path.join(artifacts, `details-${width}-${theme}.png`), fullPage: true });
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Novo organizador', exact: true }).click();
      await page.getByTestId('new-dialog').waitFor();
      assert.equal(await page.getByTestId('new-dialog').evaluate(el => getComputedStyle(el).getPropertyValue('--primary').trim()), workspace.primary);
      await page.keyboard.press('Escape');
      await page.goto(`${origin}/?design=login#/login`);
      await page.getByLabel('E-mail Corporativo', { exact: true }).waitFor();
      await page.waitForFunction(() => document.querySelector('.lf-login-art-image')?.naturalWidth > 100);
      await page.getByLabel('E-mail Corporativo', { exact: true }).fill('synthetic@example.test');
      await page.getByLabel('Senha', { exact: true }).fill('synthetic-secret');
      await page.getByRole('button', { name: 'Mostrar senha', exact: true }).click();
      assert.equal(await page.getByLabel('Senha', { exact: true }).getAttribute('type'), 'text');
      await page.getByRole('button', { name: 'Ocultar senha', exact: true }).click();
      const login = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, formColumns: getComputedStyle(document.querySelector('.lf-login-form')).gridTemplateColumns }));
      assert.ok(login.scrollWidth <= width + 1);
      await page.screenshot({ path: path.join(artifacts, `login-${width}-${theme}.png`), fullPage: true });
      assert.deepEqual(errors, []);
      results.push({ width, theme, workspace, details, login });
      await context.close();
    }
  }
  await writeFile(path.join(artifacts, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`PASS: ${results.length} light/dark desktop/mobile scenarios; existing detail portal tokens preserved. Evidence: ${artifacts}`);
} finally {
  await browser?.close();
  await new Promise(resolve => server ? server.close(resolve) : resolve());
  await rm(root, { recursive: true, force: true });
}
