import { test, expect } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';
test.use({ serviceWorkers: 'block' });
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
for (const width of [1280,390]) test(`atalhos de lotes ${width}: troca direta, destaque e leitura somente do escolhido`, async ({ page }) => {
  await page.setViewportSize({width,height:844});
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  await pcpFixture(page); await choosePcpSector(page,LSM);
  const loads=[],catalog=[];
  await page.route('**/rest/v1/**',async route=>{
    const req=route.request(),url=new URL(req.url()),name=url.pathname.split('/').pop();
    const json=(data,total=Array.isArray(data)?data.length:1)=>route.fulfill({contentType:'application/json',headers:{'content-range':total?`0-${total-1}/${total}`:'*/0','access-control-expose-headers':'content-range'},body:req.method()==='HEAD'?'':JSON.stringify(data)});
    if(name==='can_view_order_consultation')return json(true);
    if(name==='list_order_consultation_lots_v1'){catalog.push(name);return json([1,2].map(n=>({kind:'general_lot',id:id(n),code:n===1?'15944':'15945',context:`Arquivo sintético ${n}.csv`,created_at:'2026-10-25T12:00:00Z'})));}
    if(name==='get_external_packaging_v1')return json({batch_id:req.postDataJSON().p_batch_id,latest:null,history:[],selection:null});
    if(name==='get_general_lot_consultation_v1'){
      const key=req.postDataJSON().p_batch_id,n=key===id(2)?2:1;loads.push(key);
      const record={id:key,general_lot_code:n===1?'15944':'15945',file_name:`Arquivo sintético ${n}.csv`};
      return json({version:1,complete:true,found:true,sector_id:LSM,batch_id:key,as_of:'2026-10-25T12:00:00Z',record,lots:[],pieces:[],orders:[],batches:[record],piece_count:0});
    }
    if(name==='promob_import_batches'){
      const key=url.searchParams.get('id');const n=key?.includes(id(2))?2:1;
      const row={id:id(n),general_lot_code:n===1?'15944':'15945',file_name:`Arquivo sintético ${n}.csv`};
      if(key?.startsWith('eq.')){loads.push(row.id);return json(row);}
      return json([row]);
    }
    if(name==='production_lots'||name==='production_pieces')return json([]);
    return route.fallback();
  });
  await page.goto(`consulta-pedidos?kind=general_lot&id=${id(1)}`);
  const selected=page.getByRole('button',{name:'Lote 15944 · em visualização',exact:true});
  await expect(selected).toHaveAttribute('aria-pressed','true');
  await expect(selected).toHaveClass(/bg-blue-50/);
  await expect(page.getByRole('region',{name:'Lotes em andamento',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Lote 15945',exact:true})).toBeVisible();
  expect(catalog).toHaveLength(1);
  await page.getByRole('button',{name:'Lote 15945',exact:true}).click();
  expect(catalog).toHaveLength(1);
  await expect(page.getByRole('heading',{name:'Lote geral / carga 15945',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Lote 15945 · em visualização',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(page.getByRole('button',{name:'Lote 15944',exact:true})).toHaveAttribute('aria-pressed','false');
  expect(loads).toEqual([id(1),id(2)]);
  await page.getByRole('button',{name:'Lote 15945 · em visualização',exact:true}).click();
  expect(loads).toHaveLength(2);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  if(process.env.LEOFLOW_FIX_OUTPUT){const {mkdir}=await import('node:fs/promises');await mkdir(process.env.LEOFLOW_FIX_OUTPUT,{recursive:true});await page.screenshot({path:`${process.env.LEOFLOW_FIX_OUTPUT}/atalhos-${width}.png`,fullPage:true});}
});
