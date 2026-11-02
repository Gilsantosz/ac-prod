import { expect, test } from 'playwright/test';
import { pageInteractivityFixture } from './page-interactivity-fixture';
test.use({ serviceWorkers:'block' });

test('Kanban identifica a peça exata e lista programas repetidos com lote, pedido e etapas próprios', async ({page,baseURL}) => {
  const state=await pageInteractivityFixture(page,baseURL), errors=[], relations=[];
  page.on('pageerror',error=>errors.push(error.message));
  const piece=(id,code,name,lot,order,batch)=>({id,traceability_code:code,piece_uid:code,piece_name:name,is_active:true,
    lot_id:lot,production_order_id:order,pcp_import_batch_id:batch,status:'in_progress',current_stage:'edge',
    machining_side_a:'PROG_A',machining_side_b:'PROG_B',route_steps:['cut','edge','packaging'],completed_steps:['cut']});
  const tables={production_pieces:[piece('piece-1','000001','PAINEL EXATO','lot-1','order-1','batch-1'),piece('piece-2','000002','OUTRA PEÇA DO PROGRAMA','lot-2','order-2','batch-2')],
    production_lots:[{id:'lot-1',lot_code:'146390'},{id:'lot-2',lot_code:'146391'}],
    production_orders:[{id:'order-1',order_number:'146390',customer_name:'CLIENTE UM'},{id:'order-2',order_number:'146391',customer_name:'CLIENTE DOIS'}],
    promob_import_batches:[{id:'batch-1',general_lot_code:'15921'},{id:'batch-2',general_lot_code:'15924'}],
    production_stage_readings:[{id:'reading-1',piece_id:'piece-1',step_name:'edge',status:'approved',cell_name:'Bordo',created_at:'2026-10-20T12:00:00Z'}]};
  await page.route('**://*.supabase.co/rest/v1/*',async route=>{
    const url=new URL(route.request().url()),relation=url.pathname.split('/').pop().replace(/^ws_data_/,'');
    relations.push(relation);
    const table=relation.replace(/^active_traceability_(lots|pieces)$/, 'production_$1');
    const selected=url.searchParams.get('select');
    if(!tables[table] || selected==='*') return route.fallback();
    let rows=tables[table].filter(row=>[...url.searchParams.entries()].every(([field,filter])=>{
      if(['select','order','limit','offset','or'].includes(field)) return true;
      if(filter.startsWith('in.(')) return filter.slice(4,-1).split(',').includes(String(row[field]));
      if(filter.startsWith('eq.')) return String(row[field])===filter.slice(3);
      if(filter.startsWith('gt.')) return String(row[field])>filter.slice(3);
      if(filter.startsWith('ilike.')) return String(row[field]||'').toLowerCase()===filter.slice(6).replace(/\\([\\%_])/g,'$1').toLowerCase();
      return true;
    }));
    const total=rows.length;rows=rows.slice(Number(url.searchParams.get('offset')||0),Number(url.searchParams.get('limit')||500));
    return route.fulfill({status:200,contentType:'application/json',headers:{'content-range':total?`0-${rows.length-1}/${total}`:'*/0','access-control-expose-headers':'content-range'},body:JSON.stringify(rows)});
  });
  await page.goto('rastreabilidade?tab=search&q=000001');
  const first=page.getByRole('article',{name:'Rastreabilidade da peça 000001'});
  await expect(first.getByRole('heading',{name:'PAINEL EXATO'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'OUTRA PEÇA DO PROGRAMA'})).toHaveCount(0);
  await expect(first).toContainText('15921');await expect(first).toContainText('146390');
  await expect(first.getByRole('list',{name:'Etapas da peça'})).toContainText('BordoConcluída');
  await expect(first.getByRole('list',{name:'Etapas da peça'})).toContainText('EmbalagemPendente');
  await page.getByRole('radio', { name: 'Código de usinagem A ou B', exact: true }).check();
  await page.getByRole('textbox',{name:'Buscar na rastreabilidade'}).fill('PROG_B');
  await expect(page.getByRole('article')).toHaveCount(2);
  await expect(page.getByRole('article',{name:'Rastreabilidade da peça 000002'})).toContainText('15924');
  await page.getByLabel('Filtrar peças pelo lote geral').fill('15921');
  await expect(page.getByRole('article')).toHaveCount(1);await expect(first).toBeVisible();
  await page.getByLabel('Filtrar peças pelo pedido').fill('146391');
  await expect(page.getByText(/Nenhum resultado encontrado/)).toBeVisible();
  await expect(page.getByRole('article')).toHaveCount(0);
  expect(relations).toContain('active_traceability_pieces');
  expect(state.businessWrites).toEqual([]);expect(errors).toEqual([]);
});
