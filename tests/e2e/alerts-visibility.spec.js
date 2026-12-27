import { test, expect } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM, CS, BACKEND_HOSTS, BACKEND_WEBSOCKET } from './pcp-fixture';
test.use({ serviceWorkers: 'block' });
test.setTimeout(60_000);
const alertRows=(sector,count)=>Array.from({length:count},(_,i)=>({id:`00000000-0000-4000-8000-${String(i+1).padStart(12,'0')}`,signature:`${i===count-1?'late_lot':'stuck_pieces_group'}:synthetic-${sector}-${i}`,message:`Ocorrência sintética ${sector===LSM?'LSM':'CS'} ${i}`,cell:sector===LSM?'Corte LSM':'Corte CS',severity:'warning',resolved:false,triggered_at:new Date().toISOString(),metadata:{type:i===count-1?'late_lot':'stuck_pieces_group',piece_count:1,general_lot_code:'SYNTHETIC'}}));
async function setup(page){
 await page.route('**/*',route=>['127.0.0.1','localhost','leoflow.net',...BACKEND_HOSTS].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
 await page.routeWebSocket(BACKEND_WEBSOCKET,socket=>socket.close());
 await pcpFixture(page);
 const state={fail:false,failDiag:false,requests:[],diagnostics:0,pieceSnapshots:0};
 await page.route('**/rest/v1/**',async route=>{
  const req=route.request(),url=new URL(req.url()),name=url.pathname.split('/').pop();
  const sector=req.headers()['x-client-info']?.slice(19);
  const response=(data,count=0,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'content-range':`0-0/${count}`,'access-control-expose-headers':'content-range'},body:req.method()==='HEAD'?'':JSON.stringify(data)});
  if(['get_mes_dashboard_alerts_v1','get_mes_dashboard_summary_v1'].includes(name)){
   if(state.fail)return response({code:'57014',message:'Falha sintética na consulta'},0,500);
   const f=req.method()==='HEAD'?JSON.parse(url.searchParams.get('p_filters')):req.postDataJSON()?.p_filters||{};
   const rows=alertRows(sector,sector===LSM?1205:7).filter(a=>(f.resolved==null||a.resolved===f.resolved)&&(!f.type||a.metadata.type===f.type)&&(!f.cell||a.cell===f.cell));
   state.requests.push({name,sector,offset:Number(url.searchParams.get('offset')||0),prefer:req.headers().prefer});
   if(name==='get_mes_dashboard_summary_v1'){
    const groups=new Map();for(const a of rows){const key=a.metadata.type;const group=groups.get(key)||{...a,_count:0,metadata:{...a.metadata,piece_count:0}};group._count++;group.metadata.piece_count++;groups.set(key,group);}
    return response({complete:true,groups:[...groups.values()]});
   }
   const start=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||40);
   return response(rows.slice(start,start+limit),rows.length);
  }
  if(name==='get_active_mes_alert_count_v1'){
   state.requests.push({name,sector});
   if(state.fail)return response({code:'57014',message:'Falha sintética na contagem'},0,500);
   return response(alertRows(sector,sector===LSM?1205:7).filter(a=>!a.resolved).length);
  }
  if(name==='get_mes_alert_configuration_v1')return response({complete:true,count:0,rules:[],rules_version:'synthetic-native'});
  if(name==='current_profile_has_global_cell_access')return response(true);
  if(name==='get_mes_diagnostic_pieces_v1'){state.pieceSnapshots++;return response({complete:true,count:0,pieces:[]});}
  if(name==='reconcile_mes_alert_config_batch_v1'){state.diagnostics++;return state.failDiag?response({code:'57014',message:'Falha sintética no diagnóstico'},0,500):response({success:true});}
  const table=name.replace(/^ws_data_/, '');
  if(['production_pieces','production_lots','promob_import_batches','rework_orders','replacement_orders','production_collection_events','production_stage_readings','alert_action_history'].includes(table))return response([],0);
  return route.fallback();
 });
 await choosePcpSector(page,LSM);
 return state;
}
test('o sino conta além de 100 e troca apenas para as pendências do setor escolhido',async({page})=>{
 const state=await setup(page);
 await expect(page.getByRole('button',{name:'Abrir Alertas MES: 1205 pendentes'})).toBeVisible();
 await page.getByLabel('Trocar setor').selectOption(CS);
 await expect(page.getByRole('button',{name:'Abrir Alertas MES: 7 pendentes'})).toBeVisible();
 // O sino usa a contagem dedicada e nunca baixa a lista de alertas.
 expect(state.requests.filter(r=>r.name==='get_active_mes_alert_count_v1').map(r=>r.sector)).toEqual(expect.arrayContaining([LSM,CS]));
 expect(state.requests.filter(r=>r.name==='get_mes_dashboard_alerts_v1')).toEqual([]);
});
test('o sino preserva a leitura leve e a central diagnostica sem zerar pendências quando falha',async({page})=>{
 const state=await setup(page);
 await expect(page.getByRole('button',{name:'Abrir Alertas MES: 1205 pendentes'})).toBeVisible();
 // The application shell reads the recorded count; opening another tab must
 // not scan every production piece. The authorized MES page owns diagnostics.
 expect(state.diagnostics).toBe(0);
 expect(state.pieceSnapshots).toBe(0);
 await page.getByRole('button',{name:'Abrir Alertas MES: 1205 pendentes'}).click();
 await expect(page.getByText('1205 alerta(s) · Página 1 de 31')).toBeVisible();
 await expect.poll(()=>state.diagnostics).toBe(1);
 expect(state.pieceSnapshots).toBe(1);
 await page.getByText('Critérios e regras',{exact:true}).click();
 await expect(page.getByText(/Detecção automática a cada 5 min/)).toBeVisible();
 state.failDiag=true;await page.getByRole('button',{name:'Rodar Diagnóstico e Atualizar',exact:true}).click();
 await expect(page.getByText(/Os alertas registrados continuam visíveis; o diagnóstico está desatualizado/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Abrir Alertas MES: 1205 pendentes · diagnóstico desatualizado'})).toBeVisible();
 await expect(page.getByText('1205 alerta(s) · Página 1 de 31')).toBeVisible();
});
test('a central alcança páginas seguintes e encontra um tipo além do limite antigo',async({page})=>{
 const state=await setup(page);await page.goto('alertas-mes');
 await expect(page.getByText('1205 alerta(s) · Página 1 de 31')).toBeVisible();
 await page.getByRole('button',{name:'Próxima',exact:true}).click();
 await expect(page.getByText('Ocorrência sintética LSM 40',{exact:true})).toBeVisible();
 await page.getByLabel('Tipo de Alerta').selectOption('late_lot');
 await expect(page.getByText('Ocorrência sintética LSM 1204',{exact:true})).toBeVisible();
 expect(state.requests.some(r=>r.offset===40)).toBe(true);
});
test('falhas de consulta são visíveis e o dashboard mantém os últimos alertas ao paginar detalhes',async({page})=>{
 const state=await setup(page);await page.goto('alertas-mes/dashboard');
 await expect(page.getByText('Ocorrência sintética LSM 0',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:/Alertas ativos/}).click();
 const modal=page.getByRole('dialog');await expect(modal.getByText('1205',{exact:true}).first()).toBeVisible();
 await modal.getByRole('button',{name:'Próxima',exact:true}).click();
 await expect(modal.getByText('Ocorrência sintética LSM 40',{exact:true})).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(page.getByText('Ocorrência sintética LSM 0',{exact:true})).toBeVisible();
 state.fail=true;await page.getByRole('button',{name:'Atualizar',exact:true}).click();
 await expect(page.getByText('Não foi possível carregar o dashboard de alertas.')).toBeVisible();
 // The bell must show an error, never falsely announce zero pending alerts.
 await page.reload();await expect(page.getByRole('button',{name:'Abrir Alertas MES: falha ao consultar pendências'})).toBeVisible();
});
