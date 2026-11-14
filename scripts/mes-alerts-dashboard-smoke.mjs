import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';

// Exercise the actual pages/charts/dialogs with synthetic data. No live account.
const repo = process.cwd();
const root = await mkdtemp(path.join(repo, '.mes-dashboard-'));
const artifacts = process.env.MES_DASHBOARD_ARTIFACTS || path.join(repo, 'tmp/mes-dashboard');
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
window.mesFixture = { fail:false, queries:[], alerts:Array.from({length:83},(_,i)=>({ id:String(i).padStart(5,'0'), triggered_at:now, cell:i===82?'Corte':'Borda', severity:i===0?'critical':'warning', resolved:i===82, signature:(i===80?'high_duplicates':i===81?'collection_error':'stuck_pieces_group')+':'+i, message:'Lote do Cliente PED-'+(i===82?'999':'123')+' · Alerta '+i, metadata:{ type:i===80?'high_duplicates':i===81?'collection_error':'stuck_pieces_group', piece_count:i<80?1:0, piece_ids:i<80?['p1']:[], general_lot_code:'CARGA-1', client_lot_code:i===82?'PED-999':'PED-123', customer_name:'Cliente teste' } })) };
function filtered(f={}) { return window.mesFixture.alerts.filter(a=> (!f.cell||a.cell===f.cell)&&(!f.severity||a.severity===f.severity)&&(!f.type||a.metadata.type===f.type)&&(!f.lot||a.metadata.general_lot_code===f.lot)&&(f.resolved==null||a.resolved===f.resolved)&&(!f.search||JSON.stringify([a.message,a.metadata]).toLowerCase().includes(f.search.toLowerCase()))); }
export const supabase = { rpc(name, {p_filters:f={}}={}) {
 if(name==='get_mes_alert_configuration_v1')return Promise.resolve({data:{complete:true,rules:[],count:0,rules_version:1},error:null});
 let offset=0,to=39,dateWindow=null;
 const q={select(){return q},order(){return q},or(expression){const dates=[...expression.matchAll(/(?:gte|lt)\.([^,)]+)/g)].map(match=>match[1]);dateWindow={from:dates[0],until:dates[1]};return q},range(a,b){offset=a;to=b;return q},abortSignal(){return q},then(resolve){
  if(window.mesFixture.fail){resolve({error:new Error('Falha sintética')});return;}
  const rows=filtered(f).filter(a=>!dateWindow||(new Date(a.triggered_at||a.created_at)>=new Date(dateWindow.from)&&new Date(a.triggered_at||a.created_at)<new Date(dateWindow.until)));
  if(name==='get_mes_dashboard_alerts_v1'){resolve({data:rows.slice(offset,to+1),count:rows.length});return;}
  // Match the production summary contract: groups have no alert id, message or piece_ids.
  const groups=new Map();for(const a of rows){const key=JSON.stringify([a.cell,a.severity,a.resolved,a.metadata.type]); if(!groups.has(key))groups.set(key,{cell:a.cell,severity:a.severity,resolved:a.resolved,triggered_at:now,_count:0,metadata:{type:a.metadata.type,general_lot_code:a.metadata.general_lot_code,piece_count:0}});const g=groups.get(key);g._count++;g.metadata.piece_count+=a.metadata.piece_count||0;}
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
aliases.push({ find: '@', replacement: path.join(repo, 'src') });
await writeFile(path.join(root, 'index.html'), '<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><div id="root"></div><script type="module" src="/main.jsx"></script></body></html>');
await writeFile(path.join(root, 'main.jsx'), `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Routes,Route} from 'react-router-dom';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import Dashboard from '@/pages/MesAlertsDashboardPage';
import MesAlertsPage from '@/pages/MesAlertsPage';
import WorkspaceSectionNavigation from '@/components/layout/WorkspaceSectionNavigation';
import '@/index.css';
const client = new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
window.mesClient=client;
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/alertas-mes']}><QueryClientProvider client={client}><Routes><Route element={<WorkspaceSectionNavigation label="Áreas de Alertas MES" sections={[['/alertas-mes', 'Alertas MES'], ['/alertas-mes/dashboard', 'Dashboard MES']]} />}><Route path="/alertas-mes" element={<MesAlertsPage/>}/><Route path="/alertas-mes/dashboard" element={<Dashboard/>}/></Route></Routes></QueryClientProvider></MemoryRouter>);
`);
let server, browser;
const results = [];
try {
  server = await createServer({ configFile:path.join(repo,'vite.config.js'), root, publicDir:false, cacheDir:path.join(root,'vite-cache'), resolve:{alias:aliases}, server:{watch:null,hmr:false,host:'127.0.0.1',port:Number(process.env.MES_DASHBOARD_PORT || 0),strictPort:true}, logLevel:'error' });
  await server.listen();
  browser = await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH && {executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH})});
  for (const width of [390,1280]) {
    const context = await browser.newContext({viewport:{width,height:950}});
    await context.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    const page = await context.newPage();
    const errors=[]; page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}`);
    // The operational central must list real rows, not summary groups.
    await page.getByText('Pedido PED-123 · Alerta 0',{exact:true}).waitFor({timeout:15000});
    const overview=page.getByRole('region',{name:'Resumo das peças e alertas'});
    assert.match(await overview.innerText(),/80/);
    await page.getByText('Critérios e regras',{exact:true}).click();
    await page.getByText('Como interpretar os alertas e quais regras estão em uso',{exact:true}).click();
    await page.getByText(/Os prazos de retenção são horas corridas desde a última atualização da peça/).waitFor();
    await page.getByText('Como interpretar os alertas e quais regras estão em uso',{exact:true}).click();
    await overview.getByRole('button',{name:/Lote CARGA-1/}).click();
    await page.getByLabel('Tipo de Alerta',{exact:true}).selectOption('stuck_pieces_group');
    await page.getByText('80 alerta(s) · Página 1 de 2',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Limpar filtros e ver todos os ativos',exact:true}).click();
    await page.getByText('82 alerta(s) · Página 1 de 3',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Abrir Detalhes',exact:true}).first().click();
    const centralDetail=page.getByRole('dialog');
    await centralDetail.getByText('09907624',{exact:true}).first().waitFor();
    await centralDetail.getByText('450 x 15 x 720 mm',{exact:true}).first().waitFor();
    await centralDetail.getByText('PED-123',{exact:true}).first().waitFor();
    await centralDetail.getByText('Cliente teste',{exact:true}).first().waitFor();
    await centralDetail.getByRole('button',{name:'Enviar para reposição',exact:true}).waitFor();
    await centralDetail.evaluate(node=>Promise.allSettled(node.getAnimations().map(animation=>animation.finished)));
    assert.ok(await centralDetail.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'retention detail horizontal overflow');
    assert.ok(await centralDetail.evaluate(node=>{const r=node.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1}),'retention detail outside viewport');
    await page.screenshot({path:path.join(artifacts,`central-detail-${width}.png`)});
    await centralDetail.getByRole('button',{name:'Fechar',exact:true}).click();
    await centralDetail.waitFor({state:'hidden'});
    const pager=page.getByLabel('Paginação dos alertas',{exact:true});
    await pager.getByRole('button',{name:'Próxima',exact:true}).click();
    await page.getByText('Pedido PED-123 · Alerta 40',{exact:true}).waitFor();
    await pager.getByRole('button',{name:'Próxima',exact:true}).click();
    await page.getByText('Pedido PED-123 · Alerta 80',{exact:true}).waitFor();
    assert.equal(await pager.getByRole('button',{name:'Próxima',exact:true}).isDisabled(),true);
    await page.getByLabel('Tipo de Alerta',{exact:true}).selectOption('high_duplicates');
    await page.getByText('1 alerta(s) · Página 1 de 1',{exact:true}).waitFor();
    await page.getByLabel('Tipo de Alerta',{exact:true}).selectOption('all');
    await page.getByLabel('Situação',{exact:true}).selectOption('resolved');
    await page.getByText('Pedido PED-999 · Alerta 82',{exact:true}).waitFor();
    await page.getByLabel('Situação',{exact:true}).selectOption('unresolved');
    await page.getByRole('navigation',{name:'Áreas de Alertas MES'}).getByRole('link',{name:'Dashboard MES',exact:true}).click();
    await page.getByRole('heading',{name:'Dashboard de Alertas MES',exact:true}).waitFor();
    const active = page.getByRole('button',{name:/^Alertas ativos/});
    await active.waitFor();
    assert.match(await active.innerText(),/82/);
    assert.match(await page.getByRole('button',{name:/^Peças retidas/}).innerText(),/80/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page overflow');
    await page.locator('.recharts-pie-sector path').first().waitFor();
    await page.waitForFunction(() => {
      const paths=[...document.querySelectorAll('.mes-chart-grid .recharts-pie-sector path, .mes-chart-grid .recharts-line-curve')];
      if(paths.length < 5) return false;
      const signature=paths.map(node=>node.getAttribute('d')).join('|');
      const previous=window.__mesReferenceChartState;
      if(!previous || previous.signature!==signature) { window.__mesReferenceChartState={signature,since:performance.now()}; return false; }
      return performance.now()-previous.since>450;
    },null,{timeout:10000});
    await page.locator('.mes-trend-card .recharts-line-dot').first().waitFor();
    const chartGradients = await page.locator('.mes-chart-grid').evaluate(grid => {
      const hasGradient = (selector, attribute) => {
        const node = grid.querySelector(selector);
        const id = node?.getAttribute(attribute)?.match(/^url\(#(.+)\)$/)?.[1];
        const gradient = id && document.getElementById(id);
        if (!gradient) return false;
        const colors = [...gradient.querySelectorAll('stop')].map(stop => getComputedStyle(stop).stopColor);
        return colors.length >= 2 && new Set(colors).size > 1;
      };
      return {
        bars: hasGradient('.recharts-bar-rectangle [fill^="url(#"]', 'fill'),
        pie: hasGradient('.recharts-pie-sector path[fill^="url(#"]', 'fill'),
        line: hasGradient('.recharts-line-curve[stroke^="url(#"]', 'stroke'),
      };
    });
    assert.deepEqual(chartGradients, { bars: true, pie: true, line: true });
    for (const dark of [false,true]) {
      await page.evaluate(d=>document.documentElement.classList.toggle('dark',d),dark);
      await page.screenshot({path:path.join(artifacts,`dashboard-${width}-${dark?'dark':'light'}.png`),fullPage:true});
    }
    // All KPI slices open, including the resolved-only case.
    for (const name of [/^Críticos/,/^Peças retidas/,/^Resolvidos.*Alertas baixados/]) {
      await page.getByRole('button',{name}).click();
      await page.getByRole('dialog').waitFor();
      await page.getByRole('dialog').evaluate(node=>Promise.allSettled(node.getAnimations().map(animation=>animation.finished)));
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({state:'hidden'});
    }
    await active.click();
    const scope=page.getByRole('dialog');
    await scope.getByRole('button',{name:'Próxima',exact:true}).click();
    await scope.getByRole('button',{name:'Próxima',exact:true}).click();
    assert.equal(await scope.getByRole('button',{name:'Próxima',exact:true}).isDisabled(),true);
    await scope.getByRole('button',{name:'Anterior',exact:true}).click();
    await scope.getByRole('button',{name:'Anterior',exact:true}).click();
    // Open real retention detail and inspect traceability/measure/order/customer.
    await scope.getByRole('button',{name:/Alerta 0\b/}).click();
    const detail=page.getByRole('dialog').last();
    await detail.getByText('09907624',{exact:true}).first().waitFor();
    await detail.getByText('450 x 15 x 720 mm',{exact:true}).first().waitFor();
    await detail.getByText('PED-123',{exact:true}).first().waitFor();
    await detail.getByText('Cliente teste',{exact:true}).first().waitFor();
    assert.ok((await detail.getByRole('button',{name:/Enviar.*reposi/i}).count())>0);
    await detail.evaluate(node=>Promise.allSettled(node.getAnimations().map(animation=>animation.finished)));
    assert.ok(await detail.evaluate(node=>node.scrollWidth<=node.clientWidth+1),'dashboard detail horizontal overflow');
    await page.screenshot({path:path.join(artifacts,`detail-${width}.png`)});
    await detail.getByRole('button',{name:'Fechar',exact:true}).click();
    await page.keyboard.press('Escape');
    // Real bar and pie SVG clicks must open the correct slice.
    await page.locator('.recharts-bar-rectangle').first().click();
    await page.getByRole('dialog').getByText(/Tipo:/).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({state:'hidden'});
    const sector = page.locator('.recharts-pie-sector path').first();
    await sector.scrollIntoViewIfNeeded();
    // Click the painted ring, not the empty center of the doughnut's bounding box.
    const point = await sector.evaluate((node) => {
      const box=node.getBBox();
      for(let y=box.y+4;y<box.y+box.height-4;y+=4) for(let x=box.x+4;x<box.x+box.width-4;x+=4) {
        if(node.isPointInFill(new DOMPoint(x,y)) && node.isPointInFill(new DOMPoint(x+2,y+2))) {
          const screen=new DOMPoint(x,y).matrixTransform(node.getScreenCTM());
          return {x:screen.x,y:screen.y};
        }
      }
      throw new Error('No painted pie sector');
    });
    await page.mouse.click(point.x,point.y);
    await page.getByRole('dialog').getByText(/Situação:/).waitFor();
    await page.keyboard.press('Escape');
    // Filtering and detail-specific behavior for duplicate and unregistered scans.
    for (const [type, code] of [['high_duplicates','09907624'],['collection_error','09908881']]) {
      await page.getByLabel('Tipo',{exact:true}).selectOption(type);
      await page.getByRole('button',{name:/Abrir detalhes:.*Alerta (80|81)\b/}).click();
      await page.getByRole('dialog').getByText(code,{exact:true}).first().waitFor();
      await page.getByRole('dialog').getByRole('button',{name:'Fechar',exact:true}).click();
    }
    await page.getByLabel('Tipo',{exact:true}).selectOption('');
    await page.getByLabel('Pedido ou cliente',{exact:true}).fill('PED-999');
    assert.match(await active.innerText(),/\b0\b/);
    await page.getByLabel('Pedido ou cliente',{exact:true}).fill('SEM RESULTADO');
    await page.getByText('Nenhum alerta encontrado para os filtros selecionados.',{exact:true}).waitFor();
    await page.getByLabel('Pedido ou cliente',{exact:true}).fill('');
    await page.evaluate(async()=>{window.mesFixture.fail=true;await window.mesClient.invalidateQueries({queryKey:['all-alerts-list']});});
    await page.getByText('Não foi possível carregar o dashboard de alertas.',{exact:true}).waitFor();
    assert.equal(await active.count(),0,'Do not show false totals after query failure');
    await page.getByText('Critérios e regras',{exact:true}).click();
    await page.getByText('Como ler o período e a evolução dos alertas',{exact:true}).click();
    assert.equal(await page.locator('.mes-day-links').count(),0,'Do not invent zero daily groups after a failed summary');
    assert.deepEqual(errors,[]);
    results.push({width,passed:true});
    await context.close();
  }
  await writeFile(path.join(artifacts,'results.json'),JSON.stringify(results,null,2));
  console.log(JSON.stringify(results));
} catch (error) {
  for (const context of browser?.contexts() || []) {
    for (const page of context.pages()) {
      await page.screenshot({ path: path.join(artifacts, 'failure.png') }).catch(() => {});
      await writeFile(path.join(artifacts, 'failure.txt'), await page.locator('body').innerText()).catch(() => {});
    }
  }
  throw error;
} finally {
  await browser?.close(); await server?.close(); await rm(root,{recursive:true,force:true});
}
