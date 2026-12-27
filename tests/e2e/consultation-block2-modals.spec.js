import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { pcpFixture, choosePcpSector, LSM } from './pcp-fixture';

test.use({ serviceWorkers: 'block' });
const phase = process.env.CONSULTATION_MODALS_PHASE || 'after';
const directory = `docs/design-block2/modals/${phase}`;
const isAfter = !['before','parity-before'].includes(phase);
const parityCases = process.env.CONSULTATION_MODALS_PARITY === '1' ? [[1440,'light'],[1440,'dark'],[390,'light'],[390,'dark'],[1018,'light'],[1018,'dark'],[1020,'light'],[1020,'dark'],[1256,'light'],[1256,'dark']] : [[1440,'light'],[1440,'dark'],[390,'light'],[390,'dark']];
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const batches = [1, 2, 3].map(n => ({ id: id(800 + n), general_lot_code: String(16000 + n), file_name: `Cliente sintético ${n} · plano_${16000 + n}.csv` }));
const rows = ['PAINEL TAMBURATO', 'PAILEO', 'PAINEL EDI', 'PAINEL FRONTAL'].map((name, index) => ({
  id: id(900 + index), piece_uid: String(16001001 + index), traceability_code: String(16001001 + index),
  piece_name: name, description: name, environment: ['Sala', 'Dormitório', 'Cozinha', 'Sala'][index],
  length: [1250, 900, 1200, 1400][index], width: [600, 420, 400, 1300][index], thickness: index ? 18 : 36,
  material: 'MDF Branco', color: 'Branco', quantity: 1, is_active: true, status: index === 2 ? 'completed' : 'in_progress',
  machining_side_a: index === 0 ? 'PROG001A' : null, machining_side_b: index === 0 ? 'PROG001B' : null,
  current_stage: index === 2 ? 'separation' : 'joinery', route_steps: ['cut', 'edge', 'joinery'], completed_steps: index === 2 ? ['cut', 'edge', 'joinery'] : ['cut'],
  lot_id: id(850), production_order_id: id(860), pcp_import_batch_id: batches[0].id, order_number: '2048', customer_name: 'Cliente sintético 1',
}));

async function install(page, { consolidated = false } = {}) {
  const writes = [], loads = [], catalog = [];
  const loadLots = [{ id: id(850), lot_code: '2048', order_number: '2048', general_lot_code: '16001',
    customer_name: 'Cliente sintético 1', pcp_import_batch_id: batches[0].id }];
  if (consolidated) loadLots.push({ ...loadLots[0], id: id(851), lot_code: '2049', order_number: '2049' });
  await page.route('**/*', route => ['127.0.0.1', 'localhost', 'leoflow.net', 'uozuzdfvnufsjsonswag.supabase.co'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.routeWebSocket('**supabase.co**', socket => socket.close());
  await pcpFixture(page);
  await choosePcpSector(page, LSM);
  await page.route('**/rest/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), name = url.pathname.split('/').pop().replace(/^ws_data_/, '');
    if (name === 'record_client_activity_v1') return route.fallback();
    const json = data => route.fulfill({ contentType: 'application/json', headers: { 'content-range': Array.isArray(data) ? `0-${Math.max(0, data.length - 1)}/${data.length}` : '0-0/1', 'access-control-expose-headers': 'content-range' }, body: request.method() === 'HEAD' ? '' : JSON.stringify(data) });
    if (url.pathname.includes('/rpc/') && !/^(get_|can_|list_|read_|search_|has_|is_)/.test(name) || !url.pathname.includes('/rpc/') && !['GET', 'HEAD'].includes(request.method())) {
      writes.push({ name, method: request.method() });
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Synthetic visual fixture blocks writes' }) });
    }
    if (name === 'pcp_order_load_assignments') {
      const assignments = loadLots.map(lot => ({ batch_id: lot.pcp_import_batch_id, order_number: lot.order_number, load_code: '0042614' }));
      return json(assignments.filter(row => [...url.searchParams].every(([key, value]) =>
        !/^(eq|ilike)\./.test(value) || row[key] === value.split('.').slice(1).join('.'))));
    }
    if (name === 'production_lots' && url.searchParams.get('or')?.includes('pcp_import_batch_id.eq.')) {
      return json(loadLots.filter(lot => url.searchParams.get('or').includes(
        `and(pcp_import_batch_id.eq."${lot.pcp_import_batch_id}",order_number.eq."${lot.order_number}")`)));
    }
    if (consolidated && name === 'production_pieces' && url.searchParams.get('lot_id')?.startsWith('in.(')) {
      return json(loadLots.map((lot, index) => ({ ...rows[index], lot_id: lot.id, order_number: lot.order_number })));
    }
    if (consolidated && name === 'promob_import_batches' && url.searchParams.get('id')?.startsWith('in.(')) {
      return json([batches[0]]);
    }
    if (name === 'can_view_order_consultation') return json(true);
    if (name === 'can_request_consultation_replacements_v1') return json(true);
    if (name === 'list_order_consultation_lots_v1') { catalog.push(request.postDataJSON()); return json(batches.map(batch => ({ kind: 'general_lot', id: batch.id, code: batch.general_lot_code, context: batch.file_name, created_at: '2026-11-02T09:00:00Z' }))); }
    if (name === 'get_general_lot_consultation_v1') {
      const batch = batches.find(item => item.id === request.postDataJSON().p_batch_id) || batches[0]; loads.push(batch.id);
      const pieces = rows.map(piece => ({ ...piece, pcp_import_batch_id: batch.id, customer_name: `Cliente sintético ${batches.indexOf(batch) + 1}` }));
      return json({ version: 1, complete: true, found: true, sector_id: LSM, batch_id: batch.id, as_of: '2026-11-02T09:00:00Z', record: batch,
        lots: [{ id: id(850), lot_code: '2048', customer_name: pieces[0].customer_name, order_number: '2048', production_order_id: id(860), pcp_import_batch_id: batch.id }], pieces,
        orders: [{ id: id(860), order_number: '2048', customer_name: pieces[0].customer_name }], batches: [batch], piece_count: pieces.length });
    }
    if (['get_external_packaging_v1', 'get_external_packaging_status_v2'].includes(name)) {
      const batchId = request.postDataJSON().p_batch_id;
      const active = { id: id(950), batch_id: batchId, state: 'completed', file_name: 'faltantes_lote16001.csv', created_at: '2026-11-02T09:00:00Z', total: 4, declared_missing_quantity: 2, source_row_count: 2, missing_count: 2, completion_count: 2, conflict_count: 0, invalid_count: 0 };
      return json({ sector_id: LSM, batch_id: batchId, lot_code: batches.find(item => item.id === batchId)?.general_lot_code, can_mutate: true, active, latest: active, selection: null, history: [active], rows: [], has_more: false });
    }
    if (process.env.CONSULTATION_MODALS_PARITY === '1' && ['active_traceability_pieces','production_pieces','production_lots','production_orders','promob_import_batches'].includes(name)) {
      const physical=rows.map(piece=>({...piece,general_lot_code:'16001'}));
      const tables={active_traceability_pieces:physical,production_pieces:physical,production_lots:[{id:id(850),lot_code:'2048',order_number:'2048',customer_name:'Cliente sintético 1',production_order_id:id(860),pcp_import_batch_id:batches[0].id,general_lot_code:'16001'}],production_orders:[{id:id(860),order_number:'2048',customer_name:'Cliente sintético 1'}],promob_import_batches:batches};
      const filtered=tables[name].filter(row=>[...url.searchParams].every(([key,value])=>value.startsWith('eq.')?String(row[key])===value.slice(3):value.startsWith('in.(')?value.slice(4,-1).split(',').map(part=>part.replaceAll('\"','')).includes(String(row[key])):true));
      return json(request.headers().accept?.includes('object+json')?filtered[0]||null:filtered);
    }
    if (name === 'production_lots' || name === 'production_pieces') return json([]);
    return route.fallback();
  });
  return { writes, loads, catalog };
}

for (const [width, theme] of parityCases) test(`modais ${phase} ${width} ${theme}`, async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({width, height: width===1018?714:width===1020?716:width===1256?764:1000});
  await page.addInitScript(value => localStorage.setItem('theme', value), theme);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  const state = await install(page);
  const metrics={};
  const inspectModal=async (locator,key)=>{await locator.evaluate(node=>node.getAnimations().forEach(animation=>animation.finish()));metrics[key]=await locator.evaluate(node=>{const overlay=node.previousElementSibling,style=overlay?getComputedStyle(overlay):null,box=node.getBoundingClientRect();return {width:box.width,height:box.height,overlayBackground:style?.backgroundColor,backdropFilter:style?.backdropFilter};});if(isAfter){expect(metrics[key].backdropFilter).toBe('none');expect(Number(metrics[key].overlayBackground.match(/,\s*([\d.]+)\)$/)?.[1]||1)).toBeLessThan(.3);}};
  await page.goto(`consulta-pedidos?kind=general_lot&id=${batches[0].id}`);
  await page.getByRole('heading', {name:'Lote 16001',exact:true}).waitFor();
  await page.getByRole('button',{name:'Conciliar faltantes por CSV',exact:true}).click();
  const csv=page.getByRole('dialog',{name:'Conciliar faltantes por CSV',exact:true});
  await csv.getByLabel('CSV de peças ainda não embaladas',{exact:true}).setInputFiles({name:'faltantes_lote16001.csv',mimeType:'text/csv',buffer:Buffer.from('Lote;Pedido;Código de barras;Quantidade\n16001;2048;16001001;1')});
  await expect(csv.getByRole('button',{name:'Aplicar relatório oficial',exact:true})).toBeDisabled();
  await csv.getByRole('checkbox',{name:/Declaro que o CSV contém a lista completa/}).check();
  await expect(csv.getByRole('button',{name:'Aplicar relatório oficial',exact:true})).toBeEnabled();
  await mkdir(directory,{recursive:true});
  await inspectModal(csv,'csv');
  await page.screenshot({path:`${directory}/csv-${width}-${theme}.png`,animations:'disabled'});
  expect(await csv.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  if (isAfter) {
    await csv.getByLabel('CSV de peças ainda não embaladas',{exact:true}).setInputFiles({name:'faltantes_com_contexto.csv',mimeType:'text/csv',buffer:Buffer.from('Lote;Pedido;Código de barras;Item;Quantidade;Setor;Observação\n16001;2048;16001001;ITEM-001;1;Corte;Conferir bordas')});
    await expect(csv.getByRole('button',{name:'Aplicar relatório oficial',exact:true})).toBeDisabled();
    await csv.getByText('Localização e observação na prévia do arquivo',{exact:true}).click();
    await expect(csv.getByRole('cell',{name:'Corte',exact:true})).toBeVisible();
    await expect(csv.getByRole('cell',{name:'Conferir bordas',exact:true})).toBeVisible();
    await expect(csv.getByRole('combobox',{name:'Coluna: Localização',exact:true})).toHaveValue('5');
    await page.screenshot({path:`${directory}/csv-context-${width}-${theme}.png`,animations:'disabled'});
    await csv.getByText('Localização e observação na prévia do arquivo',{exact:true}).click();
    if(width===390){await csv.locator('.csv-reference-body').evaluate(node=>node.scrollTo({top:node.scrollHeight,behavior:'instant'}));await expect(csv.getByRole('heading',{name:'Prévia da conciliação',exact:true})).toBeVisible();await page.screenshot({path:`${directory}/csv-summary-${width}-${theme}.png`,animations:'disabled'});}
  }
  await page.keyboard.press('Escape');
  await expect(csv).not.toBeVisible();
  await page.getByRole('button',{name:'Ver detalhes da peça 16001001',exact:true}).click();
  const detail=page.getByRole('dialog',{name:'Detalhes da peça',exact:true});
  await expect(detail.getByRole('heading',{name:'PAINEL TAMBURATO',exact:true})).toBeVisible();
  await expect(detail.getByRole('region',{name:'Desenho e medidas da peça'})).toBeVisible();
  await expect(detail.getByRole('button',{name:'Imprimir etiqueta',exact:true})).toBeEnabled();
  await expect(detail.getByRole('button',{name:'Enviar peça para reposição',exact:true})).toBeEnabled();
  await inspectModal(detail,'piece');
  if(isAfter&&width>=768){expect(metrics.piece.width).toBeLessThanOrEqual(1021);expect(metrics.piece.height).toBeLessThanOrEqual(711);}
  if (isAfter) await expect(detail.getByRole('group',{name:'Carga da peça'}).getByRole('link',{name:'0042614'})).toBeVisible();
  await page.screenshot({path:`${directory}/piece-${width}-${theme}.png`,animations:'disabled'});
  if (isAfter) {
    await expect(detail.getByRole('img',{name:'Código de barras de rastreabilidade: 16001001',exact:true})).toBeVisible();
    await expect(detail.getByRole('img',{name:'Código de barras de usinagem A: PROG001A',exact:true})).toBeVisible();
    await expect(detail.getByRole('img',{name:'Código de barras de usinagem B: PROG001B',exact:true})).toBeVisible();
    if(width===390){await detail.getByTestId('piece-details-content').evaluate(node=>node.scrollTo({top:node.scrollHeight,behavior:'instant'}));await expect(detail.getByRole('heading',{name:'Dados a revisar',exact:true})).toBeVisible();await page.screenshot({path:`${directory}/piece-review-${width}-${theme}.png`,animations:'disabled'});}
  }
  expect(await detail.evaluate(node=>node.scrollWidth<=node.clientWidth+1)).toBe(true);
  await detail.getByRole('button',{name:'Fechar detalhes',exact:true}).click();
  await expect(detail).not.toBeVisible();
  if(isAfter&&process.env.CONSULTATION_MODALS_PARITY==='1'&&((width===1440&&theme==='light')||(width===390&&theme==='dark'))){
    await page.goto('rastreabilidade?tab=search&q=16001001');
    await expect(page.getByRole('heading',{name:'PAINEL TAMBURATO',exact:true})).toBeVisible();
    await page.getByLabel('Ações da peça 16001001',{exact:true}).click();
    await page.getByRole('button',{name:'Detalhes da peça',exact:true}).click();
    const searchDetail=page.getByRole('dialog',{name:'Detalhes da peça',exact:true});
    await expect(searchDetail.getByRole('button',{name:'Enviar peça para reposição',exact:true})).toBeEnabled();
    await expect(searchDetail.getByRole('link',{name:'Abrir na Rastreabilidade'})).toHaveAttribute('href','/rastreabilidade?tab=search&q=16001001');
    await inspectModal(searchDetail,'searchPiece');if(width>=768){expect(metrics.searchPiece.width).toBeLessThanOrEqual(1021);expect(metrics.searchPiece.height).toBeLessThanOrEqual(711);}
    await page.screenshot({path:`${directory}/piece-search-${width}-${theme}.png`,animations:'disabled'});
    await searchDetail.getByRole('button',{name:'Enviar peça para reposição',exact:true}).click();
    const confirmation=searchDetail.getByRole('form',{name:'Confirmar reposição desta peça'});
    await confirmation.getByRole('textbox',{name:'Motivo da reposição'}).fill('');
    await expect(confirmation.getByRole('button',{name:'Confirmar envio para reposição'})).toBeDisabled();
    await confirmation.getByRole('textbox',{name:'Motivo da reposição'}).fill('Conferência sintética sem envio');
    await expect(confirmation.getByRole('button',{name:'Confirmar envio para reposição'})).toBeEnabled();
    await page.screenshot({path:`${directory}/piece-search-confirmation-${width}-${theme}.png`,animations:'disabled'});
    await confirmation.getByRole('button',{name:'Voltar',exact:true}).click();
    await searchDetail.getByRole('link',{name:'Abrir na Rastreabilidade'}).click();
    await expect(searchDetail).not.toBeVisible();
  }
  expect(state.writes).toEqual([]); expect(errors).toEqual([]);
  await writeFile(`${directory}/receipt-${width}-${theme}.json`,JSON.stringify({phase,width,theme,metrics,blockedMutations:state.writes,pageErrors:errors,loads:state.loads,remoteBusinessRequestsAllowed:0},null,2));
});

test('consulta o código de carga preservando zeros e mostra o pedido e o lote correspondentes', async ({ page }) => {
  const state = await install(page);
  await page.goto('consulta-pedidos');
  await page.getByRole('combobox', { name: 'Consultar por' }).selectOption('load');
  await page.getByLabel('Número ou código', { exact: true }).fill('0042614');
  await page.getByRole('button', { name: 'Consultar', exact: true }).click();
  const results = page.getByRole('region', { name: 'Resultados da busca' });
  await expect(results.getByRole('button', { name: /Carga 0042614 Pedido 2048 · Lote 16001/ })).toBeVisible();
  expect(state.writes).toEqual([]);
});

test('abre a carga consolidada no mesmo detalhe e volta aos cartões dos pedidos', async ({ page }) => {
  const state = await install(page, { consolidated: true });
  await page.goto('consulta-pedidos?searchMode=load&searchText=0042614');
  const results = page.getByRole('region', { name: 'Resultados da busca' });
  await expect(results.getByRole('button', { name: /Carga 0042614 Pedido 2048/ })).toBeVisible();
  await expect(results.getByRole('button', { name: /Carga 0042614 Pedido 2049/ })).toBeVisible();
  await results.getByRole('button', { name: 'Selecionar todos os pedidos da carga 0042614' }).click();
  await expect(page).toHaveURL(/kind=load&id=0042614/);
  await expect(page.getByRole('heading', { name: 'Carga 0042614' })).toBeVisible();
  await expect(page.getByText('2 pedidos vinculados', { exact: true })).toBeVisible();
  const pieces = page.getByRole('region', { name: 'Relação de peças' });
  await expect(pieces.getByText('2048', { exact: true })).toBeVisible();
  await expect(pieces.getByText('2049', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Baixar PDF', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Ver pedidos da carga' }).click();
  await expect(results.getByRole('button', { name: /Carga 0042614 Pedido 2049/ })).toBeVisible();
  expect(state.writes).toEqual([]);
});
