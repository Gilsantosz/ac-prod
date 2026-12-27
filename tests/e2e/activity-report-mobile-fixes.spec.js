import { test, expect } from 'playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { pcpFixture, choosePcpSector, LSM, PCP_BATCH } from './pcp-fixture';
import { localNetworkFence } from './page-interactivity-fixture';
const output = '/tmp/leoflow-fix-evidence'; mkdirSync(output,{recursive:true});
test.use({serviceWorkers:'block'}); test.setTimeout(60000);
const json = (route, value, status=200) => route.fulfill({status,contentType:'application/json',body:JSON.stringify(value)});
async function setup(page, baseURL, width) {
  await page.setViewportSize({width,height:900}); await localNetworkFence(page,baseURL);
  await pcpFixture(page); await choosePcpSector(page,LSM);
}
for (const width of [390,1280]) {
  test(`relatório completo com 1201 registros, carga e lote geral ${width}`,async({page,baseURL})=>{
    await setup(page,baseURL,width); await page.clock.setFixedTime(new Date('2026-11-22T15:00:00Z'));
    const lot='55555555-5555-4555-8555-555555555555'; const ranges=[];
    await page.route('**/rest/v1/**',route=>{
      const url=new URL(route.request().url()),name=url.pathname.split('/').pop();
      if(name==='production_entries') {
        const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||1000); ranges.push(offset);
        return json(route,Array.from({length:1201},(_,id)=>({id:`entry-${id}`,date:'2026-11-20',cell:'Corte LSM ',produced:2,target:4,lot_id:lot,lot_code:'780022',metric_unit:'pieces'})).slice(offset,offset+limit));
      }
      if(name==='production_lots') return json(route,[{id:lot,lot_code:'780022',order_number:'780022',pcp_import_batch_id:PCP_BATCH,current_stage:'completed',status:'closed',progress_percent:100,import_batch:{general_lot_code:'14001'},production_orders:{order_code:'780022',customer_name:'Cliente de validação'}}]);
      if(name==='pcp_order_load_assignments') return json(route,[{batch_id:PCP_BATCH,order_number:'780022',load_code:'CARGA-42'}]);
      if(['occurrences','production_daily_goals','quality_nonconformities','quality_actions'].includes(name)) return json(route,[]);
      return route.fallback();
    });
    await page.goto('relatorio-operacional');
    await expect(page.getByRole('region',{name:'Indicadores do relatório operacional'})).toContainText(/2\.402\s*peças/);
    await expect(page.getByText('1.201 apontamentos no período')).toBeVisible();
    const table=page.getByRole('table');
    for(const text of ['CARGA-42','14001','780022','Cliente de validação','Finalizado','Concluído']) await expect(table.getByText(text,{exact:true})).toBeAttached();
    expect(ranges).toEqual([0,500,1000]);
    await page.screenshot({path:`${output}/relatorio-${width}.png`,fullPage:true});
  });
  test(`desenhos nos resultados e detalhes sem nova descarga ${width}`,async({page,baseURL})=>{
    await setup(page,baseURL,width);
    const fixture=JSON.parse(readFileSync(new URL('../pcp-images/diagram-fixtures.json',import.meta.url)))[0];
    const bmp=gunzipSync(Buffer.from(fixture.bmp_gzip_base64,'base64')); let downloads=0;
    const pieces=[1,2].map((n)=>({id:`11111111-2222-4333-8444-55555555555${n}`,traceability_code:`1012653${n}`,piece_name:`BASE DE TESTE ${n}`,pcp_import_batch_id:PCP_BATCH,order_number:'146805',general_lot_code:'15967',length:210,width:540,thickness:15,material:'MDF',is_active:true,status:'pending',route_steps:['cut'],completed_steps:[],matched_fields:[],quantity:1}));
    const cells=Array(33).fill(''); cells[5]='210';cells[6]='540';cells[11]='BASE DE TESTE';cells[23]='DESENHO.BMP';
    await page.route('**/storage/v1/object/**',route=>{downloads++;return route.fulfill({contentType:'image/bmp',body:bmp});});
    await page.route('**/rest/v1/**',route=>{
      const url=new URL(route.request().url()),name=url.pathname.split('/').pop();
      if(name==='can_view_order_consultation')return json(route,true);
      if(name==='search_mobile_pieces_v1')return json(route,{sector_id:LSM,rows:pieces,has_more:false,match_kind:'candidates',exact_piece_id:null});
      if(name==='pcp_import_rows')return json(route,pieces.map(piece=>({batch_id:PCP_BATCH,barcode_normalized:piece.traceability_code,raw_cells:cells})));
      if(name==='pcp_piece_images')return json(route,[{id:'image-1',batch_id:PCP_BATCH,file_key:'DESENHO.BMP',storage_path:'fixture/DESENHO.BMP'}]);
      if(name==='production_pieces')return json(route,pieces.filter(p=>url.searchParams.get('id')===`eq.${p.id}`));
      if(name==='production_lots'||name==='production_orders')return json(route,[]);
      return route.fallback();
    });
    await page.goto('consulta-mobile');
    if(width<768) await page.getByRole('button',{name:'Descrição e medidas',exact:true}).click();
    await page.getByLabel('Comprimento (mm)',{exact:true}).fill('210');
    await page.getByRole('button',{name:'Consultar',exact:true}).click();
    await expect(page.getByRole('img',{name:'Desenho importado da peça',exact:true})).toHaveCount(2);
    expect(downloads).toBe(1);
    await page.screenshot({path:`${output}/desenhos-${width}.png`,fullPage:true});
    await page.getByRole('button',{name:'Ver detalhes de BASE DE TESTE 1',exact:true}).click();
    await expect(page.getByRole('img',{name:'Desenho real da peça importado no PCP',exact:true})).toBeVisible();
    expect(downloads).toBe(1);
    await page.getByRole('button',{name:'Ampliar desenho',exact:true}).click();
    await expect(page.getByRole('dialog',{name:'Desenho completo da peça'})).toBeVisible();
    await page.screenshot({path:`${output}/desenho-ampliado-${width}.png`,animations:'disabled'});
    const bounds=await page.getByRole('dialog',{name:'Desenho completo da peça'}).boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);expect(bounds.x+bounds.width).toBeLessThanOrEqual(width);
  });
}
test('registra navegação, mostra responsável e sessões e recupera uma falha sem duplicar',async({page,baseURL})=>{
  await setup(page,baseURL,1280);const events=new Map();let fail=true;const retries=[];
  await page.route('**/rest/v1/**',route=>{
    const url=new URL(route.request().url()),name=url.pathname.split('/').pop();
    if(name==='record_client_activity_v1'){
      const event=route.request().postDataJSON().p_event;
      if(event.action!=='presence'){
        retries.push(event.id);if(fail)return json(route,{message:'Falha de conexão sintética'},503);
        events.set(event.id,{...event,user_id:'00000000-0000-4000-8000-000000000001',user_name:'Administrador de teste',success:true});
      }
      return json(route,{id:event.id,confirmed:true});
    }
    if(name==='system_audit_logs')return json(route,[...events.values()].reverse());
    if(name==='list_recent_browser_activity_v1')return json(route,[{user_id:'admin',user_name:'Administrador de teste',page:'/logs-sistema',last_seen_at:new Date().toISOString()}]);
    return route.fallback();
  });
  await page.goto('configuracoes?tab=system-logs');
  await expect(page.getByText('Registro de atividade aguardando confirmação.')).toBeVisible();
  fail=false;await page.getByRole('button',{name:'Tentar registrar novamente',exact:true}).click();
  await expect(page.getByText('Registro de atividade aguardando confirmação.')).toHaveCount(0);
  await page.getByRole('button',{name:'Atualizar',exact:true}).click();
  await expect(page.getByRole('table').getByText('Visualização de página',{exact:true}).first()).toBeVisible();
  await expect(page.getByRole('region',{name:'Sessões com atividade recente'}).getByText('Administrador de teste',{exact:true})).toBeVisible();
  expect([...events.values()].filter(event=>event.action==='page_access' && event.page==='/configuracoes?tab=system-logs')).toHaveLength(1);
  expect(new Set(retries).size).toBeLessThan(retries.length);
  await page.screenshot({path:`${output}/logs-confirmados.png`,fullPage:true});
});
