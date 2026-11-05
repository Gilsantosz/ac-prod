import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { operationDesignFixture } from './design-operations-fixture';
import { PCP_BATCH } from './pcp-fixture';
const originals = process.env.BLOCK2_REVIEW_DRAWINGS === '1';
// A tiny imported monochrome BMP is a fixture source, decoded by the real reader.
function originalBmp(){const width=64,height=40,stride=8,offset=62,bytes=Buffer.alloc(offset+stride*height,255);bytes.write('BM');bytes.writeUInt32LE(bytes.length,2);bytes.writeUInt32LE(offset,10);bytes.writeUInt32LE(40,14);bytes.writeInt32LE(width,18);bytes.writeInt32LE(height,22);bytes.writeUInt16LE(1,26);bytes.writeUInt16LE(1,28);bytes.writeUInt32LE(0,30);bytes.writeUInt32LE(stride*height,34);bytes.fill(0,38,58);bytes.fill(255,58,62);for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(((x===8||x===55)&&y>=8&&y<=31)||((y===8||y===31)&&x>=8&&x<=55)||((x===16||x===20)&&y>=15&&y<=19)||((y===15||y===19)&&x>=16&&x<=20))bytes[offset+(height-1-y)*stride+(x>>3)] &= ~(1<<(7-(x&7)));return bytes;}
const statuses=['processed','parsed','validated_warnings','error','completed','pending','imported','cancelled'];
const batches=statuses.map((status,i)=>({id:i===0?PCP_BATCH:`11111111-1111-4111-8111-${String(i+1).padStart(12,'0')}`,file_name:`Plano_sintetico_${i+1}.csv`,general_lot_code:`LG-2026-${158-i}`,customer_name:['Móveis Silva','Casa Nova','Hotel Boa Vista','Alpha Design','Marcenaria São José','Loja do Marceneiro','Residencial Park','Construtora DC'][i],promob_project_name:`Projeto sintético ${i+1}`,order_code:String(4587-i),total_parts:[620,410,180,320,275,190,540,320][i],status,created_at:`2026-10-${31-i}T12:32:00Z`,retention_until:i===7?null:`2030-10-${31-i}T12:32:00Z`,raw_xml_storage_path: i===1?'fixture/source.csv':null}));
for(const width of [1440,390])for(const theme of ['light','dark']){
 test(`history and search ${width} ${theme}`,async({page,baseURL})=>{
  test.setTimeout(120000);await page.setViewportSize({width,height:width===1440?1000:844});
  const state=await operationDesignFixture(page,baseURL,theme);
  const writes=[];const reads=[];
  if(originals) await page.route('**/storage/v1/object/**',route=>route.fulfill({contentType:'image/bmp',body:originalBmp()}));
  await page.route('**/rest/v1/**',async route=>{
   const req=route.request(),u=new URL(req.url()),name=u.pathname.split('/').pop();
   const json=(body,count=Array.isArray(body)?body.length:1)=>route.fulfill({contentType:'application/json',headers:{'content-range':`0-${Math.max(0,count-1)}/${count}`,'access-control-expose-headers':'content-range'},body:JSON.stringify(body)});
   if(!u.pathname.includes('/rpc/') && req.method()!=='GET'){writes.push(name);return json({message:'Read only fixture'});}
   if(name==='promob_import_batches'){
    reads.push(u.search);let rows=batches.filter(b=>!u.searchParams.has('status')||b.status===u.searchParams.get('status').slice(3));
    const or=u.searchParams.get('or');if(or){const term=or.match(/ilike\.%(.*?)%/)?.[1]?.toLowerCase();if(term)rows=rows.filter(b=>Object.values(b).some(v=>String(v).toLowerCase().includes(term)));}
    const [field,direction]=(u.searchParams.get('order')||'created_at.desc').split(',')[0].split('.');rows=rows.toSorted((a,b)=>(typeof a[field]==='number'?a[field]-b[field]:String(a[field]||'').localeCompare(String(b[field]||'')))*(direction==='asc'?1:-1));
    const since=u.searchParams.get('created_at');if(since?.startsWith('gte.'))rows=rows.filter(row=>new Date(row.created_at)>=new Date(since.slice(4)));
    const count=rows.length;rows=rows.slice(Number(u.searchParams.get('offset')||0),Number(u.searchParams.get('offset')||0)+Number(u.searchParams.get('limit')||10));
    return json(rows,count);
   }
   if (name === 'get_pcp_history_image_status') return json(batches.map(batch => {
    const saved = originals ? (batch.id === PCP_BATCH ? 1443 : 7) : 0;
    const missing = originals ? (batch.id === PCP_BATCH ? 1 : 0) : 4;
    return { batch_id: batch.id, referenced_images: saved + missing, matched_images: saved,
      saved_images: saved, missing_images: missing, pieces_with_images: originals ? batch.total_parts : 0 };
   }));
   if(name==='pcp_piece_images'){if(!originals)return json([]);const batch=u.searchParams.get('batch_id')?.slice(3)||PCP_BATCH;const keys=u.searchParams.get('file_key');return json(['A.BMP','B.BMP'].filter(key=>!keys||keys.includes(key)).map((key,i)=>({id:`image-${i}`,batch_id:batch,file_key:key,storage_path:`fixture/${batch}/${key}`,diagram_analysis:{horizontal_axis:0}})));}
   if(originals&&name==='pcp_import_rows'){const code=u.searchParams.get('barcode_normalized')?.slice(4,-1).split(',')[0]?.replaceAll('\"','')||'12345670';const cells=Array(33).fill('');cells[23]='A.BMP';return json([{batch_id:PCP_BATCH,barcode_normalized:code,raw_cells:cells,normalized_payload:{},row_number:1}]);}
   return route.fallback();
  });
  const phase=process.env.BLOCK2_REVIEW_PHASE||'after';const dir=`docs/design-block2/history-search/${phase}${originals?'-originals':''}`;await mkdir(dir,{recursive:true});
  await page.goto(phase==='before'?'pcp?tab=history':'pcp/historico');
  if(phase==='after')await expect(page).toHaveURL(/\/pcp\/historico$/);
  await expect(page.getByRole('heading',{name:'Histórico de importações',exact:true})).toBeVisible();await expect(page.getByText('Plano_sintetico_1.csv',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  const firstRow = page.getByRole('row').filter({ hasText: 'Plano_sintetico_1.csv' });
  if (originals) {
   await expect(firstRow.getByRole('img', { name: 'Desenho original importado no PCP' })).toHaveCount(2);
   await expect(firstRow.getByText('+1441', { exact: true })).toBeVisible();
  }
  if (phase === 'after') {
   const loadButton = firstRow.getByRole('button', { name: 'Vincular cargas do lote LG-2026-158' });
   const imageButton = firstRow.getByRole('button', { name: 'Carregar imagens do lote LG-2026-158' });
   await expect(loadButton).toBeVisible();
   await expect(imageButton).toBeVisible();
   await page.evaluate(() => document.fonts.ready);
   const bounds = await firstRow.evaluate(row => {
    const load = row.querySelector('button[aria-label^="Vincular cargas"]');
    const image = row.querySelector('button[aria-label^="Carregar imagens"]');
    const label = document.createRange();
    label.selectNodeContents(load);
    return {
     label: label.getBoundingClientRect().toJSON(),
     load: load.getBoundingClientRect().toJSON(),
     image: image.getBoundingClientRect().toJSON(),
     drawings: row.querySelector('.lf-original-drawings').getBoundingClientRect().toJSON(),
     cell: load.closest('td').getBoundingClientRect().toJSON(),
    };
   });
   const separated = (a, b) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
   expect(bounds.load.left).toBeLessThan(bounds.label.left);
   expect(bounds.load.right).toBeGreaterThan(bounds.label.right);
   expect(separated(bounds.load, bounds.image)).toBe(true);
   for (const button of [bounds.load, bounds.image]) {
    expect(separated(bounds.drawings, button)).toBe(true);
    expect(button.right).toBeLessThan(bounds.cell.right);
   }
   await loadButton.click();
   await expect(page.getByRole('dialog', { name: 'Vincular cargas ao lote LG-2026-158' })).toBeVisible();
   await page.keyboard.press('Escape');
   await imageButton.click();
   await expect(page.getByRole('dialog', { name: 'Carregar imagens do lote LG-2026-158' })).toBeVisible();
   await page.keyboard.press('Escape');
  }
  await page.screenshot({path:`${dir}/history-${width}-${theme}.png`,fullPage:true});
  if(phase==='after'&&width===390){await page.locator('.pcp-history-panel .overflow-x-auto').evaluate(element=>{element.scrollLeft=element.scrollWidth;});await page.getByLabel('Registros por página').scrollIntoViewIfNeeded();await page.screenshot({path:`${dir}/history-${width}-${theme}-actions.png`,fullPage:true});}
  if(phase==='after'){
   await expect(page.getByRole('columnheader')).toHaveCount(10);
   await page.getByPlaceholder('Buscar por lote, arquivo, cliente ou pedido...').fill('Casa Nova');await expect(page.getByText('Plano_sintetico_2.csv',{exact:true})).toBeVisible();await expect(page.getByText('Plano_sintetico_1.csv',{exact:true})).toHaveCount(0);
   await page.getByRole('button',{name:'Limpar filtros'}).click();await expect(page.getByText('Plano_sintetico_1.csv',{exact:true})).toBeVisible();
   await page.getByRole('button',{name:'Ordenar por Arquivo'}).click();await expect.poll(()=>reads.some(v=>v.includes('order=file_name.asc'))).toBe(true);
   await page.getByLabel('Status das importações').selectOption('error');await expect(page.getByText('Plano_sintetico_4.csv',{exact:true})).toBeVisible();await expect(page.getByText('Plano_sintetico_1.csv',{exact:true})).toHaveCount(0);
   await page.getByLabel('Período das importações').selectOption('7');await expect.poll(()=>reads.some(value=>value.includes('created_at=gte.'))).toBe(true);
   await page.getByRole('button',{name:'Limpar filtros'}).click();await page.getByLabel('Registros por página').selectOption('25');await expect.poll(()=>reads.some(value=>value.includes('limit=25'))).toBe(true);
  }
  await page.goto('rastreabilidade?tab=search&q=PROG_A');
  await expect(page.getByRole('heading',{name:'Buscar',exact:true})).toBeVisible();await expect(page.getByRole('heading',{name:'Lateral direita',exact:true})).toBeVisible();await expect(page.getByRole('button',{name:'Atualizar busca',exact:true})).toBeEnabled();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  if(originals){await expect(page.getByRole('img',{name:'Desenho original importado no PCP'}).first()).toBeVisible();await expect(page.getByRole('button',{name:'Atualizar busca',exact:true})).toBeEnabled();}
  await page.screenshot({path:`${dir}/search-${width}-${theme}.png`,fullPage:true});
  if(phase==='after'&&width===390){await page.locator('.lf-kanban-piece-results').evaluate(element=>{element.scrollLeft=element.scrollWidth;});await page.locator('.lf-search-piece-row').last().scrollIntoViewIfNeeded();await page.screenshot({path:`${dir}/search-${width}-${theme}-route-actions.png`,fullPage:true});}
  if(phase==='after'){
   await expect(page.getByRole('tab',{name:/Peças \(6\)/})).toBeVisible();await page.getByLabel('Filtrar peças pelo lote').fill('NÃO-EXISTE');await expect(page.getByRole('heading',{name:'Lateral direita',exact:true})).toHaveCount(0);
  }
  expect(writes).toEqual([]);expect(state.mutations).toEqual([]);expect(state.businessWrites).toEqual([]);
  await writeFile(`${dir}/receipt-${width}-${theme}.json`,JSON.stringify({width,theme,phase,writes,pcpReads:reads,remoteBusinessWrites:0},null,2));
 });
}
