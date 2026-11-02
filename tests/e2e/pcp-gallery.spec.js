import {test,expect} from 'playwright/test';
import {pcpFixture,choosePcpSector,LSM,CS,pcpTsv} from './pcp-fixture';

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
 test(`PCP galeria ${width}: importador, histórico e setor`,async({page})=>{
  await page.setViewportSize({width,height:1000});const state=await setup(page);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('pcp');
  const nav=page.getByRole('navigation',{name:'Seções do PCP'});
  await expect(nav.getByRole('button')).toHaveCount(2);
  await expect(page.getByRole('button',{name:'Selecionar arquivos',exact:true})).toBeVisible();
  await screenshot(page,`after-import-${width}`);
  await page.locator('input[type=file][accept^=".xlsx"]').setInputFiles([1,2].map(i=>({name:`Plano_DEMO_${i}.tsv`,mimeType:'text/tab-separated-values',buffer:Buffer.from(pcpTsv(i))})));
  await expect(page.getByRole('button',{name:'Importar 2 Arquivo(s) (2 Peças) para Produção',exact:true})).toBeEnabled();
  await expect(page.getByText(/2 arquivo\(s\) selecionado\(s\).*2 peças aptas/)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  await screenshot(page,`after-preview-${width}`);
  await page.getByRole('button',{name:'Abrir Histórico',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Histórico de importações',exact:true})).toBeVisible();
  await screenshot(page,`after-history-${width}`);
  await expect(page.getByRole('button',{name:/Planejar/})).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Baixar original Plano_DEMO_423649/})).toBeVisible();
  await expect(page.getByRole('link',{name:'Consultar lote DEMO-423649',exact:true})).toBeVisible();
  await choosePcpSector(page,CS);
  await nav.getByRole('button',{name:/Histórico/}).click();
  await expect(page.getByRole('link',{name:'Consultar lote DEMO-CS',exact:true})).toBeVisible();
  await expect(page.getByRole('link',{name:'Consultar lote DEMO-423649',exact:true})).toHaveCount(0);
  await page.locator('.lf-pcp-history-utility').getByRole('button',{name:'Importar arquivos',exact:true}).click();
  await expect(page.getByRole('button',{name:'Selecionar arquivos',exact:true})).toBeVisible();
  await page.goto('pcp/historico');
  await expect(page.getByRole('heading',{name:'Histórico de importações',exact:true})).toBeVisible();
  await page.locator('.lf-pcp-history-utility').getByRole('button',{name:'Importar arquivos',exact:true}).click();
  await expect(page).toHaveURL(/\/pcp\/historico\?tab=import$/);
  await expect(page.getByRole('button',{name:'Selecionar arquivos',exact:true})).toBeVisible();
  await expect(page.locator('input[type=file][accept^=".xlsx"]')).toBeAttached();
  expect(state.mutations).toEqual([]);
  expect(state.requests.some(r=>r.path.endsWith('/get_pcp_v3_context'))).toBe(false);
  expect(errors).toEqual([]);
 });
}
test('PCP galeria: links de seções ocultas abrem o importador sem carregar planejamento',async({page})=>{
 const state=await setup(page);
 for(const tab of ['planning','orders','logs','backup','settings']){
  await page.goto(`pcp?tab=${tab}&importId=11111111-1111-4111-8111-111111111111`);
  await expect(page.getByRole('button',{name:'Selecionar arquivos',exact:true})).toBeVisible();
  await expect(page).not.toHaveURL(/tab=|importId=/);
  await expect(page.getByRole('navigation',{name:'Seções do PCP'}).getByRole('button')).toHaveCount(2);
 }
 expect(state.mutations).toEqual([]);
 expect(state.requests.some(r=>/get_pcp_v3_|pcp_plan_audit/.test(r.path))).toBe(false);
});
