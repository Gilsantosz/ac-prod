import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';

// Exercise the actual pages/charts/dialogs with synthetic data. No live account.
const repo = process.cwd();
const root = await mkdtemp(path.join(repo, '.mes-dashboard-'));
const phase = process.env.MES_REFERENCE_PHASE || 'after';
const artifacts = path.join(repo, 'docs/design-block1/mes', phase);
const failures = [];
if (!['before', 'after'].includes(phase)) throw new Error('Invalid evidence phase');
await mkdir(artifacts, { recursive: true });
const aliases = [];
async function stub(name, source) {
  const target = path.join(root, `${aliases.length}.js`);
  await writeFile(target, source);
  aliases.push({ find: name, replacement: target });
}
await stub('@/lib/AuthContext', `export const useAuth=()=>({user:{id:'synthetic-admin',role:'admin',permission_version:1}});`);
// This harness mounts isolated pages, without the authenticated application shell.
// Workspace switching/revocation has its own full-shell Playwright scenarios.
await stub('@/components/sectors/SectorWorkspace', `export const useSectorWorkspace=()=>null;`);
await stub('@/lib/supabaseClient', `
const now = new Date().toISOString();
const piece = { id:'p1', piece_uid:'INTERNO-1', traceability_code:'09907624', piece_name:'TAMPONAMENTO INFERIOR 2575X250X15X250 MDF VERDE FLORESTA DESCRIÇÃO COMPLETA', width:450, thickness:15, length:720, production_orders:{ order_number:'PED-123', customer_name:'Cliente teste' } };
window.mesFixture = { fail:false, queries:[], alerts:Array.from({length:83},(_,i)=>({ id:String(i).padStart(5,'0'), triggered_at:new Date(new Date(now).getTime() - (i % 14) * 86400000).toISOString(), cell:['Borda','Corte','Usinagem','Furação','Marcenaria','Separação','Embalagem'][i % 7], severity:i % 9===0?'critical':i % 4===0?'high':'warning', resolved:i>=70, signature:(i===80?'high_duplicates':i===81?'collection_error':['stuck_pieces_group','late_lot','pending_rework','collection_error','blocked_lot','pending_replacement'][i%6])+':'+i, message:'Lote do Cliente PED-'+(i===82?'999':'123')+' · Alerta '+i, metadata:{ type:i===80?'high_duplicates':i===81?'collection_error':['stuck_pieces_group','late_lot','pending_rework','collection_error','blocked_lot','pending_replacement'][i%6], piece_count:i<80?1:0, piece_ids:i<80?['p1']:[], general_lot_code:'CARGA-1', client_lot_code:i===82?'PED-999':'PED-123', customer_name:'Cliente teste' } })) };
function filtered(f={}) { return window.mesFixture.alerts.filter(a=> (!f.day||new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(a.triggered_at))===f.day)&&(!f.cell||a.cell===f.cell)&&(!f.severity||a.severity===f.severity)&&(!f.type||a.metadata.type===f.type)&&(!f.lot||a.metadata.general_lot_code===f.lot)&&(f.resolved==null||a.resolved===f.resolved)&&(!f.search||JSON.stringify([a.message,a.metadata]).toLowerCase().includes(f.search.toLowerCase()))); }
export const supabase = { rpc(name, {p_filters:f={}}={}) {
 if(name==='get_mes_alert_configuration_v1')return Promise.resolve({data:{complete:true,rules:[],count:0,rules_version:1},error:null});
 let offset=0,to=39,dateWindow=null,responsible=null;
 const q={select(){return q},eq(field,value){if(field==='metadata->>responsible_name')responsible=value;return q},order(){return q},or(expression){const dates=[...expression.matchAll(/(?:gte|lt)\.([^,)]+)/g)].map(match=>match[1]);dateWindow={from:dates[0],until:dates[1]};return q},range(a,b){offset=a;to=b;return q},abortSignal(){return q},then(resolve){
  if(window.mesFixture.fail){resolve({error:new Error('Falha sintética')});return;}
  const rows=filtered(f).filter(a=>!responsible||a.metadata.responsible_name===responsible).sort((a,b)=>new Date(b.triggered_at)-new Date(a.triggered_at)||a.id.localeCompare(b.id)).filter(a=>!dateWindow||(new Date(a.triggered_at||a.created_at)>=new Date(dateWindow.from)&&new Date(a.triggered_at||a.created_at)<new Date(dateWindow.until)));
  if(name==='get_mes_dashboard_alerts_v1'){resolve({data:rows.slice(offset,to+1),count:rows.length});return;}
  // Match the production summary contract: groups have no alert id, message or piece_ids.
  const groups=new Map();for(const a of rows){const key=JSON.stringify([a.cell,a.severity,a.resolved,a.metadata.type,a.triggered_at.slice(0,10),a.metadata.responsible_name]); if(!groups.has(key))groups.set(key,{cell:a.cell,severity:a.severity,resolved:a.resolved,triggered_at:a.triggered_at,_count:0,metadata:{type:a.metadata.type,responsible_name:a.metadata.responsible_name,general_lot_code:a.metadata.general_lot_code,piece_count:0}});const g=groups.get(key);g._count++;g.metadata.piece_count+=a.metadata.piece_count||0;}
  resolve({data:{complete:true,groups:[...groups.values()]}});
 }};return q;
}, from(table) {
  let rows=table==='alert_logs' ? window.mesFixture.alerts : table==='production_pieces' ? [piece] : table==='production_stage_readings' ? [{id:'r1',piece_id:'p1',status:'duplicate',tag_value:'09907624',created_at:now,cell_name:'Borda',operator:'Operador teste'}] : table==='production_collection_events' ? [{id:'e1',raw_value:'09908881',result_status:'not_found',created_at:now,cell_name:'Borda',error_message:'Código não cadastrado'}] : [];
  window.mesFixture.queries.push(table);
  let single=false, limit=Infinity;
  const q = {select(){return q},order(){return q},limit(n){limit=n;return q},gt(key,value){rows=rows.filter(row=>row[key]>value);return q},eq(){return q},in(){return q},not(){return q},gte(){return q},lte(){return q},or(){return q},abortSignal(){return q},maybeSingle(){single=true;return q},then(resolve){resolve(window.mesFixture.fail && table==='alert_logs'? {error:new Error('Falha sintética')} : {data:single?(rows[0]||null):rows.slice(0,limit),error:null})}};
  return q;
} };
`);
await stub('@/lib/operationalAlertService', `export const runOperationalAlertDiagnostics=async()=>({success:true}); export const resolveAlertManually=async()=>{throw new Error('Mutação bloqueada no teste')};`);
await stub('@/lib/collectionService', `export const requestPieceReplacement=async()=>{throw new Error('Mutação bloqueada no teste')};`);
if (phase === 'before') {
  for (const file of ['src/pages/MesAlertsDashboardPage.jsx', 'src/pages/MesAlertsPage.jsx', 'src/components/traceability/OperationalAlertsPanel.jsx', 'src/components/traceability/MesAlertOverview.jsx', 'src/lib/mesAlertsDashboard.js']) {
    const target = path.join(root, `base-${aliases.length}${path.extname(file)}`);
    const source = execFileSync('git',['show',`50d48531877a8258e36d12fe015f5cc2eb7c620b:${file}`],{cwd:repo,encoding:'utf8'}).replaceAll("'./", "'@/components/traceability/");
    await writeFile(target,source);
    aliases.push({find:`@/${file.slice(4).replace(/\.(jsx|js)$/,'')}`,replacement:target});
  }
}
aliases.push({ find: '@', replacement: path.join(repo, 'src') });
await writeFile(path.join(root, 'index.html'), '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script type="module" src="/main.jsx"></script></body></html>');
await writeFile(path.join(root, 'main.jsx'), `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Routes,Route} from 'react-router-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import Dashboard from '@/pages/MesAlertsDashboardPage';
import MesAlertsPage from '@/pages/MesAlertsPage';
import '@/index.css';
const client = new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
window.mesClient=client;
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/alertas-mes/dashboard']}><QueryClientProvider client={client}><Routes><Route path="/alertas-mes" element={<MesAlertsPage/>}/><Route path="/alertas-mes/dashboard" element={<Dashboard/>}/></Routes></QueryClientProvider></MemoryRouter>);
`);
let server, browser;
const results = [];
try {
  server = await createServer({ configFile:path.join(repo,'vite.config.js'), root, publicDir:false, cacheDir:path.join(repo,'tmp/mes-reference-vite-cache'), resolve:{alias:aliases}, server:{watch:null,hmr:false,host:'127.0.0.1',port:4203,strictPort:true}, logLevel:'error' });
  await server.listen();
  browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  for (const [width, dark] of [[1440,false],[1440,true],[390,false],[390,true]]) {
    const theme=dark?'dark':'light';
    const context = await browser.newContext({viewport:{width,height:1000}, colorScheme:theme});
    await context.addInitScript(d => { document.addEventListener('DOMContentLoaded',()=>document.documentElement.classList.toggle('dark',d)); },dark);
    await context.route('**/*',route=> {
      const req=route.request();
      if(new URL(req.url()).hostname==='fonts.googleapis.com') return route.fulfill({status:200,contentType:'text/css',body:''});
      if(new URL(req.url()).hostname !== '127.0.0.1' || !['GET','HEAD'].includes(req.method())) { failures.push({url:req.url(),method:req.method()}); return route.abort(); }
      return route.continue();
    });
    const page=await context.newPage();
    const errors=[]; page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:4203');
    await page.getByRole('heading',{name:'Dashboard de Alertas MES',exact:true}).waitFor();
    await page.getByRole('button',{name:/^Alertas ativos/}).waitFor();
    if(phase==='after') { await page.waitForFunction(() => {
      const paths=[...document.querySelectorAll('.mes-chart-grid .recharts-pie-sector path, .mes-chart-grid .recharts-line-curve')];
      if(paths.length < 5) return false;
      const signature=paths.map(node=>node.getAttribute('d')).join('|');
      const previous=window.__mesReferenceChartState;
      if(!previous || previous.signature!==signature) { window.__mesReferenceChartState={signature,since:performance.now()}; return false; }
      return performance.now()-previous.since>450;
    },null,{timeout:10000});
    await page.locator('.mes-trend-card .recharts-line-dot').first().waitFor(); } else await page.waitForTimeout(2200);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'dashboard page overflow');
    await page.screenshot({path:path.join(artifacts,`dashboard-${width}-${theme}.png`),fullPage:true});
    if(phase==='after') {
      const table=page.getByRole('table',{name:'Últimos alertas MES'});
      assert.equal(await page.getByRole('button',{name:/^Alertas ativos/}).locator('.mes-kpi-content strong').innerText(),'35');
      assert.equal(await table.getByRole('columnheader').count(),10);
      for(const [chartIndex,labels] of [[0,6],[2,7]]) {
        const ticks=page.locator('.mes-chart-card').nth(chartIndex).locator('.recharts-yAxis .recharts-cartesian-axis-tick text');
        assert.equal(await ticks.count(),labels,'Every category label must remain visible');
        for(const tick of await ticks.all()) assert.ok(await tick.evaluate(node=>{const text=node.getBoundingClientRect(),svg=node.ownerSVGElement.getBoundingClientRect();return text.left>=svg.left-.5&&text.right<=svg.right+.5;}),'Category label must stay inside its chart');
      }
      assert.equal(await table.getByRole('row').count(),6);
      await page.getByText('Mais filtros',{exact:true}).click();
      await page.getByLabel('Lote geral',{exact:true}).selectOption('CARGA-1');
      await table.locator('[data-alert-id="00000"]').waitFor();
      await page.getByLabel('Lote geral',{exact:true}).selectOption('');
      await page.getByText('Mais filtros',{exact:true}).click();
      const pager=page.getByRole('navigation',{name:'Paginação dos últimos alertas MES'});
      await pager.getByRole('button',{name:'Página 3',exact:true}).click();
      await table.locator('[data-alert-id="00057"]').waitFor();
      assert.equal(await pager.getByRole('button',{name:'Página 3',exact:true}).getAttribute('aria-current'),'page');
      await pager.getByRole('button',{name:'Página 1',exact:true}).click();
      await table.locator('[data-alert-id="00000"]').waitFor();
      await pager.getByRole('button',{name:'Próxima',exact:true}).click();
      await table.locator('[data-alert-id="00070"]').waitFor();
      for(let next=0;next<7;next++) await pager.getByRole('button',{name:'Próxima',exact:true}).click();
      await table.locator('[data-alert-id="00062"]').waitFor();
      assert.equal(await pager.getByRole('button',{name:'Próxima',exact:true}).isDisabled(),true);
      assert.equal(await table.getByRole('row').count(),3);
      await page.getByLabel('Situação',{exact:true}).selectOption('resolved');
      await table.locator('[data-alert-id="00070"]').waitFor();
      assert.equal(await table.getByText('Resolvido',{exact:true}).count(),5);
      await page.getByLabel('Situação',{exact:true}).selectOption('');
      await page.getByLabel('Período',{exact:true}).selectOption('today');
      await table.locator('[data-alert-id="00014"]').waitFor();
      await page.getByLabel('Período',{exact:true}).selectOption('all');
      await page.getByLabel('Pedido ou cliente',{exact:true}).fill('SEM RESULTADO');
      await page.getByText('Nenhum alerta encontrado para os filtros selecionados.',{exact:true}).waitFor();
      await page.getByLabel('Pedido ou cliente',{exact:true}).fill('');
      await table.locator('[data-alert-id="00000"]').waitFor();
      await table.getByRole('button',{name:/Abrir detalhes:.*Alerta 0$/}).click();
      const detail=page.getByRole('dialog').last();
      await detail.getByText('09907624',{exact:true}).first().waitFor();
      await detail.getByText('450 x 15 x 720 mm',{exact:true}).first().waitFor();
      await detail.getByText('PED-123',{exact:true}).first().waitFor();
      await detail.getByRole('button',{name:'Enviar para reposição',exact:true}).waitFor();
      await page.screenshot({path:path.join(artifacts,`detail-${width}-${theme}.png`)});
      await detail.getByRole('button',{name:'Fechar',exact:true}).click();
      assert.equal(await page.getByLabel('Responsável',{exact:true}).isDisabled(),true);
      await page.evaluate(async()=>{window.mesFixture.alerts.forEach((a,i)=>{a.metadata.responsible_name=i%2?'Responsável B':'Responsável A';});await window.mesClient.invalidateQueries({queryKey:['all-alerts-list']});});
      await page.getByLabel('Responsável',{exact:true}).selectOption('Responsável A');
      await table.locator('[data-alert-id="00000"]').waitFor();
      assert.equal(await table.getByText('Responsável A',{exact:true}).count(),5);
      assert.equal(await table.getByText('Responsável B',{exact:true}).count(),0);
      await page.getByLabel('Responsável',{exact:true}).selectOption('');
      await page.evaluate(async()=>{window.mesFixture.alerts.forEach(a=>delete a.metadata.responsible_name);await window.mesClient.invalidateQueries({queryKey:['all-alerts-list']});});
    }
    await page.getByRole('link',{name:'Voltar aos alertas',exact:true}).click();
    await page.getByText('Pedido PED-123 · Alerta 0',{exact:true}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'central page overflow');
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:path.join(artifacts,`operational-${width}-${theme}.png`),fullPage:true});
    if(phase==='after') await page.screenshot({path:path.join(artifacts,`operational-top-${width}-${theme}.png`)});
    if(phase==='after') {
      await page.getByLabel('Tipo de Alerta',{exact:true}).selectOption('high_duplicates');
      await page.getByText('Nenhum alerta localizado!',{exact:true}).waitFor();
      await page.getByLabel('Situação',{exact:true}).selectOption('all');
      await page.getByText('Pedido PED-123 · Alerta 80',{exact:true}).waitFor();
      await page.getByRole('button',{name:'Abrir Detalhes',exact:true}).click();
      const detail=page.getByRole('dialog');
      await detail.getByText('09907624',{exact:true}).first().waitFor();
      await detail.getByRole('button',{name:'Fechar',exact:true}).click();
      await page.getByLabel('Tipo de Alerta',{exact:true}).selectOption('all');
      await page.getByLabel('Situação',{exact:true}).selectOption('unresolved');
      await page.getByRole('button',{name:'Resolver Alerta',exact:true}).first().click();
      await page.getByRole('dialog').getByRole('heading',{name:'Resolver Alerta MES',exact:true}).waitFor();
      await page.getByLabel('Observação de Resolução',{exact:true}).fill('Rascunho sintético, cancelado sem envio');
      await page.getByRole('button',{name:'Cancelar',exact:true}).click();
    }
    assert.deepEqual(errors,[]);
    results.push({width,theme,phase,passed:true,pageErrors:errors});
    await context.close();
  }
  assert.deepEqual(failures,[],'Unexpected network or write attempts');
  await writeFile(path.join(artifacts,'results.json'),JSON.stringify({results,blockedRequests:failures},null,2));
  console.log(JSON.stringify(results));
} catch(error) {
  process.exitCode=1;
  for(const context of browser?.contexts()||[]) for(const page of context.pages()) {
    await page.screenshot({path:path.join(artifacts,'failure.png'),fullPage:true}).catch(()=>{});
    await writeFile(path.join(artifacts,'failure.txt'),await page.locator('body').innerText()).catch(()=>{});
  }
  throw error;
} finally {
  await browser?.close();
  // Vite's dependency scanner can retain an otherwise finished harness.
  // All assertions/results above have completed; failures retain exit code 1.
  const shutdown=setTimeout(()=>process.exit(process.exitCode || 0),5000); shutdown.unref();
  await server?.close();
  await rm(root,{recursive:true,force:true});
  clearTimeout(shutdown);
}
