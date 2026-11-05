import { test, expect } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM, PCP_BATCH } from './pcp-fixture';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const pieces = [0, 1].map(i => ({ id: id(900 + i), piece_uid: `9900112${i}`, traceability_code: `9900112${i}`,
 piece_name: `Peça sintética ${i + 1}`, length: 890, width: 900, thickness: 25, quantity: 1, is_active: true,
 material: 'MDF sintético', environment: 'Ambiente sintético', lot_id: id(850), production_order_id: id(860),
 pcp_import_batch_id: PCP_BATCH, order_number: 'QA-01', general_lot_code: 'QA-LOTE', status: 'in_progress',
 route_steps: ['cut','edge'], completed_steps: ['cut'], current_stage: 'edge' }));
const assembly = { id: id(1000), name: 'Módulo sintético', environment: 'Ambiente sintético', version: 1,
 validated: true, validated_at: '2026-11-05T10:00:00Z', parts: pieces.map((piece, i) => ({ piece,
 position: [i * 1000, 0, 0], rotation: [0, 0, i * 90], location: i ? 'Direita, olhando de frente' : 'Esquerda, olhando de frente' })) };
async function install(page, document) {
 await pcpFixture(page); await choosePcpSector(page, LSM);
 const reads = [], writes = [];
 await page.route('**/rest/v1/**', route => {
  const request = route.request(), url = new URL(request.url()), name = url.pathname.split('/').pop().replace(/^ws_data_/, '');
  const json = data => route.fulfill({ contentType: 'application/json', headers: { 'content-range': '0-1/2' }, body: JSON.stringify(data) });
  if (name === 'assembly_workspace_v1') { const args = request.postDataJSON(); if (args.p_action !== 'piece') writes.push(args); reads.push(args); return json(document); }
  if (name === 'can_view_order_consultation') return json(true);
  if (name === 'can_request_consultation_replacements_v1') return json(false);
  if (name === 'get_general_lot_consultation_v1') return json({ version: 1, complete: true, found: true, sector_id: LSM, batch_id: PCP_BATCH,
   record: { id: PCP_BATCH, general_lot_code: 'QA-LOTE' }, lots: [{ id: id(850), lot_code:'QA-01', order_number:'QA-01',pcp_import_batch_id:PCP_BATCH }],
   pieces, orders: [{ id:id(860), order_number:'QA-01' }], batches:[{id:PCP_BATCH,general_lot_code:'QA-LOTE'}],piece_count:2 });
  if (['get_external_packaging_v1','get_external_packaging_status_v2'].includes(name)) return json({ sector_id:LSM,batch_id:PCP_BATCH,lot_code:'QA-LOTE',active:null,latest:null,history:[],rows:[],can_mutate:false });
  if (['production_pieces','production_lots','pcp_order_load_assignments'].includes(name)) return json([]);
  if (request.method() !== 'GET' && !url.pathname.includes('/rpc/')) writes.push(name);
  return route.fallback();
 });
 return { reads, writes };
}
test.use({ serviceWorkers: 'block' });
for (const width of [1440, 390, 360]) for (const theme of ['light', 'dark']) test(`detalhes e 3D ${width} ${theme}`, async ({ page }, testInfo) => {
 test.setTimeout(90000);
 await page.setViewportSize({ width, height: 960 });
 await page.addInitScript(theme => localStorage.setItem('theme',theme), theme);
 const state = await install(page, width === 360 ? null : assembly);
 const errors=[]; page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`consulta-pedidos?kind=general_lot&id=${PCP_BATCH}`);
 await expect(page.getByRole('heading',{name:'Lote QA-LOTE',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Ver detalhes da peça 99001120',exact:true}).click();
 const modal=page.getByRole('dialog',{name:'Detalhes da peça',exact:true});
 await expect(modal.getByRole('button',{name:'Detalhes',exact:true})).toHaveAttribute('aria-pressed','true');
 await expect(modal.getByRole('heading',{name:'Identificação da peça',exact:true})).toBeVisible();
 expect(state.reads).toHaveLength(0);
 for(let i=0;i<3;i++) {
  await modal.getByRole('button',{name:'3D',exact:true}).click();
  await expect(modal.getByRole('heading',{name:'Identificação da peça',exact:true})).toBeHidden();
  await expect(modal.getByText('Geometria simplificada pelas medidas.',{exact:false})).toBeVisible();
  await expect(modal.getByRole('region',{name:'Visualização 3D da peça'}).getByText('890 × 900 × 25 mm',{exact:true})).toBeVisible();
  await expect(modal.locator('canvas')).toHaveCount(1);
  if(width===360) await expect(modal.getByRole('button',{name:'Montada',exact:true})).toHaveCount(0);
  else { await modal.getByRole('button',{name:'Explodida',exact:true}).click(); await expect(modal.getByLabel('Separação da vista explodida')).toBeVisible(); }
  if(i===0) { await page.screenshot({path:testInfo.outputPath(`modal-3d-${width}-${theme}.png`)}); }
  await modal.getByRole('button',{name:'Detalhes',exact:true}).click();
  await expect(modal.locator('canvas')).toHaveCount(0);
  await expect(modal.getByRole('heading',{name:'Identificação da peça',exact:true})).toBeVisible();
 }
 expect(state.writes).toEqual([]); expect(errors).toEqual([]);
 expect(await modal.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
 await page.screenshot({path:testInfo.outputPath(`modal-details-${width}-${theme}.png`)});
});
for (const width of [360,390]) test(`guia externo isolado ${width}`,async({page},testInfo)=>{
 await page.setViewportSize({width,height:850});
 const requests=[];
 await page.route('**://*.supabase.co/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('assembly_guide_v1')) { requests.push(route.request().postDataJSON()); return route.fulfill({contentType:'application/json',body:JSON.stringify({...assembly,selected_piece_id:pieces[0].id})}); }
  return route.fulfill({contentType:'application/json',body:JSON.stringify([])});
 });
 await page.goto(`guia-montagem#acesso=${'a'.repeat(64)}`);
 await expect(page.getByRole('heading',{name:'Guia da peça',exact:true})).toBeVisible();
 await expect(page.locator('canvas')).toHaveCount(1);
 await page.getByLabel('Etiqueta de rastreabilidade').fill('99001120');
 await page.getByRole('button',{name:'Consultar etiqueta',exact:true}).click();
 await expect(page.getByText('Esquerda, olhando de frente',{exact:true})).toBeVisible();
 await page.getByLabel('Selecionar ocorrência').selectOption(pieces[1].id);
 await page.getByRole('button',{name:'Detalhes da peça',exact:true}).click();
 const details=page.getByRole('region',{name:'Detalhes da peça no guia'});
 await expect(details.getByRole('heading',{name:pieces[1].piece_name,exact:true})).toBeVisible();
 await expect(details).toContainText('890 × 900 × 25 mm');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 expect(requests.length).toBeGreaterThan(0);
 await page.screenshot({path:testInfo.outputPath(`guide-${width}.png`)});
});
test('3D sem WebGL conserva os detalhes',async({page})=>{
 await install(page,null);
 await page.addInitScript(()=>{
  const original=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(type,...args){return type.startsWith('webgl')?null:original.call(this,type,...args);};
 });
 await page.goto(`consulta-pedidos?kind=general_lot&id=${PCP_BATCH}`);
 await page.getByRole('button',{name:'Ver detalhes da peça 99001120',exact:true}).click();
 const modal=page.getByRole('dialog',{name:'Detalhes da peça',exact:true});
 await modal.getByRole('button',{name:'3D',exact:true}).click();
 await expect(modal.getByRole('alert')).toContainText('não disponibilizou o 3D');
 await modal.getByRole('button',{name:'Detalhes',exact:true}).click();
 await expect(modal.getByRole('heading',{name:'Identificação da peça',exact:true})).toBeVisible();
});
