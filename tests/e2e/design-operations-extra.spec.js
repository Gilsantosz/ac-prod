import { test, expect } from 'playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { operationDesignFixture } from './design-operations-fixture';
import { choosePcpSector, LSM, PCP_BATCH } from './pcp-fixture';
const phase=process.env.LEOFLOW_DESIGN_PHASE||'after';
const directory=`${process.cwd()}/docs/design-revision/evidence/operations-extra/${phase}`;
test.use({serviceWorkers:'block'});
for (const config of [{width:1440,height:1000,theme:'light'},{width:390,height:844,theme:'dark'}]) {
 test(`identidade e operação ${config.width} ${config.theme}`,async({page,baseURL})=>{
  test.setTimeout(180000);page.setDefaultTimeout(12000);await mkdir(directory,{recursive:true});await page.setViewportSize(config);
  await page.addInitScript(theme=>localStorage.setItem('theme',theme),config.theme);
  const errors=[],states=[];page.on('pageerror',e=>errors.push(e.message));
  const shot=async key=>{await page.waitForTimeout(400);expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(config.width+1);const filename=`${key}-${config.width}-${config.theme}.png`;await page.screenshot({path:`${directory}/${filename}`,fullPage:true});states.push({key,filename,phase});};
  await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(baseURL).origin?route.continue():route.abort());
  await page.goto('login');await expect(page.getByRole('button',{name:/Entrar no Leo Flow/i})).toBeVisible();await shot('login');
  await page.unroute('**/*');
  const state=await operationDesignFixture(page,baseURL,config.theme,{selectSector:false});
  await expect(page.getByRole('heading',{name:'Escolha o setor de trabalho'})).toBeVisible();await shot('sector-selection');
  await choosePcpSector(page,LSM);
  await page.route('**/rest/v1/rpc/**',async route=>{
   const name=new URL(route.request().url()).pathname.split('/').pop();
   const json=data=>route.fulfill({contentType:'application/json',body:JSON.stringify(data)});
   if(['operator_login_v2','replacement_operator_login_v2'].includes(name))return json({success:true,scope:name.startsWith('replacement')?'replacement':'production',session_id:'design-session',session_token:'synthetic-design-token',expires_at:new Date(Date.now()+3600000).toISOString(),operator:{id:'design-operator',name:'Operador demonstrativo',login_name:'design',registration_masked:'***01',shift:'1º Turno',primary_cell_id:'10000000-0000-4000-8000-000000000001',primary_machine_id:'design-machine',cells:[{id:'10000000-0000-4000-8000-000000000001',name:'Corte',is_primary:true}],machines:[{id:'design-machine',name:'Nanxing',cell_id:'10000000-0000-4000-8000-000000000001',cell_name:'Corte',is_primary:true}]}});
   if(['logout_operator_session','heartbeat_operator_session','set_operator_session_context'].includes(name))return json({success:true,cell_name:'Corte',machine_name:'Nanxing',expires_at:new Date(Date.now()+3600000).toISOString()});
   if(name==='get_replacement_station_queue_v4')return json({success:true,available:[{replacement_order_id:'design-replacement',replacement_code:'REP-0001',piece_name:'Painel Tamburato',barcode:'R12345670',current_step:'Corte',status:'in_production',general_lot_code:'16001',order_number:'2048',traceability_code:'R12345670',completed_steps:[],route_steps:['Corte','Bordo','Furação'],length:1250,width:600,thickness:36}],awaiting_release:[],on_way:[],completed:[],summary:{available:1,awaiting_release:0,on_way:0,completed:0}});
   if(name==='get_replacement_order_context')return json({order:{id:'design-replacement',replacement_code:'REP-0001',original_piece_id:'design-original',replacement_piece_id:'design-substitute',status:'in_production',reason:'Avaria na borda',general_lot_code:'16001',order_number:'2048'},original_piece:{id:'design-original',piece_name:'Painel Tamburato',traceability_code:'12345670',general_lot_code:'16001',order_number:'2048',length:1250,width:600,thickness:36,material:'MDF36',color:'Carvalho',route_steps:['Corte','Bordo','Furação']},replacement_piece:{id:'design-substitute',piece_name:'Painel Tamburato',traceability_code:'R12345670',general_lot_code:'16001',order_number:'2048',length:1250,width:600,thickness:36,material:'MDF36',color:'Carvalho',route_steps:['Corte','Bordo','Furação'],completed_steps:[]},route_steps:['Corte','Bordo','Furação']});
   return route.fallback();
  });
  const identify=async label=>{await page.getByLabel('Nome/Login do operador').fill('design');await page.getByLabel('Matrícula',{exact:true}).fill('1001');await page.getByRole('button',{name:label,exact:true}).click();};
  await page.goto('entrada');await identify('Entrar na Produção');await expect(page.getByRole('heading',{name:'Apontamento MES',exact:true})).toBeVisible();await shot('mes-entry-active');await page.getByRole('tab',{name:'Manual Rápido',exact:true}).click();await shot('mes-entry-quick');await page.getByRole('tab',{name:'Manual Completo',exact:true}).click();await shot('mes-entry-complete');
  await page.evaluate(()=>Object.keys(sessionStorage).filter(key=>key.includes('acprod_operator_session')).forEach(key=>sessionStorage.removeItem(key)));await page.goto('coleta');await identify('Entrar na Produção');await expect(page.getByRole('heading',{name:'Leitura de etiquetas',exact:true})).toBeVisible();await shot('collection-active');
  await page.getByRole('button',{name:/Modo Foco|Tela cheia/i}).first().click();await expect(page.getByTestId('collection-fullscreen-kiosk')).toBeVisible();await shot('collection-focus');await page.keyboard.press('Escape');
  await page.evaluate(()=>Object.keys(sessionStorage).filter(key=>key.includes('acprod_operator_session')).forEach(key=>sessionStorage.removeItem(key)));await page.goto('reposicao/posto');await identify('Entrar no Posto de Reposição');await expect(page.getByRole('heading',{name:'Posto de Reposição — Corte',exact:true})).toBeVisible();if(config.width>=1024){await expect(page.getByRole('region',{name:'Detalhes da peça de reposição'})).toBeVisible();await shot('replacement-station-active');}
  else{await page.getByRole('complementary',{name:'Selecionar peça da fila'}).getByRole('button').first().click();const detail=page.getByRole('dialog',{name:'Detalhes da peça'});await expect(detail).toBeVisible();await expect(detail.getByRole('region',{name:'Dados da reposição'})).toBeVisible();await shot('replacement-station-active');await detail.getByRole('button',{name:'Fechar detalhes'}).click();await expect(detail).toBeHidden();}
  await page.goto(`consulta-pedidos?kind=general_lot&id=${PCP_BATCH}`);await page.getByRole('button',{name:'Conciliar faltantes por CSV',exact:true}).click();
  await page.getByLabel('CSV de peças ainda não embaladas',{exact:true}).setInputFiles({name:'faltantes_16001.csv',mimeType:'text/csv',buffer:Buffer.from('Rastreabilidade;Lote;Pedido;Quantidade;Descricao;Cliente;Material;Comprimento;Largura;Espessura\n12345670;16001;2048;2;Painel Tamburato;Cliente sintetico;MDF36;1250;600;36\n')});
  const mappingStep=phase==='before'?page.getByText(/^2 · Conferir colunas do arquivo/):page.getByRole('heading',{name:/Reconhecimento e mapeamento de colunas$/});
  await expect(mappingStep).toBeVisible();
  if(phase!=='before')await expect(mappingStep.locator('.csv-reference-step-number')).toHaveText('2');
  await expect(page.getByLabel('Coluna: Quantidade',{exact:true})).toBeEnabled();
  await expect(page.getByLabel('Coluna: Quantidade',{exact:true})).toHaveValue('3');
  await shot('missing-csv-modal');await page.keyboard.press('Escape');
  if(config.width===1440&&phase==='after') {await page.setViewportSize({width:1100,height:900});await page.goto('rastreabilidade?tab=search&q=PROG_A');await page.getByRole('complementary',{name:'Navegação principal'}).hover();await expect(page.getByRole('complementary',{name:'Navegação principal'})).toHaveCSS('width','296px');await page.waitForTimeout(300);const box=await page.locator('.lf-kanban-search-toolbar').boundingBox();expect(box.x+box.width).toBeLessThanOrEqual(1101);await page.screenshot({path:`${directory}/kanban-search-1100-expanded.png`,fullPage:true});states.push({key:'kanban-search-1100-expanded',filename:'kanban-search-1100-expanded.png',phase});}
  expect(errors).toEqual([]);expect(state.businessWrites).toEqual([]);
  await writeFile(`${directory}/results-${config.width}-${config.theme}.json`,JSON.stringify({passed:true,synthetic_backend:true,business_writes:0,states},null,2));
 });
}
