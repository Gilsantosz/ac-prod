import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { createServer } from 'node:http';
import { build } from 'vite';
import { chromium } from 'playwright';

// Real focus/scanner/history/downtime/rejection/volume components. Only data
// boundaries are synthetic. All external requests are blocked, including Supabase.
const repo = process.cwd();
const baseline = process.env.FOCUS_BASELINE === '1';
const root = await mkdtemp(path.join(repo, '.focus-smoke-'));
const out = path.join(root, 'dist');
const artifacts = path.join(repo, 'artifacts', 'focus-mode', baseline ? 'baseline' : 'fixed');
await mkdir(artifacts, { recursive: true });
const aliases = [];
async function stub(name, code) {
  const file = path.join(root, `${aliases.length}.jsx`);
  await writeFile(file, code); aliases.push({ find: name, replacement: file });
}
await stub('@/lib/collectionService', `
export const getCollectionHistory=async()=>{window.fixture.historyFetches++;return [window.fixture.read]};
export const getCollectionHistoryCount=async()=>1;
export const subscribeToCollectionHistory=()=>null;
export const unsubscribeFromCollectionHistory=()=>{};
export const getPieceTraceability=async(code)=>{window.fixture.historyCodes.push(code);if(window.fixture.historyError)throw new Error('Synthetic history failure');return {piece:{id:'piece-1',piece_uid:code,piece_name:'Peça sintética',status:'approved',cell_name:'Embalagem'},route:[],readings:[window.fixture.read]}};
`);
await stub('@/lib/downtimeService', `
export const DEFAULT_DOWNTIME_REASONS=[{id:'reason-1',code:'SET',name:'Setup',category:'Setup'}];
export const getDowntimeReasons=async()=>DEFAULT_DOWNTIME_REASONS;
export const startDowntime=async(data)=>{window.fixture.starts.push(data);return {id:'stop-1',started_at:new Date().toISOString(),reason:data.reason,operator:data.operatorName}};
export const registerPastDowntime=async(data)=>{window.fixture.past.push(data);return {id:'past-1'}};
export const finishDowntime=async(id)=>{window.fixture.finishes.push(id);return {duration_minutes:1}};
`);
await stub('@/lib/qualityService', `export const getDefectCatalog=async()=>[{id:'defect-1',name:'MDF riscado',six_m_category:'Material'}];`);
await stub('@/lib/manualProductionService', `
export const fetchAvailableGeneralLots=async()=>[{batchId:'batch-1',code:'TEST-100',stageProgress:{remaining_pieces:100,required_pieces:100,completed_pieces:0}}];
export const registerManualQuantitativeEntry=async(data)=>{window.fixture.volumes.push(data);return {quantity:data.quantity,remaining_after:100-data.quantity}};
`);
await stub('@/lib/productionStagePolicyService', `export const canonicalProductionStage=()=>'pack';export const fetchProductionStagePolicies=async()=>[{stage_code:'pack',manual_quantity_allowed:true}];`);
await stub('@/lib/sessionActivity', `export const requestSessionActivity=()=>true;`);
await stub('@/lib/supabaseClient', `export * from ${JSON.stringify(path.join(repo,'src/lib/supabaseClient.js'))};const denied=()=>{throw new Error('Unexpected Supabase access in focus test')};export const supabase={from:denied,rpc:denied};`);
if (baseline) {
  const original = execFileSync('git', ['show', 'bc1ae98cd085befe929e75aa018900f76f9f3e14:src/components/collection/CollectionFullscreenKiosk.jsx'], { encoding:'utf8' });
  await stub('@/components/collection/CollectionFullscreenKiosk', original);
}
aliases.push({ find:'@',replacement:path.join(repo,'src') });
const html = await readFile(path.join(repo,'index.html'),'utf8');
await writeFile(path.join(root,'index.html'),html.replace('src="/src/main.jsx"','src="./main.jsx"'));
await writeFile(path.join(root,'main.jsx'), `
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {MemoryRouter} from 'react-router-dom';import CollectionFullscreenKiosk from '@/components/collection/CollectionFullscreenKiosk';import TraceabilityScannerPanel from '@/components/traceability/TraceabilityScannerPanel';import DowntimeDialog from '@/components/collection/DowntimeDialog';import CollectionPieceTraceabilityDrawer from '@/components/collection/CollectionPieceTraceabilityDrawer';import CollectionRejectPieceModal from '@/components/collection/CollectionRejectPieceModal';import OccurrenceQuickDialog from '@/components/entry/OccurrenceQuickDialog';import CollectionVolumeEntryPanel from '@/components/collection/CollectionVolumeEntryPanel';import {useTheme} from '@/hooks/useTheme';import '@/index.css';
const f=window.fixture={historyFetches:0,historyCodes:[],starts:[],past:[],finishes:[],volumes:[],rejections:[],occurrences:[],scans:[],read:{id:'reading-1',piece_id:'piece-1',traceability_code:'09950001',piece_uid:'09950001',raw_value:'09950001',piece_name:'Peça sintética',event_status:'approved',collection_state:'APPROVED',status:'approved',created_at:new Date().toISOString(),cell_name:'Embalagem',operator_name:'Operador teste',machine_name:'Posto teste',shift:'1º Turno'}};
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
function Fixture(){useTheme();const [open,setOpen]=useState(false);const [mode,setMode]=useState('scanner');const [stop,setStop]=useState(false);const [history,setHistory]=useState(false);const [reject,setReject]=useState(false);const [occ,setOcc]=useState(false);const [active,setActive]=useState(null);const [piece,setPiece]=useState(null);const modalOpen=stop||history||reject||occ;const volume=<CollectionVolumeEntryPanel cellName="Embalagem" shift="1º Turno" operator="Operador teste" disabled={Boolean(active)||modalOpen} onSuccess={()=>{f.volumeCallback=true}}/>;const scannerProps={mode,onModeChange:setMode,onRead:code=>f.scans.push(code),cellName:'Embalagem',shift:'1º Turno',operator:'Operador teste',contextReady:true,feedback:null};return <><div data-testid="normal-scanner"><button onClick={()=>setOpen(true)}>Abrir modo foco</button><TraceabilityScannerPanel {...scannerProps} modalOpen={open||modalOpen} onOpenDowntime={()=>setStop(true)} volumeEntry={volume}/></div><DowntimeDialog open={stop} onOpenChange={setStop} cellId="cell-1" cellName="Embalagem" machineId="machine-1" operatorId="op-1" operatorName="Operador teste" shift="1º Turno" onDowntimeStarted={setActive}/><CollectionPieceTraceabilityDrawer open={history} onOpenChange={setHistory} pieceCode="09950001" canReject onReject={()=>setReject(true)}/><CollectionRejectPieceModal open={reject} onOpenChange={setReject} piece={f.read} onSubmit={data=>f.rejections.push(data)}/><OccurrenceQuickDialog open={occ} onOpenChange={setOcc} suggestion={{type:'quality',cell:'Embalagem',shift:'1º Turno',stage_reading_id:'reading-1',tag_value:'09950001'}} onSubmit={data=>{f.occurrences.push(data);setOcc(false)}}/><CollectionFullscreenKiosk canReject open={open} onClose={()=>setOpen(false)} cellId="cell-1" cellName="Embalagem" machine={{id:'machine-1',name:'Posto teste'}} shift="1º Turno" operator="Operador teste" operatorId="op-1" mode={mode} setMode={setMode} handleRead={scannerProps.onRead} feedback={null} cellStats={{expected:100,approved:1,pending:99}} activeDowntime={active} refetchActiveDowntime={()=>setActive(null)} onOpenDowntime={()=>setStop(true)} selectedPiece={piece} onSelectPiece={setPiece} handleOpenRejectModal={()=>setReject(true)} handleOpenReadingOccurrence={()=>setOcc(true)} handleOpenTraceabilityDrawer={()=>setHistory(true)} contextReady realtimeEnabled={false} periodicReconciliationEnabled={false} modalOpen={modalOpen} volumeEntry={volume}/></>}
createRoot(document.getElementById('root')).render(<MemoryRouter><QueryClientProvider client={client}><Fixture/></QueryClientProvider></MemoryRouter>);
`);
let server, browser, currentPage;
const results=[];
async function layerOrder(page) {
  return page.evaluate(()=>({focus:Number(getComputedStyle(document.querySelector('[data-testid="collection-fullscreen-kiosk"]')).zIndex),dialog:Number(getComputedStyle(document.querySelector('[role="dialog"]')).zIndex)}));
}
async function visibleDialog(page,name) {
  const dialog=page.getByRole('dialog',{name});await dialog.waitFor();
  const z=await layerOrder(page);assert.ok(z.dialog>z.focus,`Dialog hidden by focus surface: ${JSON.stringify(z)}`);
  // Visibility alone includes the first translucent animation frame. Check the
  // settled dialog, without extending the timeout or disabling any assertion.
  await dialog.evaluate(async el=>{await Promise.all(el.getAnimations().map(animation=>animation.finished.catch(()=>{})));});
  const geometry=await dialog.evaluate(el=>{const rect=el.getBoundingClientRect();const style=getComputedStyle(el);return {x:rect.x,y:rect.y,right:rect.right,bottom:rect.bottom,width:innerWidth,height:innerHeight,opacity:Number(style.opacity)};});
  assert.ok(geometry.x>=-1&&geometry.y>=-1&&geometry.right<=geometry.width+1&&geometry.bottom<=geometry.height+1,`Dialog outside viewport: ${JSON.stringify(geometry)}`);
  assert.ok(geometry.opacity>=0.99,'Dialog must be opaque after its opening animation');
  return dialog;
}
// Cada leitura do histórico reúne suas ações no menu da linha, acima da janela do Modo Foco.
async function readingAction(page,history,label) {
  await history.getByRole('button',{name:/^Mais ações da leitura/}).first().click();
  await page.getByRole('menuitem',{name:label,exact:true}).click();
}
async function snapshot(page,name) {
  await page.screenshot({path:path.join(artifacts,`${name}.png`),fullPage:false,animations:'disabled'});
}
try {
  process.env.VITE_APP_BASE='/';
  await build({configFile:path.join(repo,'vite.config.js'),root,publicDir:path.join(repo,'public'),resolve:{alias:aliases},build:{outDir:out,emptyOutDir:true},logLevel:'warn'});
  server=createServer(async(req,res)=>{
    const file=path.resolve(out,decodeURIComponent(new URL(req.url,'http://localhost').pathname).slice(1)||'index.html');
    if(!file.startsWith(out+path.sep)){res.writeHead(404);res.end();return;}
    try{const data=await readFile(file);res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});res.end(data);}catch{res.writeHead(404);res.end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  browser=await chromium.launch();
  for(const width of baseline?[1280]:[390,1280]) for(const theme of baseline?['dark']:['light','dark']) for(const fullscreen of baseline?['denied']:['native','denied']) {
    const context=await browser.newContext({viewport:{width,height:960},reducedMotion:'reduce',serviceWorkers:'block'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await context.addInitScript(({theme,fullscreen})=>{
      localStorage.setItem('theme',theme);
      // Init scripts run before documentElement exists. Mock the inherited API,
      // not a transient/null root node, while preserving the native test path.
      if(fullscreen==='denied')Element.prototype.requestFullscreen=()=>Promise.reject(new Error('Fullscreen denied for regression test'));
    },{theme,fullscreen});
    const page=await context.newPage();currentPage=page;page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',error=>errors.push(error.message));
    const name=`${width}-${theme}-${fullscreen}`;
    console.log('FOCUS_SCENARIO',name);
    await page.goto(origin);await page.getByRole('button',{name:'Abrir modo foco',exact:true}).click();
    const focus=page.getByTestId('collection-fullscreen-kiosk');await focus.waitFor();
    if(fullscreen==='native')await page.waitForFunction(()=>document.fullscreenElement===document.documentElement);
    else assert.equal(await page.evaluate(()=>Boolean(document.fullscreenElement)),false);
    if(!baseline) {
      assert.equal(await focus.getByText('Últimas leituras da célula').count(),0);
      assert.equal(await focus.getByText('Lote em coleta',{exact:true}).count(),0);
      const scanner=focus.getByRole('textbox',{name:'Identificação produtiva',exact:true});
      await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Identificação produtiva');
      await scanner.pressSequentially('09950001');
      await page.waitForFunction(()=>window.fixture.scans.length===1);
      assert.equal(await page.evaluate(()=>window.fixture.scans[0].rawValue),'09950001');
      await focus.getByRole('button',{name:'Indicadores',exact:true}).click();
      const indicators=await visibleDialog(page,'Indicadores da coleta');
      await indicators.getByText('Previsto',{exact:true}).waitFor();
      await page.keyboard.press('Escape');
      await indicators.waitFor({state:'detached'});
      assert.equal(await focus.count(),1);
    }
    const stopButton=focus.getByRole('button',{name:/Registrar.*Parada|^Parada$/i}).first();await stopButton.click();
    if(baseline){
      await page.getByRole('dialog',{name:'Registrar Parada na Coleta',exact:true}).waitFor();let z=await layerOrder(page);assert.ok(z.dialog<z.focus);await snapshot(page,'hidden-downtime');results.push({action:'Registrar parada',...z,bugReproduced:true});
      await page.reload();await page.getByRole('button',{name:'Abrir modo foco',exact:true}).click();await focus.getByRole('button',{name:'Histórico',exact:true}).click();await page.getByRole('dialog',{name:'Histórico de Rastreabilidade MES',exact:true}).waitFor();z=await layerOrder(page);assert.ok(z.dialog<z.focus);await snapshot(page,'hidden-history');results.push({action:'Histórico',...z,bugReproduced:true});await context.close();continue;
    }
    let dialog=await visibleDialog(page,'Registrar Parada na Coleta');
    await dialog.getByLabel('Observações / Detalhes (Opcional)',{exact:true}).fill('09950001 teste de parada');
    assert.equal(await page.evaluate(()=>window.fixture.scans.length),1,'Typing in a modal must not scan');
    await snapshot(page,`${name}-downtime`);
    await dialog.getByRole('button',{name:'Cancelar',exact:true}).click();await dialog.waitFor({state:'detached'});assert.equal(await focus.count(),1);
    // The second entry point in the scanner must open the same usable dialog.
    await focus.getByRole('button',{name:'Registrar parada',exact:true}).last().click();dialog=await visibleDialog(page,'Registrar Parada na Coleta');
    await dialog.getByRole('button',{name:'Iniciar Parada Agora',exact:true}).last().click();await dialog.waitFor({state:'detached'});
    await focus.getByRole('button',{name:'Encerrar Parada',exact:true}).click();await focus.getByRole('button',{name:'Encerrar Parada',exact:true}).waitFor({state:'detached'});
    assert.deepEqual(await page.evaluate(()=>window.fixture.starts.map(s=>[s.cellName,s.machineId,s.operatorId,s.shift])),[['Embalagem','machine-1','op-1','1º Turno']]);
    assert.deepEqual(await page.evaluate(()=>window.fixture.finishes),['stop-1']);
    await focus.getByRole('button',{name:'Histórico',exact:true}).click();
    let recent=await visibleDialog(page,'Histórico da coleta');
    await readingAction(page,recent,'Rastreabilidade');dialog=await visibleDialog(page,'Histórico de Rastreabilidade MES');await dialog.getByText('Peça sintética',{exact:true}).waitFor();
    await snapshot(page,`${name}-history`);await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});assert.equal(await focus.count(),1,'Escape must close the history, not focus mode');
    assert.deepEqual(await page.evaluate(()=>window.fixture.historyCodes),['09950001']);
    await focus.getByRole('button',{name:'Histórico',exact:true}).click();
    recent=await visibleDialog(page,'Histórico da coleta');
    await readingAction(page,recent,'Registrar ocorrência');dialog=await visibleDialog(page,'Registrar Ocorrência de Qualidade / Refugo');
    await dialog.getByLabel('Detalhamento / Ação Corretiva',{exact:true}).fill('Ocorrência sintética');await dialog.getByRole('button',{name:'Confirmar Ocorrência',exact:true}).click();await dialog.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>window.fixture.occurrences.length),1);
    await focus.getByRole('button',{name:'Histórico',exact:true}).click();
    recent=await visibleDialog(page,'Histórico da coleta');
    await readingAction(page,recent,'Reprovar peça');dialog=await visibleDialog(page,'Reprovar Peça de Produção');await dialog.getByLabel('Motivo do Defeito (Catálogo 6M) *',{exact:true}).selectOption('defect-1');await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});assert.equal(await focus.count(),1);
    assert.equal(await page.evaluate(()=>window.fixture.rejections.length),0,'Cancelling must not reject the piece');
    await focus.getByRole('button',{name:'Modo de leitura',exact:true}).click();
    await page.getByRole('menuitemradio',{name:'Baixa por volume',exact:true}).click();const volume=focus.getByTestId('collection-volume-entry');await volume.waitFor();
    await volume.getByRole('combobox').click();const option=page.getByRole('option',{name:/Lote TEST-100/});await option.waitFor();
    assert.ok(await page.getByRole('listbox').evaluate(el=>Number(getComputedStyle(el).zIndex))>9999);
    await option.click();await volume.getByLabel('Digite o volume produzido *',{exact:true}).fill('5');
    await volume.locator('label[for="focus-volume-quantity"]').click();assert.equal(await page.evaluate(()=>document.activeElement.id),'focus-volume-quantity');
    await volume.getByRole('button',{name:/Contabilizar volume/}).click();await page.waitForFunction(()=>window.fixture.volumes.length===1&&window.fixture.volumeCallback===true);
    assert.equal(await page.evaluate(()=>window.fixture.volumes[0].quantity),5);await snapshot(page,`${name}-volume`);
    await focus.getByTitle('Sair do Modo Foco (ESC)').click();await focus.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>document.documentElement.hasAttribute('data-collection-focus')),false);
    await page.getByTestId('normal-scanner').getByRole('button',{name:'Registrar Parada',exact:true}).click();dialog=page.getByRole('dialog',{name:'Registrar Parada na Coleta',exact:true});await dialog.waitFor();assert.equal(await dialog.evaluate(el=>Number(getComputedStyle(el).zIndex)),50,'Ordinary screens keep their existing layers');await dialog.getByRole('button',{name:'Cancelar',exact:true}).click();await dialog.waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>document.body.style.pointerEvents),'');assert.deepEqual(errors,[]);
    results.push({width,theme,fullscreen,downtime:true,history:true,occurrence:true,rejectionCancel:true,volume:true,escapeKeepsFocus:true,normalLayersRestored:true});await context.close();
  }
  await writeFile(path.join(artifacts,'results.json'),JSON.stringify({passed:true,baseline,scenarios:results.length,results},null,2));
  console.log(baseline?'FOCUS_BASELINE_REPRODUCED':'FOCUS_ACTIONS_PASS',JSON.stringify(results));
} catch (error) {
  if(currentPage&&!currentPage.isClosed()){
    await snapshot(currentPage,'failure').catch(()=>{});
    await writeFile(path.join(artifacts,'failure-dom.html'),await currentPage.content()).catch(()=>{});
  }
  throw error;
} finally { await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true}); }
