import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { build } from 'vite';
import { chromium } from 'playwright';
import ExcelJS from 'exceljs';
import {emptyDashboardAuditHttpFixture} from '../tests/admin-completion-metrics/partition-fixtures.mjs';

// Real Dashboard, queries, KPI components, charts and export engine.
// Only remote data/auth/layout persistence and unrelated lot polling are stubbed.
// No account, credential, network data or writes to the production database.
const repo = process.cwd();
const root = await mkdtemp(path.join(repo, '.goal-kpi-'));
const out = path.join(root, 'dist');
const artifacts = path.join(repo, 'goal-kpi-artifacts');
await mkdir(artifacts, { recursive: true });
const aliases = [];
async function stub(name, code) {
  const file = path.join(root, `${aliases.length}.jsx`);
  await writeFile(file, code);
  aliases.push({ find: name, replacement: file });
}
await stub('@/lib/AuthContext', 'export const useAuth = () => ({ user: { id: "goal-smoke-admin", name: "Validação sintética", role: "admin", active: true } });');
await stub('@/hooks/useCells', 'const activeCells = ["Bordo","Corte","Embalagem"].map(name=>({name,active:true,shift_hours:{shift1:8,shift2:7,shift3:6}})); export const useCells=()=>({activeCells});');
await stub('@/hooks/useSectors', 'const sectors=[{id:"goal-smoke-sector",name:"Produção sintética",active:true,cells:["Bordo","Corte","Embalagem"].map(name=>({name}))}]; export const useSectors=()=>({sectors,isAdmin:true,accessEnforced:true,isLoading:false,error:null,refetch:async()=>{}});');
await stub('@/lib/KioskContext', 'export const useKiosk=()=>({kiosk:false,toggleKiosk:()=>{}});');
await stub('@/hooks/useDashboardLayout', 'export const useDashboardLayout=(ids)=>({order:ids.filter(id=>id!=="generalLotProgress"),hidden:[],sizes:{},ready:true,saving:false,reorder:()=>{},toggleHidden:()=>{},toggleSize:()=>{}});');
await stub('@/hooks/useLowEfficiencyAlert', 'export const useLowEfficiencyAlert=()=>({open:false,alerts:[],dismiss:()=>{}});');
await stub('@/hooks/usePerformanceAlert', 'export const usePerformanceAlert=()=>{};');
await stub('@/hooks/useEfficiencyDropAlert', 'export const useEfficiencyDropAlert=()=>{};');
await stub('@/components/dashboard/GeneralLotProgressPanel', `export {canShowOperationalLotProgress} from ${JSON.stringify(path.join(repo,'src/components/dashboard/GeneralLotProgressPanel.jsx'))}; export default function UnrelatedLotFixture(){return null;}`);
await stub('@/lib/dashboardData', `
const day = '2026-09-21';
const row = {date:day,cell:'Bordo',shift:'1º Turno',hour:'14:00',metric_unit:'meters',target:0,scrap:0,downtime:0,approval_status:'valid'};
window.goalFixture = { entries:[{...row,id:'a',produced:875},{...row,id:'b',hour:'15:00',produced:125}],
  goals:[{id:'g',date:'2026-07-29',cell_name:'Bordo',shift:'1º Turno',metric_unit:'meters',target:3000,capacity:9999}],calendar:[],failGoals:false };
export const fetchDashboardProductionEntries=async()=>structuredClone(window.goalFixture.entries);
export const fetchDashboardYearBounds=async()=>({oldestDate:day,newestDate:day});
export const fetchDashboardGoalContext=async()=>{ if(window.goalFixture.failGoals) throw new Error('Falha sintética de consulta'); return structuredClone({goals:window.goalFixture.goals,calendar:window.goalFixture.calendar}); };
export const fetchDashboardQualityContext=async()=>[];
`);
aliases.push({ find: '@', replacement: path.join(repo, 'src') });
const html = await readFile(path.join(repo, 'index.html'), 'utf8');
await writeFile(path.join(root, 'index.html'), html.replace('src="/src/main.jsx"', 'src="./main.jsx"'));
await writeFile(path.join(root, 'main.jsx'), `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import Dashboard from '@/pages/Dashboard';
import '@/index.css';
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
window.goalQueryClient=client;
window.refreshGoalFixture=()=>Promise.all([client.invalidateQueries({queryKey:['dailyGoals']}),client.invalidateQueries({queryKey:['production']})]);
createRoot(document.getElementById('root')).render(<MemoryRouter><QueryClientProvider client={client}><Dashboard /></QueryClientProvider></MemoryRouter>);
`);
let server, browser;
const results=[];
try {
  process.env.VITE_APP_BASE='/ac-prod/';
  // Keep the real CSP allowlist; every request is fulfilled/aborted locally.
  process.env.VITE_SUPABASE_URL='https://uozuzdfvnufsjsonswag.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY='sb_publishable_fixture';
  await build({configFile:path.join(repo,'vite.config.js'),root,publicDir:path.join(repo,'public'),resolve:{alias:aliases},build:{outDir:out,emptyOutDir:true},logLevel:'warn'});
  server=createServer(async(req,res)=>{
    const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    const filename=path.resolve(out,pathname.replace(/^\/ac-prod\//,'')||'index.html');
    if(!pathname.startsWith('/ac-prod/')||!filename.startsWith(out+path.sep)){res.writeHead(404);res.end();return;}
    try{
      const data=await readFile(filename);
      const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'}[path.extname(filename)]||'application/octet-stream';
      res.writeHead(200,{'Content-Type':mime});res.end(data);
    }catch{res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  browser=await chromium.launch();
  for(const width of [390,1280]){
    const context=await browser.newContext({viewport:{width,height:1000},acceptDownloads:true});
    await context.route('**/*.supabase.co/**',emptyDashboardAuditHttpFixture);
    const page=await context.newPage();
    const pageErrors=[];
    page.on('pageerror',error=>{pageErrors.push(error.message);console.error('DASHBOARD_PAGE_ERROR',error.stack);});
    await page.goto(`http://127.0.0.1:${server.address().port}/ac-prod/`);
    // Native date editing emits intermediate four-digit years such as 0003.
    // The actual dashboard must survive the change and accept the final date.
    for (const date of ['0003-10-31', '0099-01-02', '0001-01-01']) {
      await page.getByLabel('Data do painel').fill(date);
      await page.waitForFunction(value => window.goalQueryClient.getQueryCache().getAll().some(query =>
        query.queryKey[0] === 'production' && query.queryKey.includes(value) && query.state.status === 'success'), date);
      assert.equal(await page.getByRole('heading', {name:'Painéis de Produtividade',exact:true}).count(),1);
      assert.deepEqual(pageErrors,[]);
    }
    await page.getByRole('combobox',{name:'Período do painel'}).click();
    await page.getByRole('option',{name:'Período personalizado',exact:true}).click();
    await page.getByLabel('Data inicial do painel').fill('2030-01-01');
    await page.getByRole('alert').filter({hasText:'A data final deve ser igual ou posterior'}).waitFor();
    assert.equal(await page.getByRole('heading',{name:'Painéis de Produtividade',exact:true}).count(),1);
    assert.deepEqual(pageErrors,[]);
    await page.getByRole('combobox',{name:'Período do painel'}).click();
    await page.getByRole('option',{name:'Dia',exact:true}).click();
    await page.getByLabel('Data do painel').fill('2026-09-21');
    // Card da etapa na unidade dela: Bordo em metros, meta do cadastro contada uma vez.
    const cardSelector=unit=>`[data-stage-card="Bordo"][data-unit="${unit}"]`;
    const card=unit=>page.locator(cardSelector(unit));
    const cardHas=(unit,text)=>page.waitForFunction(([selector,value])=>document.querySelector(selector)?.textContent.includes(value),[cardSelector(unit),text]);
    await cardHas('meters','33,3% da meta de 3.000 metros');
    assert.equal(await card('meters').locator('[data-stage-value]').innerText(),'1.000');
    assert.match(await card('meters').innerText(),/33,3% da meta de 3\.000 metros/);
    assert.equal(await page.getByRole('button',{name:'Exportar',exact:true}).count(),1);
    const noOverflow=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Horizontal page overflow');
    await noOverflow();
    assert.equal(await page.getByRole('region',{name:'Insights de produção e metas'}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Gerar insights'}).count(),0);
    await noOverflow();
    for(const dark of [false,true]){
      await page.evaluate(d=>document.documentElement.classList.toggle('dark',d),dark);
      await page.waitForTimeout(400);
      await page.locator('.lf-flow-stages').screenshot({path:path.join(artifacts,`kpis-${width}-${dark?'dark':'light'}.png`)});
    }
    await page.evaluate(()=>document.documentElement.classList.remove('dark'));
    // Click the real export menu and reopen the file. Two reads, one daily target.
    await page.getByRole('button',{name:'Exportar',exact:true}).click();
    const pending=page.waitForEvent('download',{timeout:25000}); pending.catch(()=>{});
    await page.getByRole('group',{name:/Período selecionado/}).getByRole('menuitem',{name:/^Excel/}).click();
    const download=await pending;
    assert.equal(await download.failure(),null);
    const filename=path.join(artifacts,`metas-${width}.xlsx`);
    await download.saveAs(filename);
    const workbook=new ExcelJS.Workbook(); await workbook.xlsx.load(await readFile(filename));
    assert.equal(workbook.getWorksheet('DADOS').rowCount,3);
    const summary=workbook.getWorksheet('RESUMO');
    let exportedTarget;
    summary.eachRow(row=>{if(row.getCell(1).value==='Meta · metros')exportedTarget=row.getCell(2).value;});
    assert.equal(exportedTarget,3000);
    assert.ok(workbook.getWorksheet('ANÁLISE').rowCount>5);
    // The removed suggestion panel must not remove the goal-origin audit in exports.
    let historicalOrigin = false;
    workbook.getWorksheet('ANÁLISE').eachRow(row => row.eachCell(cell => {
      const value = cell.value;
      if ((value instanceof Date ? value.toISOString().slice(0,10) : String(value)) === '2026-07-29') historicalOrigin = true;
    }));
    assert.equal(historicalOrigin,true);
    // Simulate a registry mutation using the existing invalidation namespace.
    await page.evaluate(async()=>{window.goalFixture.goals[0].target=2000;await window.goalQueryClient.invalidateQueries({queryKey:['dailyGoals']});});
    await cardHas('meters','50% da meta de 2.000 metros');
    // A failed refetch must not say there are no registered goals, or show 50%.
    await page.evaluate(async()=>{window.goalFixture.failGoals=true;await window.refreshGoalFixture();});
    await page.getByRole('alert').filter({hasText:'metas ou o calendário'}).waitFor();
    await page.waitForFunction(selector=>document.querySelector(`${selector} [data-stage-reason="unavailable"]`),cardSelector('meters'));
    assert.match(await card('meters').innerText(),/Indisponível/);
    assert.doesNotMatch(await card('meters').innerText(),/% da meta/);
    assert.equal(await page.getByRole('button',{name:'Exportar',exact:true}).isDisabled(),true);
    // Restore and test the known volume protocol, without manufacturing meters.
    await page.evaluate(async()=>{window.goalFixture.failGoals=false;window.goalFixture.entries=window.goalFixture.entries.map(e=>({...e,entry_mode:'manual_volume',pieces_quantity:e.produced,edge_meters:0}));await window.refreshGoalFixture();});
    // Production-bearing units win the initial selection: pieces must be
    // visible immediately even when the registry lists physical goals first.
    await page.waitForFunction(selector=>document.querySelector(`${selector} [data-stage-value]`)?.textContent==='1.000',cardSelector('pieces'));
    assert.match(await card('pieces').innerText(),/sem meta cadastrada nesta unidade/);
    assert.doesNotMatch(await card('pieces').innerText(),/% da meta/);
    assert.equal(await page.getByText('Peças não são metros nem chapas',{exact:true}).count(),0);
    // Metros: a meta continua no card e a produção fica "A medir", sem fabricar metros nem percentual.
    await page.waitForFunction(selector=>document.querySelector(`${selector} [data-stage-value]`)?.textContent==='A medir',cardSelector('meters'));
    assert.match(await card('meters').innerText(),/Medição parcial/);
    assert.doesNotMatch(await card('meters').innerText(),/% da meta/);
    // Tocar na etapa escolhe a unidade (antes, as abas peças/metros na barra).
    await card('meters').click();
    await page.waitForFunction(selector=>document.querySelector(selector)?.getAttribute('aria-pressed')==='true',cardSelector('meters'));
    await card('pieces').click();
    await page.waitForFunction(selector=>document.querySelector(selector)?.getAttribute('aria-pressed')==='true',cardSelector('pieces'));
    assert.equal(await card('pieces').locator('[data-stage-value]').innerText(),'1.000');
    await noOverflow();
    await page.locator('.lf-flow-stages').screenshot({path:path.join(artifacts,`pecas-${width}.png`)});
    // Annual filter uses per-date goal history and keeps the single export menu.
    await page.getByRole('combobox',{name:'Período do painel'}).click();
    await page.getByRole('option',{name:'Ano',exact:true}).click();
    await page.getByRole('combobox',{name:'Filtro de ano'}).click();
    await page.getByRole('option',{name:'Resumo anual · 2026'}).click();
    await page.getByText('Resumo Anual de Produção — 2026',{exact:true}).waitFor();
    await noOverflow();
    assert.deepEqual(pageErrors,[]);
    results.push({width,kpiTarget:3000,readings:2,targetCountedOnce:true,attainment:33.33333333333333,
      registryInvalidation:true,queryFailureSafe:true,piecesNotMeters:true,productionUnitSelectedByDefault:true,sectorWrapperRendered:true,dateEditingSafe:true,annualRender:true,exportedTarget,noHorizontalOverflow:true});
    await context.close();
  }
  await writeFile(path.join(artifacts,'results.json'),JSON.stringify(results,null,2));
  console.log('DASHBOARD_GOAL_KPI_PASS',JSON.stringify(results));
}catch(error){
  for(const context of browser?.contexts()||[])for(const page of context.pages()){
    console.error('DASHBOARD_GOAL_FAILURE',JSON.stringify(await page.evaluate(()=>({text:document.body.innerText.slice(0,3500),queries:window.goalQueryClient?.getQueryCache().getAll().map(q=>({key:q.queryKey,status:q.state.status,fetch:q.state.fetchStatus,error:q.state.error?.message}))}))));
    await page.screenshot({path:path.join(artifacts,'failure.png'),fullPage:true});
  }
  throw error;
}finally{
  await browser?.close();
  if(server)await new Promise(resolve=>server.close(resolve));
  await rm(root,{recursive:true,force:true});
}
