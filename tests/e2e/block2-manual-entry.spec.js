import { test, expect } from 'playwright/test';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { LSM, CS } from './pcp-fixture';

test.use({serviceWorkers:'block',video:'off'});
const phase = process.env.MANUAL_ENTRY_PHASE || 'after';
const output = `docs/design-block2/manual-entry/${phase}`;
const harnessRoot = process.env.MANUAL_ENTRY_HARNESS_ROOT || process.cwd();
const harnessPath = `${harnessRoot}/src/__manual_entry_design_harness.jsx`;
const batchId = '11111111-1111-4111-8111-111111111111';
const cells = ['Corte','Bordo','Furação','Usinagem','Marcenaria','Separação','Embalagem'].map((name,i)=>({id:`10000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,name,active:true}));
const stages=['cut','edge','drill','cnc','joinery','separation','packaging'];
const done=[800,800,800,380,0,0,0];
const json=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'content-range':Array.isArray(data)?`0-${Math.max(0,data.length-1)}/${data.length}`:'0-0/1','access-control-expose-headers':'content-range'},body:JSON.stringify(data)});

test.beforeAll(async()=>writeFile(harnessPath,`import React from 'react';import ReactDOM from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {MemoryRouter} from 'react-router-dom';import {AuthProvider,useAuth} from './lib/AuthContext.jsx';import {SectorWorkspaceProvider,SectorSwitcher} from './components/sectors/SectorWorkspace.jsx';import ManualProductionEntryPage from './pages/ManualProductionEntryPage.jsx';import './index.css';import './styles/workspace-design.css';document.documentElement.classList.toggle('dark',localStorage.getItem('theme')==='dark');const h=React.createElement;function Content(){const {user}=useAuth();return user?h('main',{className:'leoflow-workspace',style:{minHeight:'100vh'}},new URL(location.href).searchParams.has('controls')?h(SectorSwitcher):null,h(ManualProductionEntryPage)):h('p',null,'Carregando identidade sintética…');}ReactDOM.createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client:new QueryClient({defaultOptions:{queries:{retry:false}}})},h(MemoryRouter,{initialEntries:['/baixa-manual']},h(AuthProvider,null,h(SectorWorkspaceProvider,null,h(Content))))));`));
test.afterAll(async()=>rm(harnessPath,{force:true}));
// Resolve entry modules under the page's Vite base; Vite also prefixes their CSS and dependency imports.
const harness='<!doctype html><html lang="pt-BR"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module">import RefreshRuntime from "./@react-refresh";RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="./src/__manual_entry_design_harness.jsx"></script></body></html>';
async function install(page,{readonly=false}={}){
 const writes=[],reads=[],errors=[];let failNext=false,releaseWrite=null,delayWrite=false;let produced=380;let failWriteOnce=false,delayRead=false,releaseRead=null;const receipts=new Map();
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>['127.0.0.1','localhost','uozuzdfvnufsjsonswag.supabase.co'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
 await page.routeWebSocket('**supabase.co**',socket=>socket.close());
 const user={id:'00000000-0000-4000-8000-000000000001',email:'manual.fixture@example.test',aud:'authenticated',role:'authenticated',app_metadata:{provider:'email'},user_metadata:{}};
 const profile={id:user.id,name:readonly?'Consulta sintética':'Administrador de teste',email:user.email,role:readonly?'viewer':'admin',active:true,permissions:readonly?{view_manual_production:true,register_manual_production:false,view_pcp:true,view_traceability:true}:{}};
 const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url');const timestamp=Math.floor(Date.now()/1000);
 const token=`${encode({alg:'HS256',typ:'JWT'})}.${encode({iss:'https://uozuzdfvnufsjsonswag.supabase.co/auth/v1',aud:'authenticated',iat:timestamp,exp:timestamp+3600,sub:user.id,role:'authenticated'})}.synthetic-signature`;
 const session={access_token:token,refresh_token:'synthetic-refresh-only',token_type:'bearer',expires_in:3600,expires_at:timestamp+3600,user};
 await page.addInitScript(({session,sector})=>{localStorage.setItem('ac-prod-auth-uozuzdfvnufsjsonswag',JSON.stringify(session));localStorage.setItem('ac-prod-auth-fallback-uozuzdfvnufsjsonswag',JSON.stringify(session));sessionStorage.setItem('acprod:active-sector:uozuzdfvnufsjsonswag:00000000-0000-4000-8000-000000000001',sector);},{session,sector:LSM});
 const sectors=[{id:LSM,name:'LSM'},{id:CS,name:'CS'}].map(value=>({...value,active:true,cells,profile_ids:[user.id],operators:[],operator_ids:[],updated_at:'2026-11-01T12:00:00Z'}));
 await page.route('**://*.supabase.co/**',async route=>{
  const request=route.request(),url=new URL(request.url()),name=url.pathname.split('/').pop();
  const args=request.method()==='POST'?request.postDataJSON():{};
  reads.push({name,args,query:url.search,method:request.method()});
  if(url.pathname.includes('/auth/v1/'))return json(route,name==='user'?user:name==='token'?session:{});
  if(name==='profiles')return json(route,request.headers().accept?.includes('object+json')?profile:[profile]);
  if(name==='list_sectors_v1')return json(route,sectors);
  if(name==='get_sector_access_status_v1')return json(route,{enforced:true,can_manage:true});
  if(name==='get_workspace_release_v1')return json(route,{version:1,scoped_relations:['operators','cells','production_entries']});
  if(name==='get_active_sector_context_v1')return json(route,sectors.find(sector=>sector.id===args.p_sector_id));
  if(name==='system_settings')return json(route,[]);
  if(name==='cells'){if(url.searchParams.get('select')?.split(',').some(column=>!['id','name','active'].includes(column.trim())))return json(route,{code:'42703',message:'column cells.type does not exist'},400);return json(route,cells);}
  if(name==='production_stage_policies')return json(route,stages.map((stage_code,i)=>({stage_code,manual_quantity_allowed:['cnc','joinery'].includes(stage_code),display_order:i})));
  if(name==='promob_import_batches')return json(route,[{id:batchId,general_lot_code:'LO-1003',status:'active',total_parts:800,pending_parts:420,completed_parts:380,progress_percent:47.5,customer_name:'Cozinha Modular',imported_at:'2026-11-01T12:00:00Z'}]);
  if(name==='get_manual_volume_stage_progress'){
   if(readonly)return json(route,{message:'MANUAL_PRODUCTION_PERMISSION_REQUIRED',code:'42501'},403);
   if(delayRead)await new Promise(resolve=>{releaseRead=resolve;});
   if(failNext){failNext=false;return json(route,{message:'Saldo temporariamente indisponível',code:'TEST_FAILURE'},503);}
   const index=cells.findIndex(cell=>cell.name===args.p_cell_name);
   return json(route,{batch_id:args.p_batch_id,stage_progress:{stage_code:stages[index],required_pieces:800,remaining_pieces:800-(index===3?produced:done[index]),completed_pieces:index===3?produced:done[index]}});
  }
  if(name==='manual_production_records')return json(route,[{id:'manual-1',created_at:'2026-11-02T16:42:00Z',general_lot_code:'LO-1003',cell_name:'Usinagem',shift:'1º Turno',quantity:60,operator:'Colaborador 03',notes:'Ajuste de programa.'},{id:'manual-2',created_at:'2026-11-02T14:15:00Z',general_lot_code:'LO-1003',cell_name:'Usinagem',shift:'1º Turno',quantity:100,operator:'Colaborador 01',notes:'Produção conforme programado.'},{id:'manual-3',created_at:'2026-11-02T13:05:00Z',general_lot_code:'LO-1003',cell_name:'Marcenaria',shift:'2º Turno',quantity:80,operator:'Colaborador 02',notes:'Lote liberado para usinagem.'}]);
  if(name==='register_untraceable_stage_quantity'){
   writes.push(args.p_payload);
   if(delayWrite)await new Promise(resolve=>{releaseWrite=resolve;});
   const id=args.p_payload.client_event_id;if(receipts.has(id))return json(route,receipts.get(id));
   produced+=args.p_payload.quantity;const receipt={success:true,batch_id:batchId,stage_code:'cnc',remaining_after:800-produced};receipts.set(id,receipt);
   if(failWriteOnce){failWriteOnce=false;return json(route,{message:'Resposta perdida após confirmação sintética',code:'TEST_LOST_RESPONSE'},503);}
   return json(route,receipt);
  }
  if(url.pathname.includes('/rpc/')&&!/^(get_|list_|can_|has_|current_)/.test(name)||!url.pathname.includes('/rpc/')&&!['GET','HEAD'].includes(request.method()))return json(route,{message:'Fixture blocks unrecognized writes'},403);
  return json(route,url.pathname.includes('/rpc/')?{}:[]);
 });
 await page.route('**/__manual_entry_design_view*',route=>route.fulfill({contentType:'text/html',body:harness}));
 return {writes,reads,errors,fail:()=>{failNext=true;},delay:()=>{delayWrite=true;},release:()=>{releaseWrite?.();},failWrite:()=>{failWriteOnce=true;},transactionCount:()=>receipts.size,holdReads:()=>{delayRead=true;},releaseReads:()=>{delayRead=false;releaseRead?.();}};
}
async function chooseLot(page){const selector=page.getByRole('combobox',{name:'Lote geral da baixa manual',exact:true});if(await selector.evaluate(n=>n.tagName)==='SELECT')await selector.selectOption(batchId);else{await selector.click();await page.getByRole('option',{name:/LO-1003/}).click();}}
for(const [width,theme]of[[1440,'light'],[1440,'dark'],[390,'light'],[390,'dark']])test(`manual ${phase} ${width} ${theme}`,async({page})=>{
 test.setTimeout(90000);await page.setViewportSize({width,height:1000});await page.addInitScript(value=>localStorage.setItem('theme',value),theme);
 const state=await install(page);await page.goto('__manual_entry_design_view');await page.getByRole('heading',{name:'Baixas Manuais de Produção',exact:true}).waitFor();
 await chooseLot(page);await page.getByRole('spinbutton',{name:'Volume produzido em peças',exact:true}).fill('120');
 await page.getByLabel('Observações da baixa manual',{exact:true}).fill('Produção conforme programado.');
 await mkdir(output,{recursive:true});await page.screenshot({path:`${output}/manual-${width}-${theme}.png`,fullPage:true,animations:'disabled'});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 if(phase==='after'){
  await expect(page.getByLabel('Volume produzido em peças',{exact:true})).toHaveAttribute('max','420');
  await expect(page.getByRole('region',{name:'Resumo do lote',exact:true})).toContainText('380 / 800');
  expect(state.reads.filter(item=>item.name==='promob_import_batches')).toHaveLength(1);
  expect(new URLSearchParams(state.reads.find(item=>item.name==='cells').query).get('select')).toBe('id,name,active');
  expect(state.reads.filter(item=>item.name==='get_manual_volume_stage_progress')).toHaveLength(7);
  expect(state.reads.filter(item=>item.name==='get_lot_route_stage_progress')).toHaveLength(0);
  await page.getByLabel('Filtrar histórico por operador',{exact:true}).selectOption('Colaborador 02');await expect(page.getByRole('row').filter({hasText:'Colaborador 01'})).toHaveCount(0);
  await page.getByLabel('Filtrar histórico por operador',{exact:true}).selectOption('');
 }
 expect(state.writes).toEqual([]);expect(state.errors).toEqual([]);
 await writeFile(`${output}/receipt-${width}-${theme}.json`,JSON.stringify({phase,width,theme,writes:state.writes,errors:state.errors,remoteBusinessRequestsAllowed:0,reads:state.reads},null,2));
});
if(phase==='after')test('registro atomicamente limitado ao saldo e clique duplo com uma transação',async({page})=>{
 test.setTimeout(90000);const state=await install(page);await page.goto('__manual_entry_design_view');await chooseLot(page);
 const quantity=page.getByLabel('Volume produzido em peças',{exact:true});await expect(quantity).toHaveAttribute('max','420');await quantity.fill('421');await expect(page.getByRole('button',{name:'Registrar baixa',exact:true})).toBeDisabled();await quantity.fill('120');
 state.delay();await page.getByRole('button',{name:'Registrar baixa',exact:true}).dblclick();await expect.poll(()=>state.writes.length).toBe(1);
 expect(state.writes[0]).toMatchObject({pcp_import_batch_id:batchId,general_lot_code:'LO-1003',cell_name:'Usinagem',quantity:120,unit_of_measure:'pecas'});expect(state.writes[0].client_event_id).toMatch(/^manual-volume-/);state.release();await expect(quantity).toHaveValue('');await expect(quantity).toHaveAttribute('max','300');expect(state.writes).toHaveLength(1);expect(state.errors).toEqual([]);
});

if(phase==='after')test('saldo indisponível permanece desconhecido e pode ser consultado novamente',async({page})=>{
 test.setTimeout(90000);const state=await install(page);await page.goto('__manual_entry_design_view');state.fail();await chooseLot(page);
 await expect(page.getByRole('alert')).toContainText('Saldo temporariamente indisponível');await expect(page.getByLabel('Volume produzido em peças',{exact:true})).toBeDisabled();await expect(page.getByRole('complementary',{name:'Saldo da etapa',exact:true})).toContainText('—');
 await page.getByRole('button',{name:'Consultar saldo novamente',exact:true}).click();await expect(page.getByLabel('Volume produzido em peças',{exact:true})).toHaveAttribute('max','420');expect(state.writes).toEqual([]);
});
if(phase==='after')test('resposta perdida preserva lançamento e retry usa mesmo evento sem segunda transação',async({page})=>{
 test.setTimeout(90000);const state=await install(page);await page.goto('__manual_entry_design_view');await chooseLot(page);const quantity=page.getByLabel('Volume produzido em peças',{exact:true});await expect(quantity).toHaveAttribute('max','420');await quantity.fill('120');state.failWrite();await page.getByRole('button',{name:'Registrar baixa',exact:true}).click();await expect(page.getByRole('alert')).toContainText('Resposta perdida');await expect(quantity).toHaveValue('120');await page.getByRole('button',{name:'Registrar baixa',exact:true}).click();await expect(quantity).toHaveValue('');expect(state.writes).toHaveLength(2);expect(state.writes[1]).toEqual(state.writes[0]);expect(state.transactionCount()).toBe(1);await expect(quantity).toHaveAttribute('max','300');
});
if(phase==='after')test('perfil de consulta não registra nem transforma acesso negado em saldo zero',async({page})=>{
 test.setTimeout(90000);const state=await install(page,{readonly:true});await page.goto('__manual_entry_design_view');await expect(page.getByText(/acesso de consulta/)).toBeVisible();await chooseLot(page);await expect(page.getByRole('button',{name:'Registrar baixa',exact:true})).toBeDisabled();await page.locator('form').evaluate(form=>form.requestSubmit());expect(state.writes).toEqual([]);await expect(page.getByRole('complementary',{name:'Saldo da etapa',exact:true})).toContainText('—');
});
if(phase==='after')test('troca de setor descarta seleção e respostas antigas antes de uma nova baixa',async({page})=>{
 test.setTimeout(90000);const state=await install(page);await page.goto('__manual_entry_design_view?controls=1');await chooseLot(page);await expect(page.getByLabel('Volume produzido em peças',{exact:true})).toHaveAttribute('max','420');await page.getByLabel('Volume produzido em peças',{exact:true}).fill('120');await page.getByLabel('Trocar setor',{exact:true}).selectOption(CS);await expect(page.getByLabel('Trocar setor',{exact:true})).toHaveValue(CS);await expect(page.getByRole('combobox',{name:'Lote geral da baixa manual',exact:true})).toHaveValue('');await expect(page.getByLabel('Volume produzido em peças',{exact:true})).toHaveValue('');await expect(page.getByRole('button',{name:'Registrar baixa',exact:true})).toBeDisabled();expect(state.writes).toEqual([]);
});
