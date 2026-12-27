import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { build } from 'vite';
import { chromium } from 'playwright';

// Real application shell/pages/primitives. Synthetic data only; no credentials,
// database writes or external network access in the browser.
const repo = process.cwd();
const root = await mkdtemp(path.join(repo, '.global-theme-'));
const out = path.join(root, 'dist');
const artifacts = path.join(repo, 'artifacts', 'global-theme');
await mkdir(artifacts, { recursive: true });
const aliases = [];
async function stub(name, code) {
  const file = path.join(root, `${aliases.length}.jsx`);
  await writeFile(file, code);
  aliases.push({ find: name, replacement: file });
}
await stub('@/lib/AuthContext', `const user={id:'theme-test',name:'Validação sintética',role:'admin',active:true,permissions:{}};export const useAuth=()=>({user,login:async()=>{},logout:async()=>{},authError:null});`);
await stub('@/components/layout/NotificationCenter', `export default function Notifications(){return null;}`);
await stub('@/components/assistant/LeoAssistantChat', `export default function Assistant(){return null;}`);
await stub('@/hooks/useOperatorSession', `export const useOperatorSession=()=>({session:null});`);
await stub('@/hooks/useCells', `export { HOURS_KEY } from ${JSON.stringify(path.join(repo, 'src/hooks/useCells.js'))};const cells=[{id:'c1',name:'Embalagem',active:true,hoursShift1:8,shift_hours:{shift1:8}}];export const useCells=()=>({activeCells:cells,cells,getCell:()=>cells[0],getShiftHours:()=>8});`);
// Operational routes receive an authorized sector from the production router.
// Supply the same context contract here without credentials or network access.
await stub('@/components/sectors/SectorWorkspace', `
export * from ${JSON.stringify(path.join(repo, 'src/components/sectors/SectorWorkspace.jsx'))};
const context={id:'theme-sector',name:'Setor sintético',active:true,generation:1,cells:[{id:'c1',name:'Embalagem',active:true,hoursShift1:8,shift_hours:{shift1:8}}]};
export const useSectorWorkspace=()=>({context,sectors:[context],loading:false,switching:false,error:'',changeSector:async()=>{},retry:async()=>{}});
`);
await stub('@/lib/localDb', `export const base44={entities:new Proxy({},{get:()=>({filter:async()=>[],list:async()=>[]})})};`);
await stub('@/lib/reports/productionReportData', `export const fetchProductionReportSnapshot=async({period})=>({entries:[{id:'e1',date:period.from,cell:'Embalagem',shift:'1º Turno',hour:'08:00',produced:800,target:1000,scrap:10,downtime:20}],comparisonEntries:[]});`);
await stub('@/lib/supabaseClient', `
export * from ${JSON.stringify(path.join(repo, 'src/lib/supabaseClient.js'))};
function query(table){let value={data:table==='cells'?[{id:'c1',name:'Embalagem',active:true,shift_hours:{shift1:8}}]:[],error:null,count:0};const q=new Proxy({},{get:(_,key)=>key==='then'?resolve=>Promise.resolve(value).then(resolve):['insert','update','upsert','delete'].includes(key)?()=>{throw new Error('Unexpected write in theme test');}:()=>q});return q;}
export const supabase={from:query,rpc:async()=>({data:{},error:null}),channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:()=>{},auth:{getUser:async()=>({data:{user:null}})}};
`);
aliases.push({ find: '@', replacement: path.join(repo, 'src') });
const html = await readFile(path.join(repo, 'index.html'), 'utf8');
await writeFile(path.join(root, 'index.html'), html.replace('src="/src/main.jsx"', 'src="./main.jsx"'));
await writeFile(path.join(root, 'main.jsx'), `
import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,Routes,Route,Link} from 'react-router-dom';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import ThemeRoot from '@/components/layout/ThemeRoot';import AppLayout from '@/components/layout/AppLayout';import Login from '@/pages/Login';import OEE from '@/pages/OEE';import CellsAndGoals from '@/pages/CellsAndGoals';import QualityPage from '@/pages/QualityPage';import ManualProductionEntryPage from '@/pages/ManualProductionEntryPage';import {Card,CardContent,CardHeader,CardTitle,CardDescription} from '@/components/ui/card';import {Button} from '@/components/ui/button';import {Input} from '@/components/ui/input';import {Dialog,DialogContent,DialogTitle,DialogDescription,DialogTrigger} from '@/components/ui/dialog';import {Select,SelectContent,SelectItem,SelectTrigger,SelectValue} from '@/components/ui/select';import {Table,TableHeader,TableHead,TableBody,TableRow,TableCell} from '@/components/ui/table';import GlassChartCard from '@/components/ui/GlassChartCard';import {useTheme} from '@/hooks/useTheme';import '@/index.css';
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
function Gallery(){const [theme,setTheme]=useTheme();return <div className="space-y-5 p-6"><h1>Componentes do sistema</h1><Button onClick={()=>setTheme(theme==='dark'?'light':'dark')}>Trocar aparência</Button><Link to="/oee">Abrir OEE</Link><Card data-testid="shared-card"><CardHeader><CardTitle>Produção</CardTitle><CardDescription>Superfície e texto secundário</CardDescription></CardHeader><CardContent><Input aria-label="Quantidade sintética" placeholder="Digite a quantidade"/><Table><TableHeader><TableRow><TableHead>Célula</TableHead><TableHead>Produção</TableHead></TableRow></TableHeader><TableBody><TableRow><TableCell>Embalagem</TableCell><TableCell>800</TableCell></TableRow></TableBody></Table><div className="flex gap-2"><span data-testid="success-badge" className="bg-emerald-500/10 text-emerald-500">Aprovado</span><span data-testid="error-badge" className="bg-rose-500/10 text-rose-500">Reprovado</span></div></CardContent></Card><Card data-testid="legacy-card" className="bg-card/65 p-4">Cartão de cadastro</Card><Card data-testid="alert-card" className="bg-amber-500/10 border-amber-500/30 p-4">Alerta operacional</Card><GlassChartCard title="Gráfico" subtitle="Mesmo padrão do Painel" data-testid="chart-card"><p>Conteúdo</p></GlassChartCard><Dialog><DialogTrigger asChild><Button>Editar cadastro</Button></DialogTrigger><DialogContent><DialogTitle>Cadastro sintético</DialogTitle><DialogDescription>Portal fora do layout principal</DialogDescription><Input aria-label="Nome sintético"/><Select><SelectTrigger aria-label="Célula sintética"><SelectValue placeholder="Selecione"/></SelectTrigger><SelectContent><SelectItem value="emb">Embalagem</SelectItem><SelectItem value="cor">Corte</SelectItem></SelectContent></Select></DialogContent></Dialog></div>}
const route=location.hash.slice(1)||'/';createRoot(document.getElementById('root')).render(<ThemeRoot><MemoryRouter initialEntries={[route]}><QueryClientProvider client={client}><Routes><Route path="/login" element={<Login/>}/><Route element={<AppLayout/>}><Route path="/" element={<Gallery/>}/><Route path="/oee" element={<OEE/>}/><Route path="/celulas-metas" element={<CellsAndGoals/>}/><Route path="/qualidade" element={<QualityPage/>}/><Route path="/manual" element={<ManualProductionEntryPage/>}/></Route></Routes></QueryClientProvider></MemoryRouter></ThemeRoot>);
`);
let server, browser;
const results = [];
const appearanceChecks = [];
function contrastRatio(foreground, background) {
  const luminance = color => {
    const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => {
      const normalized = value / 255;
      return normalized <= .04045 ? normalized / 12.92 : ((normalized + .055) / 1.055) ** 2.4;
    });
    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  };
  const first = luminance(foreground), second = luminance(background);
  return (Math.max(first, second) + .05) / (Math.min(first, second) + .05);
}
async function appearance(page, dark) {
  await page.evaluate((value) => {
    localStorage.setItem('theme', value);
    window.dispatchEvent(new CustomEvent('theme-change', { detail: value }));
  }, dark ? 'dark' : 'light');
  await page.waitForFunction((value) => document.documentElement.classList.contains('dark') === value, dark);
  await page.waitForTimeout(450);
}
async function capture(page, name) {
  // Capture settled portal animations, not a partially transparent opening frame.
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
    .map((animation) => animation.finished.catch(() => {}))));
  const geometry = await page.evaluate(() => ({ width:innerWidth,scrollWidth:document.documentElement.scrollWidth }));
  assert.ok(geometry.scrollWidth <= geometry.width + 1, `${name}: horizontal overflow`);
  await page.screenshot({ path:path.join(artifacts,`${name}.png`),fullPage:true });
  results.push({name,...geometry});
}
try {
  process.env.VITE_APP_BASE = '/';
  await build({ configFile:path.join(repo,'vite.config.js'),root,publicDir:path.join(repo,'public'),resolve:{alias:aliases},build:{outDir:out,emptyOutDir:true},logLevel:'warn' });
  server=createServer(async(req,res)=>{
    const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    const filename=path.resolve(out,pathname.slice(1)||'index.html');
    if(!filename.startsWith(out+path.sep)){res.writeHead(404);res.end();return;}
    try{res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'})[path.extname(filename)]||'application/octet-stream'});res.end(await readFile(filename));}catch{res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined });
  const origin=`http://127.0.0.1:${server.address().port}`;
  for(const width of [390,1280]){
    const context=await browser.newContext({viewport:{width,height:960},reducedMotion:'reduce',serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await context.addInitScript(()=>localStorage.setItem('theme',localStorage.getItem('theme')||'dark'));
    const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin);await page.getByTestId('shared-card').waitFor();
    for(const dark of [true,false]){
      await appearance(page,dark);
      // Workspace cards deliberately opt into the new flat surfaces. Existing
      // detail/select portals still inherit the original root theme. Resolve
      // both references in their actual scopes, then check the fixed contract.
      const colors=await page.evaluate(()=>{
        const shell=document.querySelector('.leoflow-workspace');
        const tokens=element=>Object.fromEntries(['--background','--foreground','--card','--primary','--radius'].map(key=>[key,getComputedStyle(element).getPropertyValue(key).trim()]));
        const sample=element=>{const style=getComputedStyle(element);return {image:style.backgroundImage,background:style.backgroundColor,text:style.color,radius:style.borderRadius};};
        const reference=parent=>{const swatch=document.createElement('div');swatch.style.cssText='background-color:hsl(var(--card));background-image:var(--card-gradient);color:hsl(var(--foreground))';parent.append(swatch);const value=sample(swatch);swatch.remove();return value;};
        const card=document.querySelector('[data-testid="shared-card"]');
        return {card:sample(card),chart:sample(document.querySelector('[data-testid="chart-card"]')),legacy:sample(document.querySelector('[data-testid="legacy-card"]')),action:sample(document.querySelector('button.bg-primary')),muted:sample(card.querySelector('.text-muted-foreground')),workspace:reference(shell),root:reference(document.body),workspaceBackground:getComputedStyle(shell).backgroundColor,workspaceTokens:tokens(shell),rootTokens:tokens(document.documentElement),scheme:getComputedStyle(document.documentElement).colorScheme};
      });
      assert.deepEqual(colors.rootTokens, dark
        ? {'--background':'240 10% 3.9%','--foreground':'0 0% 98%','--card':'240 10% 6%','--primary':'0 0% 100%','--radius':'1.5rem'}
        : {'--background':'0 0% 93%','--foreground':'0 0% 0%','--card':'0 0% 100%','--primary':'240 10% 3.9%','--radius':'1.5rem'});
      assert.equal(colors.root.image,dark?'linear-gradient(135deg, rgb(14, 14, 17) 55%, rgb(25, 33, 52))':'linear-gradient(135deg, rgb(255, 255, 255) 0%, rgb(249, 250, 251) 100%)','Original root gradient token remains unchanged');
      const portalImage=dark?colors.root.image:'none';
      assert.equal(colors.workspace.image,'none','Refreshed workspace uses flat surfaces');
      assert.equal(colors.workspaceBackground,dark?'rgb(16, 29, 37)':'rgb(237, 244, 247)');
      assert.equal(colors.workspaceTokens['--card'],dark?'202 38% 13%':'0 0% 100%');
      assert.equal(colors.workspaceTokens['--primary'],dark?'217 100% 52%':'217 100% 48%'); // claro: #005ef5, 4,5:1 também como texto (P-17)
      assert.equal(colors.workspaceTokens['--radius'],'.75rem');
      for(const surface of [colors.card,colors.chart,colors.legacy]){
        assert.equal(surface.image,colors.workspace.image);
        assert.equal(surface.background,colors.workspace.background);
        assert.equal(surface.radius,'12px');
        assert.ok(contrastRatio(surface.text,surface.background)>=4.5,'Workspace surface text contrast');
      }
      assert.ok(contrastRatio(colors.muted.text,colors.card.background)>=4.5,'Workspace secondary text contrast');
      assert.ok(contrastRatio(colors.action.text,colors.action.background)>=4.5,'Primary action text contrast');
      if(dark)assert.equal(colors.scheme,'dark');else assert.notEqual(colors.scheme,'dark');
      const alert=await page.getByTestId('alert-card').evaluate(el=>{const reference=document.createElement('span');reference.className='bg-amber-500/10 border-amber-500/30';document.body.append(reference);const actual=getComputedStyle(el),expected=getComputedStyle(reference);const value={background:actual.backgroundColor,border:actual.borderTopColor,image:actual.backgroundImage,expectedBackground:expected.backgroundColor,expectedBorder:expected.borderTopColor};reference.remove();return value;});
      assert.equal(alert.background,alert.expectedBackground);assert.equal(alert.border,alert.expectedBorder);assert.equal(alert.image,'none');
      const status=await page.getByTestId('success-badge').evaluate(el=>getComputedStyle(el).color);
      assert.notEqual(status,await page.getByTestId('error-badge').evaluate(el=>getComputedStyle(el).color));
      await page.getByLabel('Quantidade sintética').fill('123');assert.equal(await page.getByLabel('Quantidade sintética').inputValue(),'123');
      await capture(page,`components-${width}-${dark?'dark':'light'}`);
      await page.getByRole('button',{name:'Editar cadastro'}).click();await page.getByRole('dialog').waitFor();
      await page.getByLabel('Nome sintético').fill('Teste');
      const details=await page.getByRole('dialog').evaluate(el=>{const style=getComputedStyle(el);return {image:style.backgroundImage,background:style.backgroundColor,text:style.color,radius:style.borderRadius,tokens:Object.fromEntries(['--background','--foreground','--card','--primary','--radius'].map(key=>[key,style.getPropertyValue(key).trim()])),insideWorkspace:Boolean(el.closest('.leoflow-workspace'))};});
      assert.equal(details.insideWorkspace,false);
      assert.deepEqual(details.tokens,colors.rootTokens,'Existing details keep the original core root tokens');
      assert.equal(details.image,portalImage);
      assert.equal(details.background,colors.root.background);
      assert.equal(details.radius,'16px','Existing detail geometry is preserved');
      assert.ok(contrastRatio(details.text,details.background)>=4.5,'Existing detail text contrast');
      assert.notEqual(details.tokens['--primary'],colors.workspaceTokens['--primary']);
      await page.getByRole('combobox',{name:'Célula sintética'}).click();await page.getByRole('option',{name:'Embalagem',exact:true}).waitFor();
      const popup=await page.getByRole('listbox').evaluate(el=>{const style=getComputedStyle(el);return {image:style.backgroundImage,primary:style.getPropertyValue('--primary').trim(),radius:style.getPropertyValue('--radius').trim(),insideWorkspace:Boolean(el.closest('.leoflow-workspace'))};});
      assert.equal(popup.insideWorkspace,false);
      assert.equal(popup.primary,colors.rootTokens['--primary']);
      assert.equal(popup.radius,colors.rootTokens['--radius']);
      assert.equal(popup.image,portalImage,'Existing select portal retains the original theme surface');
      appearanceChecks.push({width,theme:dark?'dark':'light',colors,details,popup});
      await capture(page,`portal-select-${width}-${dark?'dark':'light'}`);
      await page.getByRole('option',{name:'Embalagem',exact:true}).click();await page.keyboard.press('Escape');
    }
    // Actual route navigation + persistence + independent browser tab syncing.
    await page.getByRole('button',{name:'Trocar aparência'}).click();await page.getByRole('link',{name:'Abrir OEE',exact:true}).click();
    await page.getByRole('heading',{name:'OEE — Eficiência Global',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('dark')),true);
    for(const route of ['/oee','/celulas-metas','/qualidade','/manual','/login']){
      await page.goto(`${origin}/#${route}`);await page.reload();await page.waitForTimeout(700);
      for(const dark of [true,false]){await appearance(page,dark);await capture(page,`${route.slice(1)}-${width}-${dark?'dark':'light'}`);}
    }
    await page.goto(origin);await page.getByTestId('shared-card').waitFor();const second=await context.newPage();await second.goto(origin);await second.getByTestId('shared-card').waitFor();
    await page.getByRole('button',{name:'Trocar aparência'}).click();
    await second.waitForFunction(()=>document.documentElement.classList.contains('dark'));
    await second.reload();await second.waitForFunction(()=>document.documentElement.classList.contains('dark'));
    assert.deepEqual(errors,[]);await context.close();
  }
  await writeFile(path.join(artifacts,'results.json'),JSON.stringify({passed:true,scenarios:results.length,results,appearanceChecks},null,2));
  console.log('GLOBAL_THEME_PASS',JSON.stringify({scenarios:results.length,portals:true,persistence:true,tabSync:true,legacyCards:true,semanticAlertColors:true,scopedWorkspace:true,originalDetails:true,contrast:true}));
} finally {
  await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true});
}
