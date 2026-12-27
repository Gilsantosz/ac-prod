import { test, expect } from 'playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pcpFixture, choosePcpSector, LSM, CS, PCP_BATCH } from './pcp-fixture';
import { buildConsultationView, decorateConsultationPieces } from '../../src/lib/orderConsultationModel.mjs';

test.use({ serviceWorkers: 'block' });
const samples = [
  // A descrição pede furo passante: a biblioteca da marcenaria escava as seis marcas do desenho.
  { id: '00000000-0000-4000-8000-000000000901', code: '10139376', name: 'Lateral gaveta C/ FUR PASSANTE', dimensions: [350,152,15], file: 'GAV00329397A', material: 'MDF OFF WHITE SUAVE 2F', programs: ['GAV00329397A','GAV00329397B'] },
  { id: '00000000-0000-4000-8000-000000000902', code: '10138495', name: 'Fundo', dimensions: [2180,620,6], file: 'FUN00096107A', material: 'MDF ITAPUA EW ULTRA 2F', programs: ['', ''] },
  // Lateral com seis meias-luas coladas na fita: furos de topo pendentes, contorno retangular.
  { id: '00000000-0000-4000-8000-000000000903', code: '10223109', name: 'Lateral esquerda', dimensions: [400,420,15], file: 'LAT00223109A', material: 'MDF CINZA FOSSIL', programs: ['', ''] },
];
const pieces = samples.map(s => ({ id:s.id, traceability_code:s.code, piece_name:s.name, quantity:1,
  length:s.dimensions[1], width:s.dimensions[0], height:s.dimensions[1], thickness:s.dimensions[2], material:s.material,
  pcp_import_batch_id:PCP_BATCH, is_active:true, is_replacement:false, route_steps:['cut'], completed_steps:[] }));

async function install(page) {
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  const state = { reads:[], writes:[], workers:[], errors:[] };
  page.on('worker', worker => state.workers.push(worker.url()));
  page.on('pageerror', error => state.errors.push(error.message));
  await pcpFixture(page); await choosePcpSector(page, LSM);
  const assets = await Promise.all(samples.map(async sample => {
    const bytes = await readFile(`tests/fixtures/piece-reconstruction/${sample.code}.bmp`);
    return { ...sample, bytes, hash:createHash('sha256').update(bytes).digest('hex') };
  }));
  await page.route('**://*.supabase.co/**', async route => {
    const req = route.request(), url = new URL(req.url()), name = url.pathname.split('/').pop().replace(/^ws_data_/, '');
    const args = req.method() === 'POST' && url.pathname.includes('/rpc/') ? req.postDataJSON() : {};
    const json = data => route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
    if (url.pathname.includes('/storage/v1/')) {
      const asset = assets.find(a => url.pathname.endsWith(`${a.file}.bmp`));
      state.reads.push({name:'storage',sector:req.headers()['x-client-info']});
      return asset ? route.fulfill({contentType:'image/bmp',body:asset.bytes}) : json({error:'Unexpected image'});
    }
    if (name === 'can_view_order_consultation') return json(true);
    if (name === 'can_request_consultation_replacements_v1') return json(false);
    if (name === 'production_pieces') return json(pieces.filter(piece => url.search.includes(piece.id)));
    if (name === 'get_general_lot_consultation_v1') return json({version:1,complete:true,found:true,sector_id:LSM,batch_id:PCP_BATCH,
      record:{id:PCP_BATCH,general_lot_code:'DESENHOS',file_name:'fixture.csv'},pieces,piece_count:pieces.length,
      lots:[],orders:[],batches:[{id:PCP_BATCH,general_lot_code:'DESENHOS'}]});
    if (name === 'list_order_consultation_lots_v1') return json([]);
    if (name === 'get_order_consultation_revision_v2') return json({version:2,found:true,sector_id:LSM,revision:'drawing-fixture-1'});
    if (['get_order_consultation_summary_v2','get_order_consultation_initial_v2','get_order_consultation_view_v2'].includes(name)) {
      const snapshot = {found:true,rows:decorateConsultationPieces(pieces)};
      const record = {id:PCP_BATCH,general_lot_code:'DESENHOS',file_name:'fixture.csv'};
      return json({version:2,found:true,sector_id:LSM,revision:'drawing-fixture-1',
        context:{kind:'general_lot',id:PCP_BATCH,record,lots:[],orders:[],batches:[record]},
        summary_by_population:Object.fromEntries(['original','replacement'].map(p=>[p,buildConsultationView(snapshot,{population:p}).summary])),
        missing_summary_by_population:null,official_import:null,initial_missing:false,
        initial_page:{version:2,found:true,sector_id:LSM,revision:'drawing-fixture-1',rows:pieces,filtered_records:pieces.length,filtered_quantity:pieces.length,has_more:false,next_after:null}});
    }
    if (['get_external_packaging_v1','get_external_packaging_status_v2'].includes(name)) return json({sector_id:LSM,batch_id:PCP_BATCH,active:null,latest:null,history:[],rows:[],can_mutate:false});
    if (name === 'pcp_import_rows') {
      state.reads.push({name,sector:req.headers()['x-client-info'],query:url.search});
      return json(assets.filter(s => url.search.includes(s.code)).map(s => {
        const raw=Array(33).fill('');raw[5]=String(s.dimensions[0]);raw[6]=String(s.dimensions[1]);raw[7]=String(s.dimensions[2]);
        raw[11]=s.name;raw[14]=s.code;raw[15]=s.programs[0];raw[16]=s.programs[1];raw[18]=s.code==='10138495'?'1':'0';raw[23]=`${s.file}.bmp`;raw[24]=s.code;
        return {id:s.id,batch_id:PCP_BATCH,row_hash:s.hash,row_number:s.code==='10139376'?1610:729,barcode_normalized:s.code,raw_cells:raw,normalized_payload:{}};
      }));
    }
    if (name === 'pcp_piece_images') return json(assets.filter(s => url.search.includes(s.file.toLowerCase()) || url.search.includes(s.file)).map(s=>({
      id:s.id,batch_id:PCP_BATCH,file_key:`${s.file}.BMP`,storage_path:`${PCP_BATCH}/${s.file}.bmp`,sha256:s.hash,created_at:'2026-10-30T15:34:22Z',diagram_analysis:null})));
    if (['assembly_workspace_v1','piece_technical_workspace_v2','piece_technical_workspace_v1','piece_drawing_sources_v1'].includes(name)) {
      state.reads.push({name,sector:req.headers()['x-client-info'],args});
      if (name === 'piece_drawing_sources_v1') return json({references:[],programs:{A:'GAV00329397A',B:'GAV00329397B'}});
      if (args.p_action && args.p_action !== 'piece' && args.p_action !== 'documents') state.writes.push({name,args});
      return json(null);
    }
    if (['POST','PUT','PATCH','DELETE'].includes(req.method()) && !url.pathname.includes('/rpc/') && url.pathname.includes('/rest/')) state.writes.push(name);
    return route.fallback();
  });
  return state;
}

for (const width of [1440,390]) test(`reconstrução dos originais PCP ${width}`, async ({page}, info) => {
  test.setTimeout(120000);
  await page.setViewportSize({width,height:1000});
  const state=await install(page);
  await page.goto(`consulta-pedidos?kind=general_lot&id=${PCP_BATCH}&view=all`);
  await expect(page.getByRole('button',{name:'Ver detalhes da peça 10139376',exact:true})).toBeVisible();
  expect(state.workers.filter(url=>url.includes('pieceReconstructionWorker'))).toHaveLength(0);
  for (const sample of samples) {
    await page.getByRole('button',{name:`Ver detalhes da peça ${sample.code}`,exact:true}).click();
    const modal=page.getByRole('dialog',{name:'Detalhes da peça',exact:true});
    await modal.getByRole('button',{name:'3D',exact:true}).click();
    const comparison=modal.getByRole('region',{name:'Conferência 3D sobre o desenho original',exact:true});
    await expect(comparison).toBeVisible({timeout:30000});
    await expect(comparison).toContainText('contorno do desenho',{timeout:30000});
    await expect(modal.locator('canvas')).toHaveCount(1);
    await page.evaluate(()=>{window.__pieceCanvas=document.querySelector('[role="dialog"] canvas');});
    await expect(comparison).toContainText(sample.code==='10139376'?'±3,728':sample.code==='10138495'?'±19,67':'±9,38');
    await expect(comparison.getByRole('button',{name:/Conferir desenho-furo-/})).toHaveCount(sample.code==='10139376'?6:0);
    await expect(comparison.getByRole('button',{name:/Conferir desenho-topo-/})).toHaveCount(sample.code==='10223109'?6:0);
    await expect(comparison.getByText('Conferindo cotas do desenho neste aparelho…')).toHaveCount(0,{timeout:45000});
    const panel=modal.getByRole('complementary',{name:'Painel técnico da peça',exact:true});
    await expect(panel.getByText('Passante · biblioteca',{exact:true})).toHaveCount(sample.code==='10139376'?6:0);
    // Sem modelo na descrição, o resto segue o desenho: o canal do fundo e os furos de topo também são escavados.
    await expect(panel.getByText('Cego · biblioteca',{exact:true})).toHaveCount(sample.code==='10139376'?1:sample.code==='10223109'?6:0);
    if(sample.code==='10139376'){
      await expect(comparison).toContainText('6 furo(s) e 1 canal(is) da biblioteca da marcenaria',{timeout:30000});
      await expect(panel).toContainText('Furo descrito: 6 furos passantes Ø5 mm');
      await expect(panel).toContainText('Furação do desenho: 1 canal na posição e no tamanho do desenho');
    }
    if(sample.code==='10223109'){
      await expect(comparison).toContainText('6 furo(s) da biblioteca da marcenaria',{timeout:30000});
      await expect(panel).toContainText('Furação do desenho: 6 furos de topo');
    }
    expect(await page.evaluate(()=>window.__pieceCanvas===document.querySelector('[role="dialog"] canvas'))).toBe(true);
    const projection=await comparison.locator('svg > path[fill="#0284c7"]').getAttribute('d');
    expect(projection.length).toBeGreaterThan(20);
    await comparison.getByLabel('Face na sobreposição').selectOption('B');
    await expect(comparison.getByRole('img',{name:'Original com projeção ortográfica da face B'})).toBeVisible();
    await comparison.getByLabel('Face na sobreposição').selectOption('A');
    expect(await modal.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
    await comparison.screenshot({path:info.outputPath(`original-overlay-${sample.code}-${width}.png`)});
    await info.attach(`comparison-${sample.code}`,{body:await comparison.innerText(),contentType:'text/plain'});
    await modal.locator('canvas').screenshot({path:info.outputPath(`mesh-${sample.code}-${width}.png`)});
    const count=state.workers.filter(url=>url.includes('pieceReconstructionWorker')).length;
    await modal.getByRole('button',{name:'Detalhes',exact:true}).click();
    await expect(modal.locator('canvas')).toHaveCount(0);
    await modal.getByRole('button',{name:'3D',exact:true}).click();
    await expect(modal.getByRole('region',{name:'Conferência 3D sobre o desenho original'})).toContainText('contorno do desenho');
    // Remount can rebuild the mesh; extraction must remain cached by drawing revision.
    expect(state.workers.filter(url=>url.includes('pieceReconstructionWorker')).length-count).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
  }
  expect(state.writes).toEqual([]);expect(state.errors).toEqual([]);
  expect(state.reads.filter(r=>r.name!=='storage').every(r=>r.sector===`acprod-workspace/1/${LSM}`)).toBe(true);
  await choosePcpSector(page,CS);
  await expect(page.getByRole('dialog',{name:'Detalhes da peça',exact:true})).toHaveCount(0);
});
