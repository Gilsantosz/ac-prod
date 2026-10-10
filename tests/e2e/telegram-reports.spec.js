import { expect, test } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM, CS } from './pcp-fixture.js';

async function setup(page, {ready=false,longReport=false,chart=false,interactive=false}={}) {
  const state = await pcpFixture(page);
  state.telegramActions = [];
  state.telegramSchedules = [{ id:'schedule-fixture',name:'Resumo LSM',enabled:false,channel:'telegram',telegram_destination_id:'dest-fixture',time_local:'07:00:00',frequency:'daily',period_mode:'previous_day',shift_filter:['1º Turno'],cell_filter:[],next_run_at:'2026-10-09T10:00:00Z' }];
  await page.route('**/functions/v1/telegram-reports', async route => {
    const request = route.request(), body = request.postDataJSON();
    const sector = request.headers()['x-client-info']?.slice(19);
    state.telegramActions.push({ ...body, sector });
    let result = { success:true };
    if(body.action==='state') result={ success:true,sector:{id:sector,name:sector===LSM?'LSM':'CS'},configured:ready,tokenVersion:1,capacityConfirmed:ready,canConfigureBot:true,recipients:[{id:'member-fixture',name:'Gestor de teste',email:'synthetic@example.invalid',report_delivery_enabled:true,managed_cells:['Corte LSM']}],groups:[{id:'group-fixture',name:'Distribuição LeoFlow',active:true}],destinations:sector===LSM?[{id:'dest-fixture',name:'Grupo LSM',chat_id:'-100123',active:ready,verified_at:ready?'2026-10-08T00:00:00Z':null,tested_at:ready?'2026-10-08T00:00:00Z':null,token_version:1}]:[],schedules:sector===LSM?state.telegramSchedules:[],runs:[] };
    if(body.action==='create_link') result={success:true,url:'https://t.me/synthetic_bot?start=synthetic',expiresAt:'2026-10-11T00:00:00Z'};
    if(body.action==='save_schedule') state.telegramSchedules.push({ ...body.schedule,id:'new-fixture',enabled:false });
    if(body.action==='preview' || body.action==='history') result={success:true,run:{id:'run-fixture',status:'preview',report_snapshot:{revision:1,productiveDate:'2026-10-08',sector:{id:sector,name:'LSM'},filters:{cells:[],shifts:['1º Turno']},period:{from:'2026-10-08',to:'2026-10-08'},generatedAt:'2026-10-08T14:00:00Z',timezone:'America/Sao_Paulo',coverage:{complete:true},charts:chart?[{pngBase64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9FkAAAAASUVORK5CYII=',width:1,height:1,alt:'Produção e meta por célula, LSM, 2026-10-08',caption:'Produção × meta · LSM'}]:[]}},deliveries:[{destination_snapshot:{id:'dest-fixture',name:'Grupo LSM',chat_id:'-100123'},telegram_parts:[{index:0,text:longReport?'Relatório congelado de teste · 70 peças\nhttps://leoflow.net/resumo-diario?cell='+('Celula%20autorizada%20').repeat(65):'Relatório congelado de teste · 70 peças',state:'pending'},...(chart?[{index:1,kind:'photo',chartIndex:0,caption:'Produção × meta · LSM',state:'pending'}]:[])]}]};
    if(interactive && result.run) {
      const corte={id:'corte-fixture',cell:'Corte LSM',metric_unit:'pieces',unitLabel:'peças',target:150,realized:136,entries:1,efficiencyTarget:136/150*100,differenceTarget:-14};
      const bordo={id:'bordo-fixture',cell:'Bordo LSM',metric_unit:'meters',unitLabel:'metros',target:10,realized:12,entries:1,efficiencyTarget:120,differenceTarget:2};
      result.run.report_snapshot.summary={byCell:[corte,bordo],totalsByUnit:[corte,bordo],total:{},matrixByCell:[],byShift:[],shifts:['1º Turno']};
    }
    await route.fulfill({ contentType:'application/json',body:JSON.stringify(result) });
  });
  await choosePcpSector(page,LSM);
  return state;
}
async function telegramTab(page) {
  await page.goto('envio-relatorios');
  await page.getByRole('tab',{name:'Agendamentos',exact:true}).click();
  await page.getByRole('combobox',{name:'Canal de entrega'}).click();
  await page.getByRole('option',{name:'Telegram',exact:true}).click();
  await expect(page.getByRole('heading',{name:/Telegram · LSM/})).toBeVisible();
}
test('configured screens keep schedules paused and show the chosen group before sending', async({page})=>{
  const state=await setup(page); await telegramTab(page);
  await expect(page.getByText('Bot não configurado',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Prévia',exact:true}).click();
  await expect(page.getByText('Destinatários: Grupo LSM · Primeiro destino: Grupo LSM · -100123',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Enviar para Grupo LSM'})).toBeDisabled();
  expect(state.telegramActions.some(a=>a.action==='send')).toBe(false);
  await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();
  await page.getByRole('button',{name:'Novo agendamento Telegram'}).click();
  await page.getByLabel('Nome do agendamento Telegram').fill('Resumo sintético novo');
  await page.getByLabel('Destino do relatório Telegram').selectOption('dest-fixture');
  await page.getByRole('button',{name:'Salvar pausado'}).click();
  await expect(page.getByRole('heading',{name:'Resumo sintético novo'})).toBeVisible();
  expect(state.telegramActions.find(a=>a.action==='save_schedule').schedule.time_local).toBe('07:00');
  expect(state.telegramActions.filter(a=>a.action==='send')).toHaveLength(0);
});

for(const width of [390,1280]) test(`branded saved dashboard responds to filters at ${width}px`,async({page})=>{
 await setup(page,{interactive:true});await page.setViewportSize({width,height:844});
 await page.goto(`resumo-diario?sector=${LSM}&report=run-fixture&date=2026-10-08`);
 const dashboard=page.getByRole('region',{name:'Painel interativo de produção e metas'});
 await expect(dashboard.getByRole('img',{name:'Leo Madeiras',exact:true})).toBeVisible();
 await expect(dashboard.locator('[data-dashboard-metric="Produzido no painel"]')).toHaveText('136');
 await dashboard.getByLabel('Unidade do painel').selectOption('meters');
 await expect(dashboard.locator('[data-dashboard-metric="Produzido no painel"]')).toHaveText('12');
 await expect(dashboard.locator('[data-dashboard-metric="Atingimento no painel"]')).toHaveText('120%');
 await dashboard.getByRole('button',{name:'Detalhes de Bordo LSM em metros'}).click();
 await expect(dashboard.getByRole('region',{name:'Detalhamento de Bordo LSM'})).toBeVisible();
 await dashboard.getByLabel('Exibir comparativos').selectOption('below');
 await expect(dashboard.getByText('Nenhuma célula corresponde a este filtro.')).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2)).toBe(true);
 const href=await page.getByRole('link',{name:'Ver dados atualizados deste período'}).getAttribute('href');
 expect(href).toContain('date=2026-10-08');expect(href).toContain(`sector=${LSM}`);expect(href).not.toContain('report=');
 await dashboard.getByLabel('Exibir comparativos').selectOption('all');
 await dashboard.scrollIntoViewIfNeeded();await page.screenshot({path:`tmp/branded-report-dashboard-${width}.png`,fullPage:true});
 await page.getByRole('link',{name:'Ver dados atualizados deste período'}).click();
 await expect(page.getByLabel('Data do resumo')).toHaveValue('2026-10-08');
 await expect(page.getByLabel('Ano do resumo')).toHaveText('Visualização diária');
 expect(new URL(page.url()).searchParams.has('report')).toBe(false);
});
test('sector change removes the draft and data from the previous workspace', async({page})=>{
  await setup(page); await telegramTab(page);
  await page.getByRole('button',{name:'Novo agendamento Telegram'}).click();
  await page.getByLabel('Nome do agendamento Telegram').fill('Rascunho do LSM');
  await choosePcpSector(page,CS);
  await page.getByRole('tab',{name:'Agendamentos',exact:true}).click();
  const selector=page.getByRole('combobox',{name:'Canal de entrega'});
  if(await selector.textContent()!=='Telegram') { await selector.click(); await page.getByRole('option',{name:'Telegram',exact:true}).click(); }
  await expect(page.getByRole('heading',{name:/Telegram · CS/})).toBeVisible();
  await expect(page.getByText('Grupo LSM',{exact:true})).toHaveCount(0);
  await expect(page.getByLabel('Nome do agendamento Telegram')).toHaveCount(0);
});
test('light and dark mobile views retain readable controls without horizontal overflow', async({page})=>{
  await setup(page); await telegramTab(page);
  await page.setViewportSize({width:390,height:844});
  for(const dark of [false,true]) {
    if (await page.evaluate(() => document.documentElement.classList.contains('dark')) !== dark) {
      await page.getByRole('button', { name: 'Alternar tema', exact: true }).click();
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(dark);
    await expect(page.getByRole('button',{name:'Novo agendamento Telegram'})).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2)).toBe(true);
    await page.getByRole('heading',{name:/Telegram · LSM/}).scrollIntoViewIfNeeded();
    await page.screenshot({path:`tmp/telegram-mobile-${dark?'dark':'light'}.png`,fullPage:true});
  }
});
test('saved report links use the frozen content and require the matching sector', async({page})=>{
  const state=await setup(page);
  await page.goto(`resumo-diario?sector=${LSM}&report=run-fixture&date=2026-10-08`);
  await expect(page.getByRole('heading',{name:'Resumo Diário · relatório salvo'})).toBeVisible();
  await expect(page.getByText('Relatório congelado de teste · 70 peças',{exact:true})).toBeVisible();
  const historyCount=state.telegramActions.filter(a=>a.action==='history').length;
  await page.goto(`resumo-diario?sector=${CS}&report=run-fixture`);
  await expect(page.getByText(/Este relatório pertence a outro setor/)).toBeVisible();
  expect(state.telegramActions.filter(a=>a.action==='history')).toHaveLength(historyCount);
});

test('administrative center saves contact and internal distribution instead of a shared Telegram group',async({page})=>{
 const state=await setup(page);await telegramTab(page);
 await page.getByLabel('Destinatário para contato').selectOption('member-fixture');
 await page.getByLabel('Telefone internacional').fill('+5511999999999');
 await page.getByRole('button',{name:'Salvar contato',exact:true}).click();
 await expect.poll(()=>state.telegramActions.filter(a=>a.action==='save_contact').length).toBe(1);
 expect(state.telegramActions.find(a=>a.action==='save_contact')).toMatchObject({profileId:'member-fixture',phone:'+5511999999999',enabled:true});
 await page.getByRole('button',{name:'Novo agendamento Telegram'}).click();
 await page.getByLabel('Nome do agendamento Telegram').fill('Distribuição individual');
 await page.getByLabel('Gestor de teste · Vínculo ou teste pendente').check();
 await page.getByLabel('Distribuição LeoFlow',{exact:true}).check();
 await page.getByRole('button',{name:'Salvar pausado'}).click();
 await expect.poll(()=>state.telegramActions.filter(a=>a.action==='save_schedule').length).toBe(1);
 expect(state.telegramActions.find(a=>a.action==='save_schedule').schedule).toMatchObject({telegram_destination_id:'',recipient_profile_ids:['member-fixture'],recipient_group_ids:['group-fixture']});
 await page.goto('usuarios');
 await expect(page.getByRole('tab',{name:'Contas',exact:true})).toBeVisible();
 await expect(page.getByRole('tab',{name:'Agendamentos',exact:true})).toHaveCount(0);
});

for(const width of [390,1280]) test(`long report and chart preview remains inside ${width}px viewport and sends once`,async({page})=>{
 const state=await setup(page,{ready:true,longReport:true,chart:true});await telegramTab(page);
 await page.setViewportSize({width,height:844});
 await page.getByRole('button',{name:'Prévia',exact:true}).click();
 const dialog=page.getByRole('dialog'),send=dialog.getByRole('button',{name:'Enviar para Grupo LSM'});
 await expect(dialog.getByRole('img',{name:'Produção e meta por célula, LSM, 2026-10-08'})).toBeVisible();
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+2)).toBe(true);
 await send.scrollIntoViewIfNeeded();const box=await send.boundingBox();
 expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(width);
 await expect(send).toBeEnabled();await send.click();
 await expect.poll(()=>state.telegramActions.filter(a=>a.action==='send').length).toBe(1);
 expect(state.telegramActions.find(a=>a.action==='send').confirmed).toBe(true);
});
