import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { build } from 'vite';
import { chromium } from 'playwright';
import ExcelJS from 'exceljs';

// Actual pages, query hooks, registry update service, Realtime invalidation and
// calculations. Only auth and server transport/data are synthetic. Two browser
// contexts have independent caches and share this isolated HTTP fixture.
const repo = process.cwd(), root = await mkdtemp(path.join(repo, '.goal-sync-smoke-'));
const out = path.join(root, 'dist'), artifacts = path.join(repo, 'artifacts/gamification-theme');
await mkdir(artifacts, { recursive: true });
let browser, server, page;
const results = [];
const now = new Date(), month = now.toISOString().slice(0, 7), today = now.toISOString().slice(0, 10);
const goal = (id, cell, unit, target) => ({ id, date: today, cell_name: cell, shift: '1º Turno', metric_unit: unit, target, capacity: 300, updated_at: now.toISOString() });
const entries = [60, 40].map((n, i) => ({ id: `e${i}`, date: today, cell: 'Corte', shift: '1º Turno', produced: n, pieces_quantity: n, sheet_count: 0, metric_unit: 'sheets', source: 'collection_fabric_v3', target: 9999, planned_target: 9999, created_at: now.toISOString(), approval_status: 'valid' }));
entries.push({ id: 'decimal', date: today, cell: 'Bordo', shift: '1º Turno', produced: 12, edge_meters: 12.75, metric_unit: 'meters', target: 9999, created_at: now.toISOString() });
const originalEntries = JSON.stringify(entries);
const monthSize = new Date(now.getUTCFullYear(), now.getUTCMonth() + 1, 0, 12).getDate();
const tables = { production_entries: entries, production_daily_goals: [], workday_calendar: Array.from({ length: monthSize }, (_, i) => ({ id: `c${i}`, date: `${month}-${String(i + 1).padStart(2, '0')}`, is_workday: i + 1 === Number(today.slice(-2)) })) };
let goalWrites = 0;
await writeFile(path.join(root, 'auth.js'), `export const useAuth=()=>({user:{id:'test-account',name:'Gestor teste',role:'admin',permission_version:1}});`);
await writeFile(path.join(root, 'cells.js'), `export const useCells=()=>({activeCells:[{id:'corte',name:'Corte'},{id:'bordo',name:'Bordo'}]});`);
await writeFile(path.join(root, 'db.js'), `export const base44={entities:{ProductionEntry:{list:async()=>[]}},functions:{invoke:async()=>{throw new Error('No email writes in fixture')}}};`);
await writeFile(path.join(root, 'transport.js'), `
const handlers=[];
const req=(name,args)=>{const promise=Promise.resolve().then(()=>{
 if(name!=='get_gamification_production_v1')throw new Error('Unexpected RPC '+name);
 return {data:{groups:[{cell:'Corte',cell_key:'corte',unit:'pieces',quantity:100,entry_count:2,member_ids:['op-a'],members:[{operator_id:'op-a',name:'Operador teste'}]}],active_teams:[],attribution_policy:'equal_share_v1',generated_at:new Date().toISOString()},error:null};
});promise.abortSignal=()=>promise;return promise;};
export const supabase={
 from(table){const plan={table,filters:[],orders:[]};const query={};
  query.select=()=>query;query.abortSignal=()=>query;
  for(const op of ['gte','lte','lt','eq','not'])query[op]=(...args)=>{plan.filters.push([op,...args]);return query;};
  query.order=(field,options={})=>{plan.orders.push([field,options.ascending!==false]);return query;};
  query.range=(from,to)=>{plan.range=[from,to];return query;};query.limit=n=>{plan.limit=n;return query;};
  query.update=payload=>{plan.update=payload;return query;};query.single=()=>{plan.single=true;return query;};
  query.then=(resolve,reject)=>{
   if(window.fixture.denied&&table==='production_daily_goals')return Promise.resolve({data:null,error:{message:'permission denied for production_daily_goals'}}).then(resolve,reject);
   return fetch('/fixture/query',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(plan)}).then(r=>r.json()).then(resolve,reject);
  };return query;
 },rpc:req,
 channel(){const channel={on:(_event,filter,handler)=>{handlers.push([filter.table,handler]);return channel;},subscribe:fn=>{fn?.('SUBSCRIBED');return channel;}};return channel;},removeChannel(){},
};
window.fixture.emitGoal=()=>handlers.filter(([table])=>table==='production_daily_goals').forEach(([,fn])=>fn({table:'production_daily_goals',eventType:'UPDATE',new:{id:'goal-corte',cell_name:'Corte'},old:{}}));
`);
const html = await readFile(path.join(repo, 'index.html'), 'utf8');
await writeFile(path.join(root, 'index.html'), html.replace('src="/src/main.jsx"', 'src="./main.jsx"'));
await writeFile(path.join(root, 'main.jsx'), `
import React,{useEffect} from 'react';import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {BrowserRouter} from 'react-router-dom';
import DailySummary from '@/pages/DailySummary';import Gamification from '@/pages/Gamification';import {useTheme} from '@/hooks/useTheme';import {useProductionRealtimeSync} from '@/hooks/useProductionRealtimeSync';import {updateProductionGoal} from '@/lib/cellsGoalsService';import '@/index.css';
const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
function App(){useTheme();useProductionRealtimeSync();useEffect(()=>{window.fixture.invalidate=()=>client.invalidateQueries({queryKey:['productionDailyGoals']});},[]);
 const save=async()=>{await updateProductionGoal('goal-corte',{date:'${today}',shift:'1º Turno',cell_name:'Corte',metric_unit:'pieces',target:200,capacity:300});await client.invalidateQueries({queryKey:['productionDailyGoals']});window.fixture.saved=true;};
 return <><button onClick={save}>Salvar meta de teste</button>{new URLSearchParams(location.search).get('view')==='daily'?<DailySummary/>:<Gamification/>}</>;}
createRoot(document.getElementById('root')).render(<BrowserRouter><QueryClientProvider client={client}><App/></QueryClientProvider></BrowserRouter>);
`);
function query(plan) {
  let rows = [...(tables[plan.table] || [])];
  for (const [op, field, value, negated] of plan.filters) rows = rows.filter(row => op === 'not' ? row[field] !== negated : op === 'eq' ? row[field] === value : op === 'gte' ? row[field] >= value : op === 'lte' ? row[field] <= value : row[field] < value);
  if (plan.update) {
    assert.equal(plan.table, 'production_daily_goals', 'No production writes permitted');
    rows.forEach(row => Object.assign(row, plan.update, { updated_at: new Date().toISOString() })); goalWrites++;
  }
  for (const [field, ascending] of [...plan.orders].reverse()) rows.sort((a, b) => String(a[field] ?? '').localeCompare(String(b[field] ?? '')) * (ascending ? 1 : -1));
  if (plan.range) rows = rows.slice(plan.range[0], plan.range[1] + 1);
  if (plan.limit) rows = rows.slice(0, plan.limit);
  return { data: plan.single ? rows[0] : rows, error: null };
}
async function capture(p, name) { await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: path.join(artifacts, name + '.png'), fullPage: true, animations: 'disabled' }); }
try {
  process.env.VITE_APP_BASE = '/';
  await build({ configFile: path.join(repo, 'vite.config.js'), root, publicDir: path.join(repo, 'public'), resolve: { alias: [
    { find: '@/lib/supabaseClient', replacement: path.join(root, 'transport.js') }, { find: '@/lib/AuthContext', replacement: path.join(root, 'auth.js') },
    { find: '@/hooks/useCells', replacement: path.join(root, 'cells.js') }, { find: '@/lib/localDb', replacement: path.join(root, 'db.js') }, { find: '@', replacement: path.join(repo, 'src') },
  ] }, build: { outDir: out, emptyOutDir: true }, logLevel: 'warn' });
  server = createServer(async (req, res) => {
    if (req.url === '/fixture/query') {
      let body = ''; for await (const chunk of req) body += chunk;
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(query(JSON.parse(body)))); return;
    }
    const file = path.resolve(out, decodeURIComponent(new URL(req.url, 'http://localhost').pathname).slice(1) || 'index.html');
    if (!file.startsWith(out + path.sep)) { res.writeHead(404); res.end(); return; }
    try { const content = await readFile(file); res.writeHead(200, { 'Content-Type': ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' })[path.extname(file)] || 'application/octet-stream' }); res.end(content); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
  for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
    tables.production_daily_goals = [goal('goal-corte', 'Corte', 'pieces', 100), goal('goal-bordo', 'Bordo', 'meters', 25.5)];
    const contexts = [];
    const errors = [];
    for (let i = 0; i < 2; i++) {
      const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'reduce', serviceWorkers: 'block' }); contexts.push(context);
      await context.route('**/*', r => new URL(r.request().url()).origin === origin ? r.continue() : r.abort());
      await context.addInitScript(theme => { localStorage.setItem('theme', theme); window.fixture = {}; }, theme);
      const p = await context.newPage(); p.setDefaultTimeout(12000); p.on('pageerror', e => errors.push(e.message));
    }
    const [daily, game] = contexts.map(c => c.pages()[0]); page = daily;
    await daily.goto(`${origin}/?view=daily`); await game.goto(`${origin}/?view=game`);
    const matrix = daily.getByRole('table', { name: 'Produção por célula, turno e unidade' });
    const score = game.getByRole('table', { name: 'Ranking de metas vigentes' });
    const dailyRow = matrix.locator('tbody tr').filter({ has: daily.getByRole('rowheader', { name: 'Corte', exact: true }) });
    const scoreRow = score.locator('tbody tr').filter({ hasText: 'Corte' });
    await dailyRow.waitFor(); await scoreRow.waitFor();
    const people = game.getByTestId('production-people-ranking');
    await people.getByRole('table', { name: 'Ranking de produção' }).waitFor();
    await people.getByRole('button', { name: 'Operadores', exact: true }).click();
    await people.getByRole('cell', { name: 'Operador teste', exact: true }).waitFor();
    assert.equal(await dailyRow.locator(':scope > th, :scope > td').nth(3).innerText(), '100');
    assert.equal(await dailyRow.locator(':scope > th, :scope > td').nth(4).innerText(), '100');
    assert.equal(await scoreRow.locator('td').nth(7).innerText(), '130');
    await daily.getByRole('button', { name: 'Salvar meta de teste' }).click();
    await daily.waitForFunction(() => window.fixture.saved);
    await game.evaluate(() => window.fixture.emitGoal());
    await game.waitForFunction(() => [...document.querySelectorAll('[aria-label="Ranking de metas vigentes"] tbody tr')].some(row => row.textContent.includes('Corte') && row.children[3].textContent === '200'));
    assert.equal(await dailyRow.locator(':scope > th, :scope > td').nth(3).innerText(), '200');
    assert.equal(await dailyRow.locator(':scope > th, :scope > td').nth(4).innerText(), '100');
    assert.equal(await scoreRow.locator('td').nth(6).innerText(), '50%');
    assert.equal(await scoreRow.locator('td').nth(7).innerText(), '40');
    assert.equal(JSON.stringify(entries), originalEntries);
    await daily.getByLabel('Unidade dos indicadores', { exact: true }).selectOption('meters');
    assert.equal(await daily.locator('[data-kpi="Atingimento"]').innerText(), '50%');
    await game.getByLabel('Unidade das metas', { exact: true }).selectOption('meters');
    await score.getByRole('cell', { name: '12,75', exact: true }).first().waitFor();
    for (const p of [daily, game]) assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'No page-wide horizontal overflow');
    assert.equal(await people.getByRole('alert').count(), 0);
    await daily.locator('.recharts-area-dot').first().waitFor();
    await capture(daily, `summary-${width}-${theme}`); await capture(game, `gamification-${width}-${theme}`);
    await daily.getByRole('button', { name: 'Exportar', exact: true }).click();
    const downloadPromise = daily.waitForEvent('download');
    await daily.getByRole('menuitem', { name: /Excel/ }).click();
    const download = await downloadPromise; const file = path.join(artifacts, `summary-${width}-${theme}.xlsx`); await download.saveAs(file);
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.readFile(file);
    let checked = false;
    workbook.eachSheet(sheet => {
      let header;
      sheet.eachRow(row => {
        const values = row.values;
        if (values.includes('Meta vigente') && values.includes('Célula')) header = values;
        else if (header && values[header.indexOf('Célula')] === 'Corte') {
          assert.equal(values[header.indexOf('Meta vigente')], 200); assert.equal(values[header.indexOf('Realizado')], 100); checked = true;
        }
      });
    });
    assert.ok(checked, 'Export contains authoritative target and unchanged output');
    await game.getByRole('combobox', { name: 'Mês', exact: true }).click();
    await game.getByRole('listbox').waitFor();
    assert.equal(await game.getByRole('option').count(), 12);
    await game.keyboard.press('Escape');
    await game.evaluate(async () => { window.fixture.denied = true; await window.fixture.invalidate(); });
    await game.getByTestId('goal-ranking').getByRole('alert').waitFor();
    assert.equal(await game.getByRole('table', { name: 'Ranking de metas vigentes' }).count(), 0);
    assert.deepEqual(errors, []);
    results.push({ width, theme, independentCaches: 2, updatedGoal: 200, preservedProduction: 100, attainment: 50, recalculatedPoints: 40, decimal: 12.75, excel: true, permissionFailure: true, participantRanking: true, singleChartPoint: true, monthMenu: true });
    await Promise.all(contexts.map(c => c.close()));
  }
  await writeFile(path.join(artifacts, 'results.json'), JSON.stringify({ passed: true, results, goalWrites, productionWrites: 0 }, null, 2));
  console.log('GOAL_SYNC_BROWSER_PASS', results.length, 'two-context light/dark/mobile/desktop scenarios');
} catch (error) { if (page && !page.isClosed()) await capture(page, 'failure').catch(() => {}); throw error; }
finally { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); await rm(root, { recursive: true, force: true }); }
