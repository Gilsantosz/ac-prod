import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';

// Real login gate, session service/hook, history enrichment/card and complete
// Gamification page. Only auth and server transport/data are synthetic.
const repo=process.cwd(), root=await mkdtemp(path.join(repo,'.collection-team-smoke-'));
const out=path.join(root,'dist'), artifacts=path.join(repo,'artifacts/collection-teams');
await mkdir(artifacts,{recursive:true});
let browser,server,page;
const results=[];
await writeFile(path.join(root,'auth.js'),`export const useAuth=()=>({user:{id:'fixture-account',name:'Gestor teste',role:'admin',permission_version:1}});`);
await writeFile(path.join(root,'db.js'),`export const base44={entities:{ProductionEntry:{list:async()=>[]}}};`);
await writeFile(path.join(root,'transport.js'),`
const id=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0');
const people={alice:{operator_id:id(1),name:'Alice teste'},bob:{operator_id:id(2),name:'Bob teste'},carol:{operator_id:id(3),name:'Carol teste'}};
const cell={id:'20000000-0000-4000-8000-000000000001',name:'Corte'};
const machine={id:'30000000-0000-4000-8000-000000000001',name:'Corte 1',cell_id:cell.id,cell_name:cell.name};
const group=(members,quantity,unit='pieces',cellName='Corte')=>({cell:cellName,cell_key:cellName.toLowerCase(),unit,quantity,entry_count:1,member_ids:members.map(m=>m.operator_id).sort(),members});
async function call(name,args){
 const f=window.fixture;f.rpcNames.push(name);
 if(name==='operator_team_login_v1'||name==='operator_login_v2'){
  const credentials=[{login_name:args.p_login_name,registration:args.p_registration},...(args.p_members||[])];
  if(credentials.some(m=>!people[m.login_name]||m.registration!=='fixture-'+m.login_name))return {data:{success:false,error:'Confira a matrícula do integrante.'},error:null};
  if(new Set(credentials.map(m=>m.login_name)).size!==credentials.length)return {data:{success:false,error:'Mesmo operador repetido.'},error:null};
  const members=credentials.map((m,i)=>({...people[m.login_name],leader:i===0}));
  f.crew=members.length>1?{id:'crew-test',members,member_count:members.length,started_at:new Date().toISOString()}:null;
  return {data:{success:true,session_id:'session-test',session_token:'fixture-session-token',expires_at:new Date(Date.now()+3600000).toISOString(),operator:{id:members[0].operator_id,name:members[0].name,login_name:args.p_login_name,registration_masked:'***',shift:'1º Turno',cells:[cell],machines:[machine]},...(f.crew?{team:f.crew}:{})},error:null};
 }
 if(name==='set_collection_team_context_v1'||name==='set_operator_session_context'){
  if(args.p_cell_id!==cell.id||args.p_machine_id!==machine.id)throw new Error('Unexpected workstation');
  f.confirmed=true;return {data:{success:true,cell_name:cell.name,machine_name:machine.name,...(f.crew?{team:{...f.crew,cell_id:cell.id,machine_id:machine.id}}:{})},error:null};
 }
 if(name==='logout_operator_session'){f.crew=null;f.confirmed=false;return {data:{success:true},error:null};}
 if(name==='get_collection_event_teams_v1')return {data:f.crew?{'event-one':f.crew}:{},error:null};
 if(name==='get_gamification_production_v1'){
  if(f.denied)return {data:null,error:{message:'Sem autorização para o ranking.'}};
  const {alice:a,bob:b,carol:c}=people;
  const groups=args.p_from.slice(0,7)===f.month?[group([a],30),group([b],70),group([c],100),group([a,b],100),group([b,a],40),group([a,b,c],60),group([],20),group([a],12.75,'meters'),group([a],900,'pieces','Embalagem')]:[group([a],7)];
  return {data:{groups,active_teams:f.crew?[{...f.crew,cell:'Corte',machine:'Corte 1',shift:'1º Turno'}]:[],attribution_policy:'equal_share_v1',generated_at:new Date().toISOString()},error:null};
 }
 throw new Error('Unexpected RPC '+name);
}
export const supabase={rpc:(name,args)=>{const request=Promise.resolve().then(()=>call(name,args));request.abortSignal=()=>request;return request;}};
`);
const html=await readFile(path.join(repo,'index.html'),'utf8');
await writeFile(path.join(root,'index.html'),html.replace('src="/src/main.jsx"','src="./main.jsx"'));
await writeFile(path.join(root,'main.jsx'),`
import React,{useEffect,useState} from 'react';import {createRoot} from 'react-dom/client';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';import {useTheme} from '@/hooks/useTheme';import {useOperatorSession} from '@/hooks/useOperatorSession';
import OperationalLoginGate from '@/components/entry/OperationalLoginGate';import CollectionTeamBanner from '@/components/collection/CollectionTeamBanner';
import CollectionReadItem from '@/components/collection/CollectionReadItem';import {enrichCollectionTeamHistory} from '@/lib/collectionTeamHistory';import Gamification from '@/pages/Gamification';import '@/index.css';
const client=new QueryClient({defaultOptions:{queries:{retry:false,refetchOnWindowFocus:false}}});
function Work(){const {session,setContext,logout,selectedCellName,selectedMachineName}=useOperatorSession();const [read,setRead]=useState(null);
 useEffect(()=>{if(session?.context_session_id)enrichCollectionTeamHistory([{client_event_id:'event-one',traceability_code:'00000001',reading_status:'approved',created_at:new Date().toISOString(),operator:session.name}]).then(rows=>setRead(rows[0]));},[session?.context_session_id]);
 return <><CollectionTeamBanner team={session?.team} operator={session?.name} cellName={selectedCellName} machineName={selectedMachineName}/><p>Opções comuns: {session?.cells?.length} célula e {session?.machines?.length} máquina</p>
 <button onClick={()=>setContext(session.cells[0].id,session.machines[0].id)}>Confirmar posto comum</button><button onClick={logout}>Trocar operador / equipe</button>{read&&<CollectionReadItem read={read} onSelect={()=>{}}/>}</>;
}
function App(){const [view,setView]=useState('collection');const [,setTheme]=useTheme();useEffect(()=>{window.fixture.setTheme=setTheme},[setTheme]);
 return <QueryClientProvider client={client}><MemoryRouter><main className="min-h-screen bg-background p-3 text-foreground"><nav className="mb-4 flex gap-4"><button onClick={()=>setView('collection')}>Coleta teste</button><button onClick={()=>setView('ranking')}>Gamificação teste</button></nav>{view==='collection'?<OperationalLoginGate allowTeam><Work/></OperationalLoginGate>:<Gamification/>}</main></MemoryRouter></QueryClientProvider>;
}
createRoot(document.getElementById('root')).render(<App/>);
`);
const capture=async name=>{await page.screenshot({path:path.join(artifacts,name+'.png'),fullPage:true,animations:'disabled'});};
try {
 process.env.VITE_APP_BASE='/';
 // This entry point mounts the real components inside a synthetic transport.
 // Do not inherit the application's PWA entry, which belongs to the app root.
 await build({configFile:false,plugins:[react()],root,publicDir:path.join(repo,'public'),resolve:{alias:[
  {find:'@/lib/supabaseClient',replacement:path.join(root,'transport.js')},{find:'@/lib/AuthContext',replacement:path.join(root,'auth.js')},{find:'@/lib/localDb',replacement:path.join(root,'db.js')},{find:'@',replacement:path.join(repo,'src')}
 ]},build:{outDir:out,emptyOutDir:true},logLevel:'warn'});
 server=createServer(async(req,res)=>{const file=path.resolve(out,decodeURIComponent(new URL(req.url,'http://localhost').pathname).slice(1)||'index.html');if(!file.startsWith(out+path.sep)){res.writeHead(404);res.end();return;}try{const data=await readFile(file);res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml'})[path.extname(file)]||'application/octet-stream'});res.end(data);}catch{res.writeHead(404);res.end();}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch();const now=new Date(),month=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0');
 for(const width of [390,1280])for(const theme of ['light','dark']){
  const context=await browser.newContext({viewport:{width,height:960},reducedMotion:'reduce',serviceWorkers:'block'});
  await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await context.addInitScript(({theme,month})=>{localStorage.setItem('theme',theme);window.fixture={rpcNames:[],month};},{theme,month});
  page=await context.newPage();page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const key=width+'-'+theme;await page.goto(origin);await page.getByRole('button',{name:'Adicionar colaborador',exact:true}).waitFor();
  await page.getByLabel('Nome/Login do operador',{exact:true}).fill('alice');await page.getByLabel('Matrícula',{exact:true}).fill('fixture-alice');
  await page.getByRole('button',{name:'Adicionar colaborador',exact:true}).click();await page.getByLabel('Nome/login do colaborador 2',{exact:true}).fill('bob');await page.getByLabel('Matrícula do colaborador 2',{exact:true}).fill('wrong');
  await page.getByRole('button',{name:'Iniciar com 2 colaboradores',exact:true}).click();await page.getByText('Confira a matrícula do integrante.',{exact:true}).waitFor();assert.equal(await page.getByTestId('collection-team-banner').count(),0);
  await page.getByLabel('Matrícula do colaborador 2',{exact:true}).fill('fixture-bob');await page.getByRole('button',{name:'Adicionar colaborador',exact:true}).click();
  await page.getByLabel('Nome/login do colaborador 3',{exact:true}).fill('carol');await page.getByLabel('Matrícula do colaborador 3',{exact:true}).fill('fixture-carol');
  await capture('login-trio-'+key);await page.getByRole('button',{name:'Iniciar com 3 colaboradores',exact:true}).click();
  await page.getByTestId('collection-team-banner').getByText('Alice teste + Bob teste + Carol teste',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Confirmar posto comum',exact:true}).click();await page.getByTestId('reading-team').waitFor();
  assert.match(await page.getByTestId('reading-team').innerText(),/Alice teste \+ Bob teste \+ Carol teste/);
  assert.match(await page.getByTestId('collection-team-banner').innerText(),/Corte 1/);
  assert.equal(await page.evaluate(()=>JSON.stringify({...sessionStorage,...localStorage}).includes('fixture-bob')),false);
  assert.equal(await page.evaluate(()=>JSON.stringify({...sessionStorage,...localStorage}).includes('fixture-carol')),false);
  await capture('confirmed-team-'+key);
  await page.getByRole('button',{name:'Gamificação teste',exact:true}).click();const panel=page.getByTestId('production-people-ranking');
  await panel.getByRole('table',{name:'Ranking de produção'}).waitFor();await panel.getByLabel('Célula do ranking',{exact:true}).selectOption('corte');
  const table=panel.getByRole('table',{name:'Ranking de produção'});assert.match(await table.innerText(),/420/);
  await panel.getByRole('button',{name:'Duplas',exact:true}).click();assert.equal(await table.locator('tbody tr').count(),1);assert.match(await table.innerText(),/140/);assert.match(await table.innerText(),/Alice teste \+ Bob teste/);await capture('duo-ranking-'+key);
  await panel.getByRole('button',{name:'Equipes (3 ou mais)',exact:true}).click();assert.match(await table.innerText(),/60/);assert.match(await table.innerText(),/Carol teste/);await capture('team-ranking-'+key);
  await panel.getByRole('button',{name:'Operadores',exact:true}).click();assert.match(await table.locator('tbody tr').first().innerText(),/Carol teste/);
  await panel.getByLabel('Ordenar operadores por',{exact:true}).selectOption('total');assert.match(await table.locator('tbody tr').first().innerText(),/Bob teste/);assert.match(await table.innerText(),/Parcela em equipe/);await capture('operator-ranking-'+key);
  await panel.getByLabel('Unidade de produção',{exact:true}).selectOption('meters');assert.match(await table.innerText(),/12,75/);assert.equal(await table.locator('tbody tr').count(),1);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'No page-wide overflow');
  await page.evaluate(t=>window.fixture.setTheme(t),theme==='dark'?'light':'dark');assert.equal(await page.evaluate(()=>localStorage.getItem('theme')),theme==='dark'?'light':'dark');
  await page.evaluate(t=>window.fixture.setTheme(t),theme);
  await page.evaluate(()=>{window.fixture.denied=true;});await panel.getByRole('button',{name:'Atualizar ranking',exact:true}).click();await panel.getByRole('alert').waitFor();assert.equal(await panel.getByRole('table').count(),0);
  await page.getByRole('button',{name:'Coleta teste',exact:true}).click();await page.getByRole('button',{name:'Trocar operador / equipe',exact:true}).click();await page.getByRole('button',{name:'Adicionar colaborador',exact:true}).waitFor();
  await page.getByRole('button',{name:'Adicionar colaborador',exact:true}).click();await page.getByRole('button',{name:'Remover colaborador 2',exact:true}).click();assert.equal(await page.getByLabel('Nome/login do colaborador 2',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);results.push({width,theme,credentialFailure:true,trio:true,history:true,rankModes:4,rateio:true,revocation:true,storageCredentials:false});await context.close();
 }
 await writeFile(path.join(artifacts,'results.json'),JSON.stringify({passed:true,scenarios:results},null,2));console.log('COLLECTION_TEAMS_BROWSER_PASS',results.length);
}catch(error){if(page&&!page.isClosed())await capture('failure').catch(()=>{});throw error;}
finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true});}

