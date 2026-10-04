import assert from 'node:assert/strict';
import { mkdtemp,mkdir,writeFile,rm } from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';

// Actual production React components; all external traffic is blocked.
// SQL behavior is tested separately against isolated Postgres by database.mjs.
const repo=process.cwd();
await mkdir(path.join(repo,'tmp'),{recursive:true});
const root=await mkdtemp(path.join(repo,'tmp/pcp-browser-'));
const artifacts=path.join(repo,'docs/validation/pcp-v3');await mkdir(artifacts,{recursive:true});
const sector='11111111-1111-4111-8111-111111111111',batch='55555555-5555-4555-8555-555555555555';
const machine='88888888-8888-4888-8888-888888888888';
let server,browser;
const plans=new Map();let index=0;
const rows=Array.from({length:61},(_,i)=>({order_id:`order-${i}`,order_code:`Pedido ${String(i+1).padStart(3,'0')}`,status:'imported',pieces:12,required:8,confirmed:4,blocked:0,prerequisites:0,committed:1,own_pending:0,available:3,unit_unavailable:false,snapshot_token:`snapshot-${i}`}));
const source={id:batch,file_name:'Plano_Corte_Homologacao.csv',general_lot_code:'CARGA-2026-001',status:'processed',total_errors:0,original_storage_path:'synthetic/original.csv',orders:rows.map(r=>({id:r.order_id,order_code:r.order_code}))};
const aliases=[];
async function stub(name,code){const target=path.join(root,`${aliases.length}.js`);await writeFile(target,code);aliases.push({find:name,replacement:target});}
await stub('@/lib/AuthContext',`export const useAuth=()=>({user:{id:'synthetic-manager',role:'manager',permission_version:1}});`);
await stub('@/components/sectors/SectorWorkspace',`export const useSectorWorkspace=()=>({context:{id:'${sector}'}});`);
await stub('@/lib/supabaseClient',`
const run=async(name,args,signal)=>{const r=await fetch('/__pcp',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,args}),signal});return r.json();};
const builder=(name,args)=>({then:(yes,no)=>run(name,args).then(yes,no),abortSignal:signal=>run(name,args,signal)});
export const supabase={rpc:(name,args)=>builder(name,args),channel:()=>({on(){return this},subscribe(){return this}}),removeChannel:async()=>{},from:table=>{
 const args={table,filters:{}};const q={select(){return q},eq(k,v){args.filters[k]=v;return q},order(){return q},range(a,b){args.range=[a,b];return q},maybeSingle(){args.single=true;return q},abortSignal:signal=>run('table',args,signal)};return q;
}};
`);
await stub('@/lib/cellsGoalsService',`export const getWorkstations=async()=>[{id:'${machine}',name:'Furadeira 01',cell_name:'Furação',active:true,metric_unit:'pieces'}];export const getEffectiveProductionGoals=async(date)=>[{cell_name:'Furação',shift:'1º Turno',metric_unit:'pieces',capacity:20,effective_date:date}];`);
aliases.push({find:'@',replacement:path.join(repo,'src')});
await writeFile(path.join(root,'index.html'),'<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/main.jsx"></script></body></html>');
await writeFile(path.join(root,'main.jsx'),`
import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route,useLocation} from 'react-router-dom';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';import {Toaster} from 'sonner';
import Planning from '@/components/promob/PcpV3PlanningTab';import '@/index.css';import '@/styles/dark-theme.css';
const release={enabled:true,sector_id:'${sector}',can_edit:true,can_publish:true};const q=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
function Tracking(){const l=useLocation();const p=new URLSearchParams(l.search);return <div><h1>Acompanhamento existente</h1><a href={'/pcp?'+p.get('pcpReturn')}>Voltar ao planejamento</a><pre>{p.get('batchId')}</pre></div>}
createRoot(document.getElementById('root')).render(<BrowserRouter><QueryClientProvider client={q}><main className="mx-auto max-w-[1500px] p-4 text-foreground bg-background"><p className="mb-3 text-xs text-muted-foreground">Validação isolada · dados sintéticos · componente React implementado</p><Routes><Route path="/pcp" element={<Planning release={release} onDownloadOriginal={()=>window.originalDownloads=(window.originalDownloads||0)+1}/>}/><Route path="/acompanhamento-lotes" element={<Tracking/>}/></Routes></main><Toaster/></QueryClientProvider></BrowserRouter>);
`);
const results=[];
try{
 const fixture=async(req,res)=>{
  try{let raw='';for await(const chunk of req)raw+=chunk;const {name,args={}}=JSON.parse(raw);let data;
   if(name==='table'){
    if(args.table==='promob_import_batches')data=args.single?source:[source];
    else if(args.table==='pcp_plans')data=[...plans.values()].map(x=>x.plan);
    else if(args.table==='pcp_plan_revisions')data=Object.values(plans.get(args.filters.plan_id)?.history||{}).map(r=>({id:r.id,number:r.number,status:r.status,published_at:r.published_at}));
    else data=[];
   }else if(name==='get_pcp_v3_source')data=source;
   else if(name==='get_pcp_v3_orders'){
    const matching=rows.filter(r=>!args.p_search||r.order_code.toLowerCase().includes(args.p_search.toLowerCase()));
    data={rows:matching.slice(args.p_page*25,args.p_page*25+25),count:matching.length,page:args.p_page};
   }else if(name==='get_pcp_v3_plan'){const value=plans.get(args.p_plan_id);data={...value,revision:value.history?.[args.p_revision_id]||value.revision};}
   else if(name==='get_pcp_v3_validation')data={conflicts:[]};
   else if(name==='mutate_pcp_v3_plan'){
    const id=args.p_plan_id||`plan-${++index}`;let value=plans.get(id);
    if(!value){const rid=`revision-${index}`;value={plan:{id,version:1,current_revision_id:null,source_batch_id:batch},revision:{id:rid,number:1,status:'draft',tasks:[]},source,revisions:[],history:{}};plans.set(id,value);}
    if(args.p_action==='save')value.revision.tasks=args.p_tasks;
    if(args.p_action==='publish'){value.revision.status='published';value.revision.published_at=new Date().toISOString();value.plan.current_revision_id=value.revision.id;}
    if(args.p_action==='fork'){value.revision={...value.revision,id:`revision-${++index}`,number:value.revision.number+1,status:'draft'};}
    value.plan.version++;value.history[value.revision.id]=JSON.parse(JSON.stringify(value.revision));value.revisions=Object.values(value.history).map(r=>({id:r.id,number:r.number,status:r.status}));
    data={plan_id:id,revision_id:value.revision.id,version:value.plan.version,number:value.revision.number,status:value.revision.status};
   }else throw Error(`Unexpected fixture call ${name}`);
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data,count:Array.isArray(data)?data.length:undefined,error:null}));
  }catch(error){res.statusCode=500;res.end(JSON.stringify({error:{message:error.message}}));}
 };
 server=await createServer({configFile:false,plugins:[react(),{name:'pcp-fixture',configureServer(s){s.middlewares.use('/__pcp',fixture);}}],root,publicDir:false,resolve:{alias:aliases},server:{host:'127.0.0.1',port:0},logLevel:'error'});
 await server.listen();const base=`http://127.0.0.1:${server.httpServer.address().port}`;
 let launch={headless:true};if(process.env.PCP_CHROMIUM_MODULE){const {default:engine}=await import(process.env.PCP_CHROMIUM_MODULE);launch={...launch,executablePath:await engine.executablePath(),args:engine.args.filter(arg=>arg!=='--single-process')};}
 browser=await chromium.launch(launch);
 for(const width of [390,1440]){
  const context=await browser.newContext({viewport:{width,height:1000}});
  await context.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
  const page=await context.newPage();const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
  page.on('console',message=>{if(message.type()==='error')console.error(message.text());});
  await page.goto(`${base}/pcp?tab=planning&importId=${batch}`);
  await page.getByLabel('Máquina / posto',{exact:true}).selectOption(machine);
  await page.getByLabel('Quantidade para Pedido 001',{exact:true}).fill('2');
  await page.getByRole('button',{name:'Próxima',exact:true}).last().click();
  await page.getByText('Pedido 026',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Anterior',exact:true}).last().click();
  assert.equal(await page.getByLabel('Quantidade para Pedido 001',{exact:true}).inputValue(),'2');
  await page.getByLabel('Quantidade para Pedido 001',{exact:true}).fill('4');
  await page.getByRole('button',{name:'Programar Pedido 001',exact:true}).click();
  await page.getByText('A quantidade excede o saldo livre deste pedido.',{exact:true}).waitFor();
  await page.getByLabel('Quantidade para Pedido 001',{exact:true}).fill('2');
  await page.getByRole('button',{name:'Programar Pedido 001',exact:true}).click();
  await page.getByLabel('Prioridade de Pedido 001',{exact:true}).fill('2');
  await page.getByRole('button',{name:'Próxima',exact:true}).last().click();
  await page.getByRole('button',{name:'Salvar rascunho',exact:true}).click();
  await page.getByRole('heading',{name:'Programação PCP — R1',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Publicar R1',exact:true}).isDisabled(),true);
  const savedUrl=page.url();
  await page.reload();await page.getByRole('button',{name:'Validar revisão',exact:true}).waitFor();
  assert.equal(await page.getByText('Pedido 001',{exact:true}).count(),1);
  const second=await context.newPage();await second.goto(savedUrl);await second.getByRole('button',{name:'Validar revisão',exact:true}).waitFor();
  assert.equal(await second.getByText('Pedido 001',{exact:true}).count(),1);
  await page.getByRole('button',{name:'Validar revisão',exact:true}).click();await page.getByRole('button',{name:'Publicar R1',exact:true}).waitFor({state:'visible'});
  await page.getByRole('button',{name:'Publicar R1',exact:true}).click();await page.getByRole('button',{name:'Criar nova revisão',exact:true}).waitFor();
  await page.getByRole('button',{name:'Ver revisões',exact:true}).click();
  await page.getByText('Vigente',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Voltar à fila',exact:true}).click();
  await page.getByRole('button',{name:'Criar nova revisão',exact:true}).click();
  await page.getByRole('heading',{name:'Programação PCP — R2',exact:true}).waitFor();
  await page.getByText(/Revisão vigente: R1/).waitFor();
  await page.getByLabel('Carga de Pedido 001',{exact:true}).fill('1');
  await page.getByRole('button',{name:'Salvar rascunho',exact:true}).click();
  await page.getByRole('button',{name:'Ver revisões',exact:true}).click();
  await page.getByText('Vigente',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Abrir R1',exact:true}).click();
  await page.getByRole('button',{name:'Criar nova revisão',exact:true}).waitFor();
  await page.getByRole('button',{name:'Baixar arquivo original',exact:true}).click();assert.equal(await page.evaluate(()=>window.originalDownloads),1);
  await page.waitForFunction(()=>!document.querySelector('[data-sonner-toast]'));
  for(const theme of ['light','dark']){
   await page.evaluate(t=>document.documentElement.classList.toggle('dark',t==='dark'),theme);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'Page must fit the viewport; tables scroll internally');
   await page.screenshot({path:path.join(artifacts,`pcp-v3-${theme}-${width}.png`),fullPage:true,animations:'disabled'});
  }
  const href=await page.getByRole('link',{name:'Abrir acompanhamento do lote',exact:true}).getAttribute('href');
  const params=new URL(href,base).searchParams;assert.equal(params.get('batchId'),batch);assert.equal(params.get('pcpReturn'),new URL(page.url()).searchParams.toString());
  await page.getByRole('link',{name:'Abrir acompanhamento do lote',exact:true}).click();await page.getByRole('heading',{name:'Acompanhamento existente'}).waitFor();
  await page.getByRole('link',{name:'Voltar ao planejamento',exact:true}).click();await page.getByRole('button',{name:'Criar nova revisão',exact:true}).waitFor();
  await page.keyboard.press('Tab');assert.notEqual(await page.evaluate(()=>document.activeElement.tagName),'BODY');
  assert.deepEqual(errors,[]);results.push({width,status:'passed',checks:['inline quantities retained across pagination','draft recovered after reload; editable priority and quantity','second browser tab rereads fixture','validation before publication; published R1 stays active while drafting R2','original action','canonical tracking context and return','light/dark screenshots','keyboard focus','bounded mobile overflow']});
  await context.close();
 }
 await writeFile(path.join(artifacts,'browser-result.json'),JSON.stringify({status:'passed',data:'synthetic service fixture; actual React component',results},null,2)+'\n');console.log(JSON.stringify(results));
}finally{await browser?.close();await server?.close();await rm(root,{recursive:true,force:true});}
