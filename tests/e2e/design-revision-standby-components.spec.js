import { test, expect } from 'playwright/test';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { localNetworkFence } from './page-interactivity-fixture';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';

const phase = process.env.DESIGN_CAPTURE_PHASE || 'after';
const output = `docs/design-revision/evidence/standby-components-${phase}`;
const cover = { id: 'synthetic-cover', cover_code: 'CAPA-SINTÉTICA-001', customer_name_exact: 'Cliente sintético', general_lot_code: 'LOTE-SINTÉTICO-001', status: 'packed', total_pieces: 3, total_lots: 1, total_volumes: 1, packed_pieces: 1, progress_percent: 33 };
const lot = { id: 'synthetic-lot', lot_code: 'LOTE-SINTÉTICO-001', status: 'packed', customer_cover_id: cover.id, production_orders: { id: 'synthetic-order', order_code: 'PED-SINTÉTICO-001', customer_name: cover.customer_name_exact } };
const pieces = ['Lateral', 'Prateleira', 'Base'].map((piece_name, index) => ({ id: `synthetic-piece-${index}`, piece_uid: `SYNTH-${index}`, piece_name, status: 'completed', current_stage: 'Embalagem', requires_packaging: true, lot_id: lot.id, width: 400, height: 600, thickness: 18 }));
const json = (route, value) => route.fulfill({ contentType: 'application/json', headers: { 'content-range': Array.isArray(value) ? `0-${Math.max(0,value.length-1)}/${value.length}` : '0-0/1', 'access-control-expose-headers': 'content-range' }, body: JSON.stringify(value) });
const harnessRoot = process.env.DESIGN_HARNESS_ROOT || process.cwd();
const harnessPath = `${harnessRoot}/src/__standby_design_harness.jsx`;
test.beforeAll(async () => writeFile(harnessPath, `import React from 'react';
import ReactDOM from 'react-dom/client';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {AuthProvider,useAuth} from './lib/AuthContext.jsx';
import {sectorRuntime} from './lib/sectorWorkspaceRuntime.mjs';
import {SectorWorkspaceProvider} from './components/sectors/SectorWorkspace.jsx';
import PackagingPage from './pages/PackagingPage.jsx';
import ShippingPage from './pages/ShippingPage.jsx';
import ManualProductionEntryPage from './pages/ManualProductionEntryPage.jsx';
import './index.css';import './styles/workspace-design.css';
sectorRuntime.activate({id:'${LSM}',active:true,name:'LSM',cells:[]});sectorRuntime.enable();
document.documentElement.classList.toggle('dark',localStorage.getItem('theme')==='dark');
const Page={PackagingPage,ShippingPage,ManualProductionEntryPage}[new URL(location.href).searchParams.get('component')];
const h=React.createElement;const client=new QueryClient({defaultOptions:{queries:{retry:false}}});if(!new URL(location.href).searchParams.has('empty'))client.setQueryData(['shipments','synthetic-cover','covers'],[{id:'synthetic-shipment',shipment_code:'EXP-SINTÉTICA-001',status:'pending',carrier:'Transportadora sintética',vehicle:'SYN0001',driver:'Pessoa sintética'}]);
function Content(){const {user}=useAuth();return user?h('main',{className:'leoflow-workspace',style:{minHeight:'100vh'}},Page===ManualProductionEntryPage?h(SectorWorkspaceProvider,null,h(Page)):h(Page)):h('p',null,'Carregando identidade sintética…');}
ReactDOM.createRoot(document.getElementById('root')).render(h(QueryClientProvider,{client},h(MemoryRouter,null,h(AuthProvider,null,h(Content)))));
`));
test.afterAll(async () => rm(harnessPath,{force:true}));
function harness() { return `<!doctype html><html lang="pt-BR"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module">import RefreshRuntime from '/ac-prod/@react-refresh';RefreshRuntime.injectIntoGlobalHook(window);window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="/ac-prod/src/__standby_design_harness.jsx"></script></body></html>`; }

for (const [width,theme] of [[1440,'light'],[390,'dark']]) test(`standby component compositions ${phase} ${width} ${theme}`, async ({ page,baseURL }) => {
  test.setTimeout(120000);
  await page.setViewportSize({width,height:width===390?844:1000});
  await page.addInitScript(theme=>localStorage.setItem('theme',theme),theme);
  await localNetworkFence(page,baseURL);
  await pcpFixture(page);
  let emptyShipping=false;
  const writes=[],errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**://*.supabase.co/**',async route=>{
    const request=route.request(), url=new URL(request.url()), name=url.pathname.split('/').pop();
    if (name==='v_customer_cover_summary') return json(route,request.headers().accept?.includes('object+json')?cover:[cover]);
    if (name==='production_lots') return json(route,[lot]);
    if (name==='production_pieces') return json(route,pieces);
    if (name==='packing_volumes') return json(route,[{id:'synthetic-volume',volume_code:'VOL-SINTÉTICO-001',status:'open',customer_cover_id:cover.id,lot_id:lot.id}]);
    if (name==='packing_volume_items') return json(route,[{id:'synthetic-item',piece_id:pieces[0].id,production_pieces:pieces[0]}]);
    if (name==='shipments' && emptyShipping) return json(route,[]);
    if (name==='shipments') return json(route,[{id:'synthetic-shipment',shipment_code:'EXP-SINTÉTICA-001',status:'pending',carrier:'Transportadora sintética',vehicle:'SYN0001',driver:'Pessoa sintética'}]);
    if (name==='shipment_items') return json(route,pieces.map((piece,i)=>({id:`shipment-item-${i}`,status:i?'pending':'scanned',production_pieces:piece,packing_volumes:{id:'synthetic-volume',volume_code:'VOL-SINTÉTICO-001'}})));
    if (name==='cells') return json(route,[{id:'10000000-0000-4000-8000-000000000001',name:'Corte',active:true}]);
    if (name==='production_stage_policies') return json(route,[{stage_code:'cut',manual_quantity_allowed:true}]);
    if (name==='promob_import_batches') return json(route,[{id:'11111111-1111-4111-8111-111111111111',general_lot_code:'16001-SINTÉTICO',status:'active',total_parts:100,pending_parts:80,progress_percent:20}]);
    if (name==='get_manual_volume_stage_progress') return json(route,{stage_progress:{stage_code:'cut',required_pieces:100,remaining_pieces:80,manual_pieces:10,collected_pieces:10}});
    if (name==='manual_production_records') return json(route,[{id:'synthetic-manual',created_at:'2026-10-31T12:00:00Z',general_lot_code:'16001-SINTÉTICO',cell_name:'Corte',shift:'1º Turno',quantity:10,unit_of_measure:'peças',operator:'Pessoa sintética',type:'manual'}]);
    if (url.pathname.includes('/rest/v1/') && !['GET','HEAD'].includes(request.method()) && !url.pathname.includes('/rpc/')) {writes.push(name);return route.fulfill({status:403,body:'{}'});}
    if (url.pathname.includes('/rpc/') && !/^(get_|list_|can_|has_|current_)/.test(name)) {writes.push(name);return route.fulfill({status:403,body:'{}'});}
    return route.fallback();
  });
  await choosePcpSector(page,LSM);
  await mkdir(output,{recursive:true});
  for (const [module,heading] of [['PackagingPage','Embalagem (Scan-to-Pack)'],['ShippingPage','Expedição de Cargas'],['ManualProductionEntryPage','Baixas Manuais de Produção']]) {
    await page.route('**/__standby_design_view*',route=>route.fulfill({contentType:'text/html',body:harness()}));
    await page.goto(`__standby_design_view?component=${module}`);
    await expect(page.getByRole('heading',{name:heading,exact:true})).toBeVisible();
    if(module==='PackagingPage') await page.getByRole('button',{name:'Abrir Capa',exact:true}).click();
    if(module==='ShippingPage') await page.getByRole('button').filter({hasText:cover.cover_code}).click();
    if(module==='ManualProductionEntryPage') { const lotChoice=page.getByRole('combobox',{name:'Lote geral da baixa manual',exact:true});if(await lotChoice.evaluate(node=>node.tagName)==='SELECT')await lotChoice.selectOption('11111111-1111-4111-8111-111111111111');else{await lotChoice.click();await page.getByRole('option',{name:/16001-SINTÉTICO/}).click();} await page.getByRole('spinbutton').fill('12'); }
    if(module==='PackagingPage') await expect(page.getByText('VOL-SINTÉTICO-001',{exact:true}).first()).toBeVisible();
    if(module==='ShippingPage') await expect(page.getByText('Volumes Conferidos: 1 / 3',{exact:true})).toBeVisible();
    await page.screenshot({path:`${output}/${module}-${width}-${theme}.png`,fullPage:true,animations:'disabled'});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),module).toBe(true);
    if(module==='ShippingPage' && phase==='after') {
      emptyShipping=true;
      await page.goto('__standby_design_view?component=ShippingPage&empty=1');
      await page.getByRole('button').filter({hasText:cover.cover_code}).click();
      await page.getByRole('button',{name:'Iniciar Expedição',exact:true}).click();
      await expect(page.getByLabel('Transportadora',{exact:true})).toBeVisible();
      await expect(page.getByText('Carga 100% Conferida!',{exact:true})).toHaveCount(0);
      await expect(page.getByText('Inicie a conferência da expedição para consultar os volumes faltantes.',{exact:true})).toBeVisible();
      await page.getByLabel('Transportadora',{exact:true}).fill('Transportadora sintética');
      await page.screenshot({path:`${output}/ShippingTransportForm-${width}-${theme}.png`,fullPage:true,animations:'disabled'});
      await page.getByRole('button',{name:'Cancelar',exact:true}).click();
      await expect(page.getByLabel('Transportadora',{exact:true})).toHaveCount(0);
      expect(writes).toEqual([]);emptyShipping=false;
    }
    await page.unroute('**/__standby_design_view*');
  }
  expect(writes).toEqual([]);expect(errors).toEqual([]);
  await writeFile(`${output}/results-${width}-${theme}.json`,JSON.stringify({phase,width,theme,synthetic_component_harness:true,public_routes_remain_in_standby:true,writes,errors},null,2));
});
