import { test, expect } from 'playwright/test';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';

test.use({ video: 'off' });
const out=process.env.LEOFLOW_REFERENCE_CAPTURE_DIR || 'test-results/reference-fidelity';
const CELL='10000000-0000-4000-8000-000000000001';
const now=new Date();
const day=`${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
const hour=`${String(now.getHours()).padStart(2,'0')}:00`;
const shift=now.getHours()>=6&&now.getHours()<14?'1º Turno':now.getHours()>=14&&now.getHours()<22?'2º Turno':'3º Turno';
const covers=Array.from({length:4},(_,index)=>({id:`cover-synthetic-${index+1}`,cover_code:`CP-SINT-100${index+1}`,customer_name_exact:['Loja Casa & Decoração','Móveis Planejados Silva','Construtora Horizonte','Cliente Residencial'][index],status:'packed',total_lots:1,general_lot_code:`LT-GERAL-${index+1}`}));
const lot={id:'lot-synthetic-1',customer_cover_id:covers[0].id,lot_code:'LT-SINT-1001',status:'packed',current_stage:'packaging',planned_quantity:8,pending_quantity:3,production_orders:{order_code:'PED-SINT-5522',customer_name:covers[0].customer_name_exact}};
const pieces=Array.from({length:8},(_,index)=>({id:`piece-synthetic-${index+1}`,piece_uid:`PR-SINT-${4581+index}`,piece_name:['Lateral esquerda','Lateral direita','Fundo','Prateleira','Divisória','Porta','Tampo','Suporte'][index],lot_id:lot.id,status:index<5?'packed':'completed',current_stage:'packaging',requires_packaging:true,width:350,length:600,height:600,thickness:18,material:'MDF',color:'Branco'}));
const volumes=[{id:'volume-synthetic-1',customer_cover_id:covers[0].id,volume_code:'CP-SINT-1001-V001',status:'open',created_at:now.toISOString()},{id:'volume-synthetic-2',customer_cover_id:covers[0].id,volume_code:'CP-SINT-1001-V002',status:'closed',created_at:now.toISOString()}];
const packedItems=pieces.slice(0,5).map((piece,index)=>({id:`packing-item-${index+1}`,volume_id:volumes[0].id,piece_id:piece.id,production_pieces:piece,scanned_at:now.toISOString()}));
const shipment={id:'shipment-synthetic-1',customer_cover_id:covers[0].id,shipment_code:'CARGA-SINT-2026-0107',status:'pending',carrier:'Logística Sintética',driver:'Motorista Sintético',vehicle:'ABC1D23',created_at:now.toISOString()};
const shipmentItems=Array.from({length:4},(_,index)=>({id:`shipment-item-${index+1}`,shipment_id:shipment.id,status:index<3?'scanned':'pending',volume_id:`shipping-volume-${index+1}`,packing_volumes:{id:`shipping-volume-${index+1}`,volume_code:`CX-SINT-000${index+1}`},production_pieces:null}));
const entries=Array.from({length:5},(_,index)=>({id:`entry-synthetic-${index+1}`,created_at:new Date(now.getTime()-index*3600000).toISOString(),date:day,hour:index===0?hour:`${String((now.getHours()-index+24)%24).padStart(2,'0')}:00`,shift,cell:'Corte LSM',operator:'Colaborador Sintético',produced:120+index*3,target:150,scrap:5-index,downtime:index?0:10,approval_status:'valid',notes:'Registro sintético para validação visual.',entry_mode:'manual',traceability_status:'limited'}));

async function install(page) {
  const blocked=[],logins=[],goalReads=[];
  await page.route('**/*',route=>['127.0.0.1','localhost','uozuzdfvnufsjsonswag.supabase.co'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  await page.routeWebSocket('**supabase.co**',socket=>socket.close());
  await pcpFixture(page);
  await page.route('**/rest/v1/**',async route=>{
    const request=route.request(),url=new URL(request.url()),name=url.pathname.split('/').pop().replace(/^ws_data_/, '');
    const single=request.headers().accept?.includes('object+json');
    const respond=data=>route.fulfill({status:200,contentType:'application/json',headers:{'content-range':Array.isArray(data)?`0-${Math.max(0,data.length-1)}/${data.length}`:'0-0/1','access-control-expose-headers':'content-range'},body:JSON.stringify(single&&Array.isArray(data)?data[0]||null:data)});
    if(name==='operator_login_v2') {
      logins.push(request.postDataJSON());
      return respond({success:true,session_id:'session-synthetic-1',session_token:'synthetic-local-session',expires_at:new Date(Date.now()+3600000).toISOString(),scope:'production',operator:{id:'operator-synthetic-1',name:'Colaborador Sintético',login_name:'operador.sintetico',registration_masked:'***01',primary_cell_id:CELL,cells:[{id:CELL,name:'Corte LSM'}],machines:[],shift}});
    }
    if(name==='logout_operator_session')return respond({success:true});
    if(name==='get_production_goal_for_day')return respond({target:1200,capacity:1200});
    const operational=['production_entries','production_lots','production_pieces','packing_volumes','packing_volume_items','shipments','shipment_items','customer_covers','v_customer_cover_summary'];
    if(operational.includes(name)&&!['GET','HEAD'].includes(request.method())||['scan_piece_to_volume','update_production_lot_status_safely','release_shipment','scan_shipment_item'].includes(name)){
      blocked.push({name,method:request.method()});
      return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({message:'Visual fixture blocks operational writes'})});
    }
    if(name==='production_daily_goals'){goalReads.push(request.url());return respond([{id:'goal-synthetic-1',date:day,shift,cell_name:'Corte LSM',target:1200,capacity:1200,metric_unit:'pieces'}]);}
    if(name==='production_entries')return respond(entries);
    if(name==='v_customer_cover_summary')return respond(url.searchParams.has('id')?covers.filter(cover=>`eq.${cover.id}`===url.searchParams.get('id')):covers);
    if(name==='production_lots')return respond([lot]);
    if(name==='production_pieces')return respond(pieces);
    if(name==='packing_volumes')return respond(volumes);
    if(name==='packing_volume_items')return respond(packedItems);
    if(name==='shipments')return respond([shipment]);
    if(name==='shipment_items')return respond(shipmentItems);
    return route.fallback();
  });
  await choosePcpSector(page,LSM);
  return {blocked,logins,goalReads};
}

for(const [width,theme] of [[1440,'light'],[390,'dark']])test(`operations reference v3 ${width} ${theme}`,async({page},testInfo)=>{
  test.setTimeout(120000);
  page.setDefaultTimeout(20000);
  await page.setViewportSize({width,height:1000});
  await page.addInitScript(theme=>localStorage.setItem('theme',theme),theme);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const {blocked,logins,goalReads}=await install(page);
  await mkdir(out,{recursive:true});const captures=[];
  async function capture(name,{top=true}={}){
    if(top)await page.locator('[data-app-scroll]').evaluate(element=>element.scrollTo({top:0}));
    const path=join(out,`${name}-${width}-${theme}.png`);
    await page.screenshot({path,fullPage:true,animations:'disabled'});
    await testInfo.attach(`${name}-${width}-${theme}`,{body:await readFile(path),contentType:'image/png'});
    const geometry=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth}));
    expect(geometry.scrollWidth).toBeLessThanOrEqual(width+1);captures.push({name,path,...geometry});
  }
  goalReads.length=0;
  await page.goto('entrada?modo=quick');
  await expect(page.getByRole('heading',{name:'Apontamento MES',exact:true})).toBeVisible();
  await expect(page.getByLabel('Produzido (peças)',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('region',{name:'Histórico recente do apontamento'})).toHaveCount(0);
  await page.getByLabel('Nome/Login do operador').fill('operador.sintetico');
  await page.getByLabel('Matrícula',{exact:true}).fill('synthetic-1001');
  await page.getByRole('button',{name:'Entrar na Produção',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Apontamento MES',exact:true})).toBeVisible();
  await page.getByLabel('Célula',{exact:true}).selectOption('Corte LSM');
  await page.getByLabel('Produzido (peças)',{exact:true}).fill('120');
  await page.getByLabel('Refugos (peças)',{exact:true}).fill('5');
  await page.getByLabel('Parada (min)',{exact:true}).fill('10');
  await expect(page.getByRole('region',{name:'Histórico recente do apontamento'})).toContainText('Registrado');
  await expect(page.getByRole('group',{name:'Filtros do histórico de apontamentos'})).toBeVisible();
  await expect(page.getByRole('region',{name:'Contexto do apontamento'})).toContainText('Colaborador Sintético');
  await expect(page.getByRole('tablist',{name:'Modos de apontamento'})).toBeVisible();
  const dateFilter=page.getByLabel('Data do histórico MES');
  const selectedDay=await dateFilter.inputValue();
  const visibleDate=page.getByRole('group',{name:'Filtros do histórico de apontamentos'}).locator('.records-date-display');
  const expectedDate=selectedDay.split('-').reverse().join('/');
  await expect(visibleDate).toHaveText(expectedDate);
  if(width<500){
    const tabs=page.getByRole('tablist',{name:'Modos de apontamento'});
    expect(await tabs.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    const position=await tabs.getByRole('tab',{name:'Histórico Recente'}).boundingBox();
    expect(position.x+position.width).toBeLessThanOrEqual(width);
  }
  await page.getByLabel('Turno do histórico MES').selectOption(shift==='1º Turno'?'2º Turno':'1º Turno');
  await expect(page.getByRole('region',{name:'Histórico recente do apontamento'})).toContainText('Nenhum apontamento carregado');
  await expect(page.getByLabel('Produzido (peças)',{exact:true})).toHaveValue('120');
  await page.getByLabel('Turno do histórico MES').selectOption('current');
  await expect(page.getByRole('region',{name:'Histórico recente do apontamento'})).toContainText('Registrado');
  async function assertColumns(selector) {
    const boxes=await page.locator(selector).evaluate(el=>[...el.children].map(child=>{const r=child.getBoundingClientRect();return {x:r.x,y:r.y};}));
    expect(boxes).toHaveLength(3);
    if(width>1000){expect(Math.abs(boxes[0].y-boxes[1].y)).toBeLessThan(2);expect(Math.abs(boxes[0].y-boxes[2].y)).toBeLessThan(2);expect(boxes[2].x).toBeGreaterThan(boxes[1].x);}
    else {expect(boxes[1].y).toBeGreaterThan(boxes[0].y);expect(boxes[2].y).toBeGreaterThan(boxes[1].y);}
  }
  await assertColumns('.mes-entry-columns:visible');
  await capture('mes-quick');
  if(width<500){await page.getByRole('region',{name:'Histórico recente do apontamento'}).evaluate(el=>el.scrollIntoView({block:'start'}));await capture('mes-history',{top:false});}
  expect(goalReads.length).toBeGreaterThan(0);
  expect(goalReads.length).toBeLessThanOrEqual(4);
  expect(logins).toHaveLength(1);
  expect(logins[0]).toMatchObject({p_login_name:'operador.sintetico',p_registration:'synthetic-1001'});
  await page.goto('embalagem');
  await expect(page.getByRole('region',{name:'Volume em embalagem'})).toContainText('Número do volume');
  await expect(page.getByRole('region',{name:'Relação de peças da capa'}).getByRole('columnheader',{name:'Descrição'})).toBeVisible();
  await page.getByLabel('Buscar capa, cliente ou pedido').fill('fila-sem-resultados');
  await expect(page.getByText('Nenhum resultado',{exact:true})).toBeVisible();
  await assertColumns('.st-columns');
  await capture('packaging-empty');
  await page.getByLabel('Buscar capa, cliente ou pedido').fill('');
  await page.getByRole('button',{name:/^Abrir capa CP-SINT-1001/}).click();
  await page.getByRole('button',{name:/Vol\. 001/}).click();
  await expect(page.getByText('CP-SINT-1001-V001',{exact:true})).toBeVisible();
  await expect(page.getByText('Lateral esquerda',{exact:true}).first()).toBeVisible();
  await expect(page.getByRole('button',{name:'Novo volume',exact:true})).toBeDisabled();
  await expect(page.getByRole('button',{name:'Fechar',exact:true})).toBeDisabled();
  await capture('packaging-selected');
  if(width<500){await page.getByRole('region',{name:'Volume em embalagem'}).evaluate(el=>el.scrollIntoView({block:'start'}));await capture('packaging-volume',{top:false});await page.getByRole('region',{name:'Relação de peças da capa'}).evaluate(el=>el.scrollIntoView({block:'start'}));await capture('packaging-pieces',{top:false});}
  await page.goto('expedicao');
  await expect(page.getByLabel('Transportadora',{exact:true})).toHaveValue('');
  await expect(page.getByRole('button',{name:'Liberar carga para expedição'})).toBeDisabled();
  await page.getByLabel('Buscar por pedido, cliente ou item').fill('fila-sem-resultados');
  await expect(page.getByText('Nenhum resultado',{exact:true})).toBeVisible();
  await assertColumns('.st-columns');
  await capture('shipping-empty');
  await page.getByLabel('Buscar por pedido, cliente ou item').fill('');
  await page.getByRole('button',{name:/Loja Casa & Decoração/}).click();
  await expect(page.getByLabel('Motorista',{exact:true})).toHaveValue('Motorista Sintético');
  await expect(page.getByText('CX-SINT-0004',{exact:true}).first()).toBeVisible();
  for(const button of await page.getByRole('button',{name:/liberar.*carga/i}).all())await expect(button).toBeDisabled();
  await capture('shipping-selected');
  if(width<500){await page.getByRole('region',{name:'Dados do Transporte'}).evaluate(el=>el.scrollIntoView({block:'start'}));await capture('shipping-transport',{top:false});await page.getByRole('region',{name:'Checklist da expedição'}).evaluate(el=>el.scrollIntoView({block:'start'}));await capture('shipping-checklist',{top:false});}
  expect(blocked).toEqual([]);expect(errors).toEqual([]);
  await writeFile(`${out}/results-${width}-${theme}.json`,JSON.stringify({width,theme,captures,blocked,logins:logins.length,goalReads:goalReads.length,errors},null,2));
});
