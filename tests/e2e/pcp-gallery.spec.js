import {test,expect} from 'playwright/test';
import {pcpFixture,choosePcpSector,LSM,CS,PCP_MACHINE,pcpTsv} from './pcp-fixture';

test.use({serviceWorkers:'block'});
test.setTimeout(60000);
const shots=process.env.PCP_GALLERY_SCREENSHOTS;
async function screenshot(page,name){if(shots){await page.evaluate(()=>{for(const el of document.querySelectorAll('*'))if(el.scrollTop)el.scrollTop=0;window.scrollTo(0,0);});await page.waitForTimeout(300);await page.screenshot({path:`${shots}/${name}.png`,fullPage:true,style:'[data-sonner-toaster]{visibility:hidden!important}'});}}
async function setup(page){
 await page.route('**/*',route=>{const host=new URL(route.request().url()).hostname;return ['127.0.0.1','localhost','leoflow.net','uozuzdfvnufsjsonswag.supabase.co'].includes(host)?route.continue():route.abort();});
 await page.routeWebSocket('**supabase.co**',socket=>socket.close());
 const state=await pcpFixture(page);await choosePcpSector(page,LSM);return state;
}
for(const width of [1600,390]){
 test(`PCP galeria ${width}: importador, fila persistente, revisões e setor`,async({page})=>{
  await page.setViewportSize({width,height:1000});const state=await setup(page);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('pcp');
  const nav=page.getByRole('navigation',{name:'Seções do PCP'});
  await expect(nav.getByRole('button')).toHaveCount(7);
  await expect(page.getByRole('button',{name:'Selecionar arquivos',exact:true})).toBeVisible();
  await screenshot(page,`after-import-${width}`);
  await page.locator('input[type=file][accept^=".xlsx"]').setInputFiles([1,2].map(i=>({name:`Plano_DEMO_${i}.tsv`,mimeType:'text/tab-separated-values',buffer:Buffer.from(pcpTsv(i))})));
  await expect(page.getByText('Arquivos Lidos',{exact:true})).toBeVisible();
  await expect(page.getByText('Peças Aptas Totais',{exact:true})).toBeVisible();
  await expect(page.getByText('Marcenaria Manual',{exact:true})).toBeVisible();
  await expect(page.getByText('Erros Detectados',{exact:true})).toBeVisible();
  await expect(page.getByText('Lotes Gerais',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await screenshot(page,`after-preview-${width}`);
  await page.getByRole('button',{name:'Abrir Histórico',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Histórico de importações',exact:true})).toBeVisible();
  await screenshot(page,`after-history-${width}`);
  await page.getByRole('button',{name:'Planejar',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Programação PCP — novo plano',exact:true})).toBeVisible();
  await page.getByLabel('Máquina / posto',{exact:true}).selectOption(PCP_MACHINE);
  await page.getByLabel('Quantidade para DEMO-26001',{exact:true}).fill('3');
  await page.getByRole('button',{name:'Programar DEMO-26001',exact:true}).click();
  await page.getByLabel('Quantidade para DEMO-26002',{exact:true}).fill('3');
  await page.getByRole('button',{name:'Programar DEMO-26002',exact:true}).click();
  await expect(page.getByText('6 / 8 peças',{exact:true})).toBeVisible();
  await page.getByLabel('Prioridade de DEMO-26001',{exact:true}).fill('1');
  await screenshot(page,`after-queue-${width}`);
  await page.getByRole('button',{name:'Salvar rascunho',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Programação PCP — R1',exact:true})).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Carga de DEMO-26001',{exact:true})).toHaveValue('3');
  await expect(page.getByRole('button',{name:'Publicar R1',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'Validar revisão',exact:true}).click();
  await page.getByRole('button',{name:'Publicar R1',exact:true}).click();
  await page.getByRole('button',{name:'Criar nova revisão',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Programação PCP — R2',exact:true})).toBeVisible();
  await expect(page.getByText(/Revisão vigente: R1/)).toBeVisible();
  await page.getByLabel('Carga de DEMO-26001',{exact:true}).fill('2');
  await page.getByRole('button',{name:'Salvar rascunho',exact:true}).click();
  await page.getByRole('button',{name:'Ver revisões',exact:true}).click();
  await expect(page.getByText('Vigente',{exact:true})).toBeVisible();
  await screenshot(page,`after-revisions-${width}`);
  await page.getByRole('button',{name:'Abrir R1',exact:true}).click();
  await expect(page.getByRole('button',{name:'Criar nova revisão',exact:true})).toBeVisible();
  const href=await page.getByRole('link',{name:'Abrir acompanhamento do lote',exact:true}).getAttribute('href');
  expect(new URL(href,'http://example.test').searchParams.get('generalLot')).toBe('DEMO-423649');
  expect(new URL(href,'http://example.test').searchParams.get('sector')).toBe(LSM);
  for(const theme of ['light','dark']){
   await page.evaluate(t=>document.documentElement.classList.toggle('dark',t==='dark'),theme);
   expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   await screenshot(page,`after-planning-${theme}-${width}`);
  }
  await nav.getByRole('button',{name:/Logs do PCP/}).click();
  await expect(page.getByText('4 eventos · página 1',{exact:true})).toBeVisible();
  await screenshot(page,`after-logs-${width}`);
  await page.getByRole('button',{name:'Consultar revisão',exact:true}).first().click();
  await expect(page.getByRole('heading',{name:'Programação PCP — R2',exact:true})).toBeVisible();
  await choosePcpSector(page,CS);
  await nav.getByRole('button',{name:/Planejamento/}).click();
  await expect(page.getByText('Plano_DEMO_CS.txt',{exact:true})).toBeVisible();
  await expect(page.getByText('Plano_DEMO_423649.txt',{exact:true})).toHaveCount(0);
  expect(state.mutations.every(m=>m.p_sector_id===LSM)).toBe(true);
  expect(state.mutations.map(m=>m.p_action)).toEqual(['save','publish','fork','save']);
  expect(errors).toEqual([]);
 });
}
test('PCP galeria: falha de leitura não aparece como vazio e permite tentar novamente',async({page})=>{
 const state=await setup(page);state.failOrders=true;
 await page.goto('pcp?tab=planning&importId=11111111-1111-4111-8111-111111111111');
 await expect(page.getByRole('alert').filter({hasText:'Falha sintética de leitura'})).toBeVisible({timeout:15000});
 await expect(page.getByText('Nenhuma operação elegível para os filtros nesta origem.',{exact:true})).toHaveCount(0);
 state.failOrders=false;await page.getByRole('button',{name:'Tentar novamente',exact:true}).click();
 await expect(page.getByRole('button',{name:'Programar DEMO-26001',exact:true})).toBeVisible();
});
