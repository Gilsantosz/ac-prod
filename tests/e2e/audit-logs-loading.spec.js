import {test,expect} from 'playwright/test';
import {pcpFixture,choosePcpSector,LSM} from './pcp-fixture';
test.use({serviceWorkers:'block'});
for(const width of [1280,390])test(`logs ${width}: falha visível, recuperação, páginas e detalhes sob demanda`,async({page})=>{
 await page.setViewportSize({width,height:844});await page.routeWebSocket('**supabase.co**',socket=>socket.close());
 await pcpFixture(page);await choosePcpSector(page,LSM);
 const state={fail:true,reads:[],details:0};
 await page.route('**/rest/v1/system_audit_logs?*',async route=>{
  const req=route.request(),url=new URL(req.url()),select=url.searchParams.get('select');state.reads.push(url.toString());
  const reply=(body,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  if(state.fail)return reply({message:'Synthetic unavailable',code:'57014'},503);
  if(select.includes('metadata')){state.details++;return reply({id:'00000000-0000-4000-8000-000000000001',metadata:{test:'Detalhe sintético da operação'}});}
  const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||51);
  return reply(Array.from({length:75},(_,n)=>({id:`00000000-0000-4000-8000-${String(n+1).padStart(12,'0')}`,created_at:'2026-10-25T12:00:00Z',user_name:`Auditoria ${n+1}`,action:'lot_update',entity:'Lote',success:true})).slice(offset,offset+limit));
 });
 await page.goto('logs-sistema');await expect(page.getByRole('alert')).toContainText('Não foi possível carregar os logs');
 await expect(page.getByText('Nenhum log encontrado',{exact:true})).toHaveCount(0);
 state.fail=false;await page.getByRole('button',{name:'Tentar carregar logs novamente'}).click();
 await expect(page.getByText('Auditoria 1',{exact:true})).toBeVisible();expect(state.details).toBe(0);
 await page.getByText('Auditoria 1',{exact:true}).click();
 await page.getByText('Dados da operação',{exact:true}).click();
 await expect(page.getByText(/Detalhe sintético da operação/)).toBeVisible();expect(state.details).toBe(1);
 await page.getByRole('button',{name:'Próxima',exact:true}).click();await expect(page.getByText('Auditoria 11',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Página 6',exact:true}).click();await expect(page.getByText('Auditoria 51',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Página 8',exact:true}).click();await expect(page.getByText('Auditoria 75',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Próxima',exact:true})).toBeDisabled();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 if(process.env.LEOFLOW_FIX_OUTPUT)await page.screenshot({path:`${process.env.LEOFLOW_FIX_OUTPUT}/logs-sistema-${width}.png`,fullPage:true});
});
test('integridade distingue coleta de CSV e permite retirar o período e paginar',async({page})=>{
 await pcpFixture(page);await choosePcpSector(page,LSM);let fail=true;const reads=[];
 await page.route('**/rest/v1/production_collection_events?*',route=>{
  const url=new URL(route.request().url());reads.push(url);
  if(fail)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'57014',message:'Synthetic failed read'})});
  return route.fulfill({contentType:'application/json',body:'[]'});
 });
 await page.goto('logs-integridade');await expect(page.getByRole('alert')).toContainText('Não foi possível carregar os logs');
 await expect(page.getByRole('link',{name:'Consultar histórico dos lotes'})).toBeVisible();
 fail=false;await page.getByRole('button',{name:'Tentar carregar leituras novamente'}).click();
 await page.getByRole('button',{name:'Ver últimos registros disponíveis'}).click();
 await expect.poll(()=>reads.at(-1).searchParams.getAll('date')).toEqual([]);
 await expect(page.getByRole('button',{name:'Próximas leituras'})).toBeDisabled();
});

