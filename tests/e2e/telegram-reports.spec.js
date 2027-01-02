import { expect, test } from 'playwright/test';
import { pcpFixture, choosePcpSector, LSM, CS } from './pcp-fixture.js';

async function setup(page, {ready=false,longReport=false,chart=false,interactive=false}={}) {
  const state = await pcpFixture(page);
  const inviteExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  state.telegramActions = [];
  state.whatsappConnected = false;
  state.whatsappActions = [];
  state.whatsappReports = [];
  state.whatsappSchedules = [];
  state.whatsappScheduleActions = [];
  await page.route('**/functions/v1/whatsapp-report-schedules', async route => {
    const request = route.request(), body = request.postDataJSON();
    const sector = request.headers()['x-client-info']?.slice(19);
    state.whatsappScheduleActions.push({ ...body, sector });
    let result = { success: true };
    if (body.action === 'state') result = { success: true, schedules: sector === LSM ? state.whatsappSchedules : [], runs: [] };
    if (body.action === 'save') {
      const schedule = { ...body.schedule, id: body.schedule.id || 'whatsapp-schedule-fixture', version: (body.schedule.version || 0) + 1, timezone: 'America/Sao_Paulo', nextRunAt: body.schedule.enabled ? '2030-11-17T10:15:00Z' : null };
      state.whatsappSchedules = state.whatsappSchedules.filter(item => item.id !== schedule.id).concat(schedule);
      result = { success: true, schedule };
    }
    if (body.action === 'toggle') {
      const schedule = { ...state.whatsappSchedules.find(item => item.id === body.id), version: body.version + 1, enabled: body.enabled, nextRunAt: body.enabled ? '2030-11-17T10:15:00Z' : null };
      state.whatsappSchedules = state.whatsappSchedules.map(item => item.id === schedule.id ? schedule : item);
      result = { success: true, schedule };
    }
    if (body.action === 'delete') state.whatsappSchedules = state.whatsappSchedules.filter(item => item.id !== body.id);
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(result) });
  });
  await page.route('https://leoflow-whatsapp-pilot.gilsantos-pereira.workers.dev/reports/**', async route => {
    const request = route.request(), action = new URL(request.url()).pathname.split('/').at(-1);
    const body = request.postDataJSON();
    state.whatsappActions.push({ action, ...body, sector: request.headers()['x-client-info']?.slice(19) });
    if ((action === 'state' && state.whatsappStateError) || (action === 'prepare' && state.whatsappPrepareError)) return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'REPORT_GATEWAY_UNAVAILABLE' }) });
    if (action === 'prepare' && state.whatsappEmptyProduction) return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ success: true, hasProduction: false, text: 'Nenhuma produção válida na data selecionada.' }) });
    const result = action === 'state' ? { success: true, state: state.whatsappConnected ? 'connected' : 'stopped', phoneSuffix: '0000', canConfigure: true, reports: state.whatsappReports }
      : action === 'prepare' ? { success: true, id: body.requestId, reportType: body.reportType || 'daily_production', includeGoals: body.includeGoals === true, text: body.reportType === 'production_goals' ? 'Produção e metas: Corte LSM · 620 chapas · Meta 800 · 77,5%' : 'Relatório autorizado para WhatsApp: 12 chapas' + (body.includeGoals === true ? '\nMetas por célula: Corte LSM · Meta 20 chapas · Atingimento 60%' : ''), hasProduction: true, state: 'preview', ...(body.reportType === 'production_goals' ? {previewSummary:{title:'Produção e metas por célula',rows:[{cell:'Corte LSM',metricUnit:'sheets',unitLabel:'chapas',produced:620,target:800,attainment:77.5}],totalsByUnit:[{metricUnit:'sheets',unitLabel:'chapas',produced:620,target:800,attainment:77.5}]}} : {}) }
      : { success: true, id: body.id, state: 'queued' };
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(result) });
  });
  state.reportExternalContacts=[];
  state.reportRemovedRecipients=[];
  state.reportPrivateDestinations=[];
  state.reportContacts=[{id:'member-fixture',name:'Gestor de teste',email:'synthetic@example.invalid',report_phone:'+5511999999999',report_delivery_enabled:true,managed_cells:['Corte LSM']},{id:'member-two',name:'Supervisora de teste',email:'synthetic-two@example.invalid',report_phone:'+5511888888888',report_delivery_enabled:true,managed_cells:['Corte LSM']}];
  state.reportGroups=[{id:'group-fixture',name:'Distribuição LeoFlow',active:true}];
  state.reportMembers=[{id:'membership-fixture',group_id:'group-fixture',profile_id:'member-fixture'}];
  await page.route('**/rest/v1/email_recipient_groups?*',route=>route.fulfill({contentType:'application/json',body:JSON.stringify(route.request().headers()['x-client-info']?.slice(19)===LSM?state.reportGroups:[])}));
  await page.route('**/rest/v1/email_recipient_group_members?*',route=>route.fulfill({status:state.failMembers?503:200,contentType:'application/json',body:JSON.stringify(state.failMembers?{message:'Falha sintética de leitura'}:state.reportMembers.filter(m=>new URL(route.request().url()).searchParams.get('group_id')?.includes(m.group_id)))}));
  state.telegramSchedules = [{ id:'schedule-fixture',name:'Resumo LSM',enabled:false,channel:'telegram',telegram_destination_id:'dest-fixture',time_local:'07:00:00',frequency:'daily',period_mode:'previous_day',shift_filter:['1º Turno'],cell_filter:[],next_run_at:'2026-10-09T10:00:00Z' }];
  await page.route('**/functions/v1/telegram-reports', async route => {
    const request = route.request(), body = request.postDataJSON();
    const sector = request.headers()['x-client-info']?.slice(19);
    state.telegramActions.push({ ...body, sector });
    let result = { success:true };
    if(body.action==='state') result={ success:true,sector:{id:sector,name:sector===LSM?'LSM':'CS'},configured:ready,tokenVersion:1,capacityConfirmed:ready,canConfigureBot:true,recipients:sector===LSM?state.reportContacts:[],contacts:sector===LSM?state.reportExternalContacts:[],removedRecipients:state.reportRemovedRecipients,groups:sector===LSM?state.reportGroups:[],destinations:sector===LSM?[{id:'dest-fixture',name:'Grupo LSM',chat_id:'-100123',active:ready,verified_at:ready?'2026-10-08T00:00:00Z':null,tested_at:ready?'2026-10-08T00:00:00Z':null,token_version:1},...state.reportPrivateDestinations]:[],schedules:sector===LSM?state.telegramSchedules:[],runs:[] };
    if(body.action==='create_link') result=state.failLink?{success:false,error:'TELEGRAM_TOKEN_NOT_CONFIGURED'}:{success:true,url:'https://t.me/synthetic_bot?start=synthetic',expiresAt:inviteExpiresAt};
    if(body.action==='test_recipient') Object.assign(state.reportPrivateDestinations.find(d=>d.id===body.id),{active:true,tested_at:'2026-10-11T00:00:00Z',verified_at:'2026-10-11T00:00:00Z'});
    if(body.action==='save_contact') {
      if(state.failContactSave) result={success:false,error:'REPORT_PHONE_INVALID'};
      else Object.assign(state.reportContacts.find(p=>p.id===body.profileId),{report_phone:body.phone,report_email:body.email,report_delivery_enabled:body.enabled});
    }
    if(body.action==='save_external_contact') {
      const contact={id:body.contactId || 'external-created',kind:'contact',name:body.name,report_phone:body.phone,report_email:body.email || null,managed_cells:body.cells,report_delivery_enabled:body.enabled};
      state.reportExternalContacts=state.reportExternalContacts.filter(c=>c.id!==contact.id).concat(contact);
      result={success:true,contact};
    }
    if(body.action==='save_group') {
      if(state.failGroupSave) result={success:false,error:'REPORT_CONFIGURATION_INVALID'};
      else {
        const group={id:body.id || 'created-group-fixture',name:body.name,description:body.description,active:true};
        state.reportGroups=state.reportGroups.filter(g=>g.id!==group.id).concat(group);
        state.reportMembers=state.reportMembers.filter(m=>m.group_id!==group.id).concat(body.members.map((m,i)=>({...m,id:`created-member-${i}`,group_id:group.id})));
        result={success:true,group};
      }
    }
    if(body.action==='save_schedule') {const existing=state.telegramSchedules.find(s=>s.id===body.id);if(existing){const enabled=existing.enabled;Object.assign(existing,body.schedule,{enabled});result={success:true,id:existing.id};}else{state.telegramSchedules.push({ ...body.schedule,id:'new-fixture',enabled:false });result={success:true,id:'new-fixture'};}}
    if(body.action==='preview_draft') {
      const lots=body.schedule.report_type==='lot_progress';
      result={success:true,productiveDate:'2026-10-08',requestedDate:'2026-10-09',example:!lots,charts:[],skipReason:null,parts:[{index:0,kind:'text',text:lots?'☄️ *Andamento dos lotes*\nLSM · posição de 09/10 às 10:00\n\n📦 *Lote 27001 · faltam 49*\n📋 Pedido 810001 · 🚚 Carga 920001: 49':'📊 *RELATÓRIO DE PRODUÇÃO*\nSetor: LSM\n▪️ *Peças embaladas*\n  2º Turno: 561 peças',...(lots?{button:'lots'}:{})}]};
    }
    if(body.action==='preview_message') result={success:true,text:'📊 RELATÓRIO DE PRODUÇÃO\nSupervisor: Gestor sintético\nCorte LSM: 12 chapas',hasProduction:true};
    if(body.action==='delete_contact') {
      const recipient=body.contactId?state.reportExternalContacts.find(c=>c.id===body.contactId):state.reportContacts.find(c=>c.id===body.profileId);
      state.reportRemovedRecipients.push(recipient);
      state.reportExternalContacts=state.reportExternalContacts.filter(c=>c.id!==body.contactId);state.reportContacts=state.reportContacts.filter(c=>c.id!==body.profileId);
    }
    if(body.action==='toggle_schedule') state.telegramSchedules.find(s=>s.id===body.scheduleId).enabled=body.enabled;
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
  await page.getByRole('tab',{name:'Envios',exact:true}).click();
  await page.getByRole('tab',{name:'Telegram',exact:true}).click();
  await expect(page.getByRole('heading',{name:/Telegram · LSM/})).toBeVisible();
}
for(const width of [390,1280])test(`manual preview respects the schedule scope at ${width}px`,async({page})=>{
 const state=await setup(page,{ready:true});
 Object.assign(state.telegramSchedules[0],{enabled:true,shift_filter:['2º Turno'],cell_filter:['Corte LSM']});
 await page.setViewportSize({width,height:844});
 const warnings=[];page.on('console',message=>{if(message.type()==='warning')warnings.push(message.text());});
 await page.goto(`resumo-diario?sector=${LSM}&date=2026-10-23`);
 await page.getByRole('button',{name:'Enviar pelo Telegram',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Enviar este Resumo Diário',exact:true});
 await expect(dialog.getByText(/Prévia da data selecionada · 2º Turno · Células: Corte LSM/)).toBeVisible();
 await page.screenshot({path:`tmp/telegram-preview-scope-${width}.png`});
 await dialog.getByRole('button',{name:'Prévia deste resumo'}).click();
 await expect(page.getByRole('dialog',{name:'Prévia do relatório',exact:true})).toBeVisible();
 expect(state.telegramActions.find(action=>action.action==='preview')).toMatchObject({date:'2026-10-23',shifts:['2º Turno'],cells:['Corte LSM']});
 expect(state.telegramActions.some(action=>['send','save_schedule','toggle_schedule'].includes(action.action))).toBe(false);
 expect(warnings.some(message=>message.includes('Missing `Description`'))).toBe(false);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
});
// Os tipos de relatório do WhatsApp são caixas de seleção (vários por envio).
const whatsappTypeLabels={daily_production:'Resumo diário de produção',production_goals:'Produção e metas por célula',production_alerts:'Alertas produtivos',lot_progress:'Andamento dos lotes',system_alerts:'Alertas do sistema em tempo real',item_tracking:'Acompanhar lote, pedido ou peça'};
async function chooseWhatsAppTypes(page,values){
 for (const [value,label] of Object.entries(whatsappTypeLabels)) {
  const box=page.getByRole('checkbox',{name:'Tipo de relatório: '+label,exact:true});
  if (await box.isChecked()!==values.includes(value)) await box.click();
 }
}
test('três canais e WhatsApp pausado preservam o envio Telegram ativo',async({page})=>{
 const state=await setup(page,{ready:true});state.telegramSchedules[0].enabled=true;
 await telegramTab(page);
 await expect(page.getByRole('tab',{name:'E-mail',exact:true})).toBeVisible();
 await page.getByRole('tab',{name:'WhatsApp',exact:true}).click();
 await expect(page.getByText('WhatsApp pausado',{exact:true})).toBeVisible();
 await page.getByLabel('Contato do WhatsApp').selectOption('profile:member-fixture');
 await page.getByRole('button',{name:'Conferir relatório',exact:true}).click();
 await expect(page.locator('pre').filter({hasText:'12 chapas'})).toBeVisible();
 await expect(page.getByRole('link',{name:'Abrir WhatsApp para conferir'})).toHaveAttribute('href',/api\.whatsapp\.com\/send\?phone=5511999999999&text=/);
 await page.setViewportSize({width:390,height:844});
 await expect(page.getByRole('tab',{name:'WhatsApp',exact:true})).toBeVisible();
 const output=process.env.REPORT_CHANNEL_OUTPUT_DIR;
 if(output){const{mkdir}=await import('node:fs/promises');await mkdir(output,{recursive:true});await page.screenshot({path:output+'/canais-whatsapp-mobile.png',fullPage:true});}
 await page.getByRole('tab',{name:'Telegram',exact:true}).click();
 await expect(page.getByText('Ativo — envio no horário programado',{exact:true})).toBeVisible();
 expect(state.telegramActions.some(a=>a.action==='send'||a.action==='toggle_schedule')).toBe(false);
});
test('WhatsApp cadastra celular e escolhe o relatório real antes de confirmar',async({page})=>{
 const state=await setup(page,{ready:true});state.whatsappConnected=true;
 await page.goto('envio-relatorios?tab=schedules&channel=whatsapp');
 await page.getByRole('button',{name:'Cadastrar telefone',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Adicionar contato do WhatsApp'});
 await dialog.getByLabel('Nome do contato',{exact:true}).fill('Contato do WhatsApp de teste');
 await dialog.getByLabel('Celular com DDD',{exact:true}).fill('(11) 96666-5555');
 await dialog.getByRole('checkbox',{name:'Permitir Corte LSM para o contato',exact:true}).click();
 await dialog.getByRole('button',{name:'Salvar e selecionar contato',exact:true}).click();
 await expect(dialog).not.toBeVisible();
 await expect(page.getByLabel('Contato do WhatsApp',{exact:true})).toHaveValue('contact:external-created');
 expect(state.telegramActions.find(action=>action.action==='save_external_contact')).toMatchObject({phone:'+5511966665555',name:'Contato do WhatsApp de teste',cells:['Corte LSM'],enabled:true});
 await chooseWhatsAppTypes(page,['production_goals']);
 await page.getByRole('button',{name:'Conferir relatório',exact:true}).click();
 await expect(page.getByRole('table',{name:'Produção e metas autorizadas para Contato do WhatsApp de teste'})).toBeVisible();
 expect(state.whatsappActions.find(action=>action.action==='prepare')).toMatchObject({reportType:'production_goals',contactId:'external-created',cells:['Corte LSM']});
 expect(state.whatsappActions.some(action=>action.action==='send')).toBe(false);
 await chooseWhatsAppTypes(page,['daily_production']);
 await expect(page.getByRole('button',{name:'Enviar pelo LeoFlow',exact:true})).not.toBeVisible();
 await page.getByRole('button',{name:'Conferir relatório',exact:true}).click();
 await expect(page.getByText('Relatório autorizado para WhatsApp: 12 chapas',{exact:true})).toBeVisible();
 const prepared=state.whatsappActions.filter(action=>action.action==='prepare');
 expect(prepared.at(-1)).toMatchObject({reportType:'daily_production',contactId:'external-created'});
 await page.getByRole('button',{name:'Enviar pelo LeoFlow',exact:true}).click();
 await expect(page.getByRole('button',{name:'Envio solicitado',exact:true})).toBeDisabled();
 expect(state.whatsappActions.filter(action=>action.action==='send')).toEqual([{action:'send',id:prepared.at(-1).requestId,confirmed:true,sector:LSM}]);
});

test('WhatsApp permite metas opcionais na prévia e preserva a escolha no agendamento', async ({page}, testInfo) => {
 const state=await setup(page,{ready:true});state.whatsappConnected=true;
 await page.setViewportSize({width:1440,height:1000});
 await page.goto('envio-relatorios?channel=whatsapp');
 await page.getByLabel('Contato do WhatsApp',{exact:true}).selectOption('profile:member-fixture');
 const goals=page.getByRole('checkbox',{name:'Incluir metas na mensagem',exact:true});
 await expect(goals).not.toBeChecked();
 await page.getByRole('button',{name:'Conferir relatório',exact:true}).click();
 const preview=page.getByRole('region',{name:'Prévia do relatório WhatsApp',exact:true});
 await expect(preview.locator('pre')).toHaveText('Relatório autorizado para WhatsApp: 12 chapas');
 const withoutGoals=state.whatsappActions.filter(action=>action.action==='prepare').at(-1);
 expect(withoutGoals).toMatchObject({reportType:'daily_production',includeGoals:false,profileId:'member-fixture',cells:['Corte LSM']});
 await goals.check();
 await expect(page.getByRole('button',{name:'Enviar pelo LeoFlow',exact:true})).toHaveCount(0);
 await expect(preview.locator('pre')).toHaveCount(0);
 await page.getByRole('button',{name:'Conferir relatório',exact:true}).click();
 await expect(preview.locator('pre')).toContainText('Metas por célula: Corte LSM · Meta 20 chapas · Atingimento 60%');
 const withGoals=state.whatsappActions.filter(action=>action.action==='prepare').at(-1);
 expect(withGoals).toMatchObject({reportType:'daily_production',includeGoals:true,profileId:'member-fixture',cells:['Corte LSM']});
 expect(withGoals.requestId).not.toBe(withoutGoals.requestId);
 await page.locator('.report-delivery-page').evaluate(element=>element.scrollIntoView({block:'start'}));
 await page.screenshot({path:testInfo.outputPath('whatsapp-optional-goals-preview-1440.png'),fullPage:true});
 await page.getByRole('button',{name:'Agendar envio',exact:true}).click();
 await expect(goals).not.toBeChecked();
 await goals.check();
 await page.getByLabel('Nome do agendamento WhatsApp',{exact:true}).fill('Resumo diário com metas');
 await expect(page.getByText('Incluídas na mensagem',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Salvar agendamento',exact:true}).click();
 await expect(page.getByText('Agendamento salvo e ativo.',{exact:true})).toBeVisible();
 expect(state.whatsappScheduleActions.filter(action=>action.action==='save').at(-1).schedule).toMatchObject({reportType:'daily_production',includeGoals:true,recipient:{kind:'profile',id:'member-fixture'},cells:['Corte LSM']});
 await page.reload();
 await page.getByRole('button',{name:'Editar agendamento Resumo diário com metas',exact:true}).click();
 await expect(goals).toBeChecked();
 await expect(page.getByText('Incluídas na mensagem',{exact:true})).toBeVisible();
 await page.getByLabel('Horário do WhatsApp em Brasília',{exact:true}).fill('08:15');
 await page.getByRole('button',{name:'Salvar alterações do agendamento',exact:true}).click();
 await expect(page.getByText('Agendamento salvo e ativo.',{exact:true})).toBeVisible();
 expect(state.whatsappScheduleActions.filter(action=>action.action==='save').at(-1).schedule).toMatchObject({id:'whatsapp-schedule-fixture',version:1,includeGoals:true,timeLocal:'08:15'});
 await page.locator('.report-delivery-page').evaluate(element=>element.scrollIntoView({block:'start'}));
 await page.screenshot({path:testInfo.outputPath('whatsapp-optional-goals-schedule-1440.png'),fullPage:true});
 expect(state.whatsappActions.some(action=>action.action==='send')).toBe(false);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for (const width of [390, 1440]) test(`WhatsApp salva horários, reabre e pausa sem enviar mensagens em ${width}px`, async ({page}, testInfo) => {
 const state=await setup(page,{ready:true}); state.whatsappConnected=true;
 await page.setViewportSize({width,height:1000});
 await page.goto('envio-relatorios?channel=whatsapp');
 await page.getByRole('button',{name:'Agendar envio',exact:true}).click();
 await page.getByLabel('Contato do WhatsApp',{exact:true}).selectOption('profile:member-fixture');
 await chooseWhatsAppTypes(page,['production_goals']);
 await page.getByLabel('Nome do agendamento WhatsApp',{exact:true}).fill('Metas semanais de teste');
 await page.getByLabel('Frequência do WhatsApp',{exact:true}).selectOption('weekly');
 await page.getByLabel('Horário do WhatsApp em Brasília',{exact:true}).fill('07:15');
 await page.getByLabel('Terça-feira',{exact:true}).uncheck();
 await page.getByRole('button',{name:'Salvar agendamento',exact:true}).click();
 await expect(page.getByText('Agendamento salvo e ativo.',{exact:true})).toBeVisible();
 if (width === 390) {
   await page.getByRole('button',{name:'Abrir menu',exact:true}).click();
   await page.getByRole('switch',{name:'Modo escuro',exact:true}).click();
   await page.getByRole('button',{name:'Fechar menu',exact:true}).click();
   await expect.poll(()=>page.evaluate(()=>document.documentElement.classList.contains('dark'))).toBe(true);
 }
 await page.locator('.report-delivery-page').evaluate(element=>element.scrollIntoView({block:'start'}));
 await page.screenshot({path:testInfo.outputPath(`whatsapp-schedule-${width}.png`),fullPage:true});
 expect(state.whatsappScheduleActions.find(action=>action.action==='save')).toEqual({action:'save',sector:LSM,schedule:{name:'Metas semanais de teste',recipient:{kind:'profile',id:'member-fixture'},cells:['Corte LSM'],shifts:['1º Turno','2º Turno','3º Turno'],reportType:'production_goals',frequency:'weekly',timeLocal:'07:15',daysOfWeek:[1,3,4,5],dateMode:'previous_day',enabled:true}});
 expect(state.whatsappActions.some(action=>['prepare','send'].includes(action.action))).toBe(false);
 await page.reload();
 await page.getByRole('button',{name:'Editar agendamento Metas semanais de teste',exact:true}).click();
 await expect(page.getByLabel('Horário do WhatsApp em Brasília',{exact:true})).toHaveValue('07:15');
 await expect(page.getByRole('checkbox',{name:'Tipo de relatório: Produção e metas por célula',exact:true})).toBeChecked();
 await expect(page.getByRole('checkbox',{name:'Tipo de relatório: Resumo diário de produção',exact:true})).not.toBeChecked();
 await expect(page.getByLabel('Período da produção agendada',{exact:true})).toHaveValue('previous_day');
 await expect(page.getByLabel('Terça-feira',{exact:true})).not.toBeChecked();
 await page.getByRole('button',{name:'Pausar envio automático',exact:true}).click();
 await expect(page.getByRole('button',{name:'Ativar envio automático',exact:true})).toBeVisible();
 expect(state.whatsappScheduleActions.find(action=>action.action==='toggle')).toMatchObject({sector:LSM,id:'whatsapp-schedule-fixture',version:1,enabled:false});
 await page.reload();
 await expect(page.getByRole('button',{name:'Ativar envio automático',exact:true})).toBeVisible();
 expect(state.whatsappActions.some(action=>['prepare','send'].includes(action.action))).toBe(false);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('WhatsApp oferece alertas e andamento atual dos lotes para prévia e agendamento', async ({page}) => {
 const state=await setup(page,{ready:true});state.whatsappConnected=true;
 await page.goto('envio-relatorios?channel=whatsapp');
 await page.getByLabel('Contato do WhatsApp',{exact:true}).selectOption('profile:member-fixture');
 for (const reportType of ['production_alerts','lot_progress']) {
   await page.getByRole('button',{name:'Enviar agora',exact:true}).click();
   await chooseWhatsAppTypes(page,[reportType]);
   if (reportType==='lot_progress') {
     await expect(page.getByLabel('Data produtiva do WhatsApp',{exact:true})).toHaveCount(0);
     await expect(page.getByLabel('Turno do WhatsApp',{exact:true})).toHaveCount(0);
     await expect(page.getByText('Posição atual na consulta',{exact:true})).toBeVisible();
   }
   await page.getByRole('button',{name:'Conferir relatório',exact:true}).click();
   await expect(page.getByRole('button',{name:'Enviar pelo LeoFlow',exact:true})).toBeVisible();
   expect(state.whatsappActions.filter(action=>action.action==='prepare').at(-1)).toMatchObject({reportType,profileId:'member-fixture',cells:['Corte LSM']});
   await expect(page.getByRole('region',{name:'Prévia do relatório WhatsApp',exact:true}).getByRole('table')).toHaveCount(0);
   await page.getByRole('button',{name:'Agendar envio',exact:true}).click();
   await page.getByLabel('Nome do agendamento WhatsApp',{exact:true}).fill('Teste '+reportType);
   if (reportType==='lot_progress') await expect(page.getByLabel('Período da produção agendada',{exact:true})).toHaveCount(0);
   await page.getByRole('button',{name:/Salvar (agendamento|alterações do agendamento)/}).click();
   await expect(page.getByText('Agendamento salvo e ativo.',{exact:true})).toBeVisible();
   expect(state.whatsappScheduleActions.filter(action=>action.action==='save').at(-1).schedule).toMatchObject({reportType,dateMode:reportType==='lot_progress'?'current_day':'previous_day'});
 }
 expect(state.whatsappActions.some(action=>action.action==='send')).toBe(false);
});

test('WhatsApp distingue a falha da prévia e o período sem produção no celular', async ({page}) => {
 const state=await setup(page,{ready:true});state.whatsappConnected=true;state.whatsappPrepareError=true;
 await page.setViewportSize({width:390,height:844});
 await page.goto('envio-relatorios?channel=whatsapp');
 await page.getByLabel('Contato do WhatsApp',{exact:true}).selectOption('profile:member-fixture');
 await page.getByRole('button',{name:'Conferir relatório',exact:true}).click();
 const config=page.getByRole('region',{name:'Configuração do envio WhatsApp',exact:true});
 await expect(config.getByRole('alert')).toContainText('Não foi possível consultar a conexão do WhatsApp');
 expect(state.whatsappActions.some(action=>action.action==='send')).toBe(false);
 state.whatsappPrepareError=false;state.whatsappEmptyProduction=true;
 await page.getByRole('button',{name:'Conferir relatório',exact:true}).click();
 const preview=page.getByRole('region',{name:'Prévia do relatório WhatsApp',exact:true});
 await expect(preview.getByRole('status')).toContainText('Escolha outra data produtiva');
 await expect(preview.getByRole('button',{name:'Nenhuma produção para enviar',exact:true})).toBeDisabled();
 await expect(config.getByRole('alert')).toHaveCount(0);
 expect(state.whatsappActions.some(action=>action.action==='send')).toBe(false);
});

test('WhatsApp próprio envia a prévia somente após confirmação no setor ativo',async({page})=>{
 const state=await setup(page,{ready:true});state.whatsappConnected=true;
 await page.goto('envio-relatorios?channel=whatsapp');
 await expect(page.getByText('WhatsApp conectado · final 0000',{exact:true})).toBeVisible();
 await page.getByLabel('Contato do WhatsApp').selectOption('profile:member-fixture');
 await page.getByRole('button',{name:'Conferir relatório',exact:true}).click();
 await expect(page.locator('pre')).toContainText('12 chapas');
 expect(state.whatsappActions.some(action=>action.action==='send')).toBe(false);
 const prepared=state.whatsappActions.find(action=>action.action==='prepare');
 expect(prepared).toMatchObject({sector:LSM,profileId:'member-fixture',cells:['Corte LSM']});
 expect(prepared.phone).toBeUndefined();expect(prepared.text).toBeUndefined();
 await page.getByRole('button',{name:'Enviar pelo LeoFlow',exact:true}).click();
 await expect(page.getByRole('button',{name:'Envio solicitado',exact:true})).toBeDisabled();
 expect(state.whatsappActions.filter(action=>action.action==='send')).toEqual([{action:'send',id:prepared.requestId,confirmed:true,sector:LSM}]);
 expect(state.telegramActions.some(action=>['send','toggle_schedule','save_schedule'].includes(action.action))).toBe(false);
});
test('excluir contato pede confirmação e preserva a conta e o histórico',async({page})=>{
 const state=await setup(page,{ready:true});
 await page.goto('envio-relatorios?tab=recipients');
 await page.getByLabel('Destinatário para contato').selectOption('member-fixture');
 await page.getByRole('button',{name:'Excluir contato Gestor de teste',exact:true}).click();
 await expect(page.getByRole('alertdialog')).toContainText('a conta do LeoFlow serão preservados');
 await page.getByRole('button',{name:'Cancelar',exact:true}).click();
 expect(state.telegramActions.some(a=>a.action==='delete_contact')).toBe(false);
 await page.getByRole('button',{name:'Excluir contato Gestor de teste',exact:true}).click();
 await page.getByRole('button',{name:'Confirmar exclusão do contato',exact:true}).click();
 await expect(page.getByText('Contatos removidos (1)',{exact:true})).toBeVisible();
 expect(state.telegramActions.filter(a=>a.action==='delete_contact')).toMatchObject([{profileId:'member-fixture',confirmed:true,sector:LSM}]);
 expect(state.telegramActions.some(a=>a.action==='send')).toBe(false);
});
test('ativação e pausa ficam em destaque, persistem e não disparam mensagem manual nem cruzam setores',async({page})=>{
  const state=await setup(page,{ready:true});await telegramTab(page);
  const control=page.getByRole('region',{name:'Envio automático de Resumo LSM',exact:true});
  await expect(control.getByText('Pausado — envio automático desligado',{exact:true})).toBeVisible();
  await control.getByRole('button',{name:'Ativar envio automático',exact:true}).click();
  await expect(control.getByText('Ativo — envio no horário programado',{exact:true})).toBeVisible();
  await page.reload();
  await control.getByRole('button',{name:'Pausar envio automático',exact:true}).click();
  await expect(control.getByRole('button',{name:'Ativar envio automático',exact:true})).toBeVisible();
  expect(state.telegramActions.filter(a=>a.action==='toggle_schedule').map(a=>({id:a.scheduleId,sector:a.sector,enabled:a.enabled}))).toEqual([{id:'schedule-fixture',sector:LSM,enabled:true},{id:'schedule-fixture',sector:LSM,enabled:false}]);
  expect(state.telegramActions.some(a=>a.action==='send')).toBe(false);
  await choosePcpSector(page,CS);
  await expect(page.getByRole('region',{name:'Envio automático de Resumo LSM',exact:true})).toHaveCount(0);
});
test('e-mail usa os mesmos controles explícitos de ativação e pausa e salva no setor selecionado',async({page})=>{
  const state=await setup(page,{ready:true});
  state.telegramSchedules[0].enabled=true;
  const schedule={id:'email-fixture',name:'E-mail LSM',enabled:false,channel:'email',report_type:'daily_production',report_types:['daily_production'],format:'email_html',frequency:'daily',time_local:'19:27:00',recipient_profile_ids:[],recipient_contact_ids:[],recipient_group_ids:[],cell_filter:[]};
  const updates=[];
  await page.route('**/rest/v1/report_schedules?*',async route=>{
    const request=route.request();
    if(request.method()==='PATCH') {const body=request.postDataJSON();Object.assign(schedule,body);updates.push({enabled:body.enabled,sector:request.headers()['x-client-info']?.slice(19)});}
    await route.fulfill({contentType:'application/json',body:JSON.stringify(request.headers().accept?.includes('object+json')?schedule:[schedule])});
  });
  await telegramTab(page);await page.getByRole('tab',{name:'E-mail',exact:true}).click();
  await expect(page.getByRole('heading',{name:'E-mail · LSM',exact:true})).toBeVisible();
  for (const channel of ['E-mail','Telegram','WhatsApp']) await expect(page.getByRole('tab',{name:channel,exact:true})).toBeVisible();
  const control=page.getByRole('region',{name:'Envio automático de E-mail LSM',exact:true});
  await control.getByRole('button',{name:'Ativar envio automático',exact:true}).click();
  await expect(control.getByText('Ativo — envio no horário programado',{exact:true})).toBeVisible();
  await control.getByRole('button',{name:'Pausar envio automático',exact:true}).click();
  await expect(control.getByText('Pausado — envio automático desligado',{exact:true})).toBeVisible();
  expect(updates).toEqual([{enabled:true,sector:LSM},{enabled:false,sector:LSM}]);
  expect(state.telegramSchedules[0].enabled).toBe(true);
  await page.getByRole('tab',{name:'Telegram',exact:true}).click();
  await expect(page.getByRole('region',{name:'Envio automático de Resumo LSM',exact:true}).getByText('Ativo — envio no horário programado',{exact:true})).toBeVisible();
  expect(state.telegramActions.some(a=>a.action==='send')).toBe(false);
});
test('editar e-mail preserva os contatos externos e os filtros de um envio já configurado',async({page})=>{
  const state=await setup(page,{ready:true});
  state.reportExternalContacts=[{id:'external-email',name:'Contato por e-mail',report_email:'external@example.invalid',report_phone:'+5511666666666',report_delivery_enabled:true,managed_cells:['Corte LSM']}];
  const schedule={id:'email-edit-fixture',name:'E-mail com contato externo',enabled:true,channel:'email',report_type:'executive_summary',report_types:['executive_summary'],format:'email_html',frequency:'daily',time_local:'19:27:00',recipient_profile_ids:[],recipient_contact_ids:['external-email'],recipient_group_ids:[],cell_filter:['Corte LSM'],period_mode:'previous_day',filter_snapshot:{cells:['Corte LSM'],shifts:['1º Turno']},shift_filter:['1º Turno']};
  const updates=[];
  await page.route('**/rest/v1/report_schedules?*',async route=>{
    const request=route.request();
    if(request.method()==='PATCH'){updates.push(request.postDataJSON());Object.assign(schedule,request.postDataJSON());}
    await route.fulfill({contentType:'application/json',body:JSON.stringify(request.headers().accept?.includes('object+json')?schedule:[schedule])});
  });
  await telegramTab(page);await page.getByRole('tab',{name:'E-mail',exact:true}).click();
  await page.getByRole('button',{name:'Editar envio E-mail com contato externo',exact:true}).click();
  const editor=page.getByRole('region',{name:'Editar envio por e-mail',exact:true});
  await editor.getByRole('tab',{name:/Contatos/}).click();
  await expect(editor.getByRole('checkbox',{name:'Contato por e-mail · E-mail cadastrado',exact:true})).toBeChecked();
  await editor.getByRole('button',{name:'Salvar envio',exact:true}).click();
  await expect(editor).toHaveCount(0);
  expect(updates[0]).toMatchObject({recipient_contact_ids:['external-email'],period_mode:'previous_day',filter_snapshot:{cells:['Corte LSM'],shifts:['1º Turno']},shift_filter:['1º Turno'],enabled:true});
});
test('diagnóstico consulta somente entregas de e-mail e mostra os agendamentos dos dois canais',async({page})=>{
  const state=await setup(page,{ready:true});state.telegramSchedules[0].enabled=true;
  const historyQueries=[];
  await page.route('**/rest/v1/report_delivery_history?*',async route=>{
    historyQueries.push(new URL(route.request().url()).searchParams.get('recipient_email'));
    await route.fulfill({contentType:'application/json',body:JSON.stringify([{id:'email-history',recipient_name:'Gestor de teste',recipient_email:'synthetic@example.invalid',created_at:'2026-10-11T21:51:00Z',status:'sent',provider:'smtp'}])});
  });
  // The real restrictive policy keeps Telegram table rows server-only.
  await page.route('**/rest/v1/report_schedules?*',route=>route.fulfill({contentType:'application/json',body:JSON.stringify([{id:'email-active',channel:'email',enabled:true,next_run_at:'2026-10-12T10:00:00Z'}])}));
  await page.goto('envio-relatorios?tab=diagnostics');
  await expect(page.getByText('Último teste ou envio por e-mail',{exact:true})).toBeVisible();
  await expect(page.getByText('E-mail: 1 ativo(s). Telegram: 1 ativo(s). Os dois canais podem enviar no mesmo horário.',{exact:true})).toBeVisible();
  await expect(page.getByText('Saudável',{exact:true})).toBeVisible();
  expect(historyQueries.length).toBeGreaterThan(0);expect(historyQueries.every(q=>q==='not.is.null')).toBe(true);
});
test('configured screens keep schedules paused and show the chosen group before sending', async({page})=>{
  const state=await setup(page); await telegramTab(page);
  await expect(page.getByText('Bot não configurado',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Ver relatório e enviar',exact:true}).click();
  await expect(page.getByText('Destinatários: Grupo LSM · Primeiro destino: Grupo LSM · -100123',{exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Enviar para Grupo LSM'})).toBeDisabled();
  expect(state.telegramActions.some(a=>a.action==='send')).toBe(false);
  await page.getByRole('dialog').getByRole('button',{name:'Close',exact:true}).click();
  await page.getByRole('button',{name:'Novo envio Telegram',exact:true}).click();
  await page.getByLabel('Nome do agendamento Telegram').fill('Resumo sintético novo');
  await page.getByText('Mais opções',{exact:true}).click();
  await page.getByLabel('Destino do relatório Telegram').selectOption('dest-fixture');
  await page.getByRole('button',{name:'Salvar envio pausado',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Resumo sintético novo'})).toBeVisible();
  expect(state.telegramActions.find(a=>a.action==='save_schedule').schedule).toMatchObject({time_local:'23:15',frequency:'weekly',days_of_week:[1,2,3,4,5,6],period_mode:'current_day',filter_snapshot:{wait_for_production:true}});
  expect(state.telegramActions.filter(a=>a.action==='send')).toHaveLength(0);
});

for(const width of [390,1280]) test(`saved report preserves quantities and opens live filters at ${width}px`,async({page})=>{
 await setup(page,{interactive:true});await page.setViewportSize({width,height:844});
 await page.goto(`resumo-diario?sector=${LSM}&report=run-fixture&date=2026-10-08`);
 await expect(page.getByRole('heading',{name:'Resumo Diário · relatório salvo',exact:true})).toBeVisible();
 await expect(page.locator('[data-kpi="Realizado em peças"]')).toHaveText('136');
 await expect(page.locator('[data-kpi="Realizado em metros"]')).toHaveText('12');
 const table=page.getByRole('table',{name:'Resumo por célula',exact:true});
 await expect(table.getByRole('row',{name:/Corte LSM.*136/})).toBeVisible();
 await expect(table.getByRole('row',{name:/Bordo LSM.*12.*120%/})).toBeVisible();
 await expect(page.getByText('Este relatório preserva os dados usados no envio.',{exact:false})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2)).toBe(true);
 const href=await page.getByRole('link',{name:'Ver dados atualizados deste período'}).getAttribute('href');
 expect(href).toContain('date=2026-10-08');expect(href).toContain(`sector=${LSM}`);expect(href).not.toContain('report=');
 await page.getByRole('link',{name:'Ver dados atualizados deste período'}).click();
 await expect(page.getByLabel('Data do resumo')).toHaveValue('2026-10-08');
 await expect(page.getByLabel('Ano do resumo')).toHaveText('Visualização diária');
 expect(new URL(page.url()).searchParams.has('report')).toBe(false);
});
for(const width of [390,1440]) test(`os três tipos de relatório mudam a prévia e salvam pausados em ${width}px`,async({page},testInfo)=>{
 const state=await setup(page,{ready:true});await telegramTab(page);await page.setViewportSize({width,height:1000});
 await page.getByRole('button',{name:'Novo envio Telegram',exact:true}).click();
 const form=page.getByRole('region',{name:'Novo envio Telegram',exact:true});
 const chat=page.getByRole('region',{name:'Mensagem no Telegram',exact:true});
 await expect(chat).toContainText('Peças embaladas');
 await expect(page.getByText('Ainda sem produção em 09/10. Exemplo com dados reais de 08/10.',{exact:true})).toBeVisible();
 await page.screenshot({path:testInfo.outputPath(`telegram-fechamento-${width}.png`),fullPage:true});
 await form.getByRole('radio',{name:/Andamento dos lotes/}).check();
 await expect(form.getByLabel('Nome do agendamento Telegram')).toHaveValue('Andamento dos lotes');
 await expect(chat).toContainText('Lote 27001 · faltam 49');
 await expect(chat.getByRole('link',{name:'Abrir lotes no LeoFlow'})).toBeVisible();
 await form.getByRole('button',{name:'Sábado',exact:true}).click();
 await form.getByLabel('Horário de Brasília',{exact:true}).fill('14:50');
 await expect(page.getByText('Andamento dos lotes, de segunda a sexta às 14:50.',{exact:true})).toBeVisible();
 await form.getByRole('tab',{name:/^Contatos/}).click();
 await form.getByLabel('Gestor de teste · Aguardando confirmação').check();
 await page.screenshot({path:testInfo.outputPath(`telegram-lotes-${width}.png`),fullPage:true});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2)).toBe(true);
 await form.getByRole('button',{name:'Salvar envio pausado',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Andamento dos lotes',exact:true})).toBeVisible();
 expect(state.telegramActions.find(a=>a.action==='save_schedule').schedule).toMatchObject({report_type:'lot_progress',frequency:'weekly',days_of_week:[1,2,3,4,5],time_local:'14:50',filter_snapshot:{lots_detail:'summary'},recipient_profile_ids:['member-fixture']});
 expect(state.telegramSchedules.at(-1).enabled).toBe(false);
 // Uma agenda de antes abre para edição sem ganhar opções novas.
 await page.locator('div').filter({has:page.getByRole('heading',{name:'Resumo LSM',exact:true})}).getByRole('button',{name:'Editar envio',exact:true}).first().click();
 const edit=page.getByRole('region',{name:'Editar envio Telegram',exact:true});
 await expect(edit.getByLabel('Frequência do Telegram')).toHaveValue('daily');
 await expect(edit.getByRole('checkbox',{name:/Esperar o lançamento/})).not.toBeChecked();
 await edit.getByRole('button',{name:'Cancelar',exact:true}).click();
 expect(state.telegramActions.some(a=>['send','toggle_schedule','preview'].includes(a.action))).toBe(false);
});
test('sector change removes the draft and data from the previous workspace', async({page})=>{
  await setup(page); await telegramTab(page);
  await page.getByRole('button',{name:'Novo envio Telegram',exact:true}).click();
  await page.getByLabel('Nome do agendamento Telegram').fill('Rascunho do LSM');
  await choosePcpSector(page,CS);
  await page.getByRole('tab',{name:'Envios',exact:true}).click();
  await page.getByRole('tab',{name:'Telegram',exact:true}).click();
  await expect(page.getByRole('heading',{name:/Telegram · CS/})).toBeVisible();
  await expect(page.getByText('Grupo LSM',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('region',{name:'Novo envio Telegram',exact:true}).getByLabel('Nome do agendamento Telegram')).toHaveValue('Fechamento do 2º turno');
});
test('light and dark mobile views retain readable controls without horizontal overflow', async({page})=>{
  await setup(page); await telegramTab(page);
  await page.setViewportSize({width:390,height:844});
  for(const dark of [false,true]) {
    if (await page.evaluate(() => document.documentElement.classList.contains('dark')) !== dark) {
      await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
      await page.getByRole('switch', { name: 'Modo escuro', exact: true }).click();
      await page.getByRole('button', { name: 'Fechar menu', exact: true }).click();
    }
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(dark);
    await expect(page.getByRole('button',{name:'Novo envio Telegram',exact:true})).toBeVisible();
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
 await page.getByRole('tab',{name:'Destinatários',exact:true}).click();
 await page.getByLabel('Destinatário para contato').selectOption('member-fixture');
 await page.getByLabel('Telefone internacional').fill('(11) 99999-9999');
 await page.getByRole('button',{name:'Salvar contato',exact:true}).click();
 await expect.poll(()=>state.telegramActions.filter(a=>a.action==='save_contact').length).toBe(1);
 expect(state.telegramActions.find(a=>a.action==='save_contact')).toMatchObject({profileId:'member-fixture',phone:'+5511999999999',enabled:true});
 await page.getByRole('tab',{name:'Envios',exact:true}).click();
 await page.getByRole('button',{name:'Novo envio Telegram',exact:true}).click();
 await page.getByLabel('Nome do agendamento Telegram').fill('Distribuição individual');
 await page.getByRole('region',{name:'Novo envio Telegram',exact:true}).getByRole('tab',{name:/^Contatos/}).click();
 await page.getByLabel('Gestor de teste · Aguardando confirmação').check();
 await page.getByRole('region',{name:'Novo envio Telegram',exact:true}).getByRole('tab',{name:/^Grupos/}).click();
 await page.getByLabel('Distribuição LeoFlow',{exact:true}).check();
 await page.getByRole('button',{name:'Salvar envio pausado',exact:true}).click();
 await expect.poll(()=>state.telegramActions.filter(a=>a.action==='save_schedule').length).toBe(1);
 expect(state.telegramActions.find(a=>a.action==='save_schedule').schedule).toMatchObject({telegram_destination_id:'',recipient_profile_ids:['member-fixture'],recipient_group_ids:['group-fixture']});
 await page.goto('usuarios');
 await expect(page.getByRole('tab',{name:'Contas',exact:true})).toBeVisible();
 await expect(page.getByRole('tab',{name:'Envios',exact:true})).toHaveCount(0);
});

for(const width of [390,1280]) test(`long report and chart preview remains inside ${width}px viewport and sends once`,async({page})=>{
 const state=await setup(page,{ready:true,longReport:true,chart:true});await telegramTab(page);
 await page.setViewportSize({width,height:844});
 await page.getByRole('button',{name:'Ver relatório e enviar',exact:true}).click();
 const dialog=page.getByRole('dialog'),send=dialog.getByRole('button',{name:'Enviar para Grupo LSM'});
 await expect(dialog.getByRole('img',{name:'Produção e meta por célula, LSM, 2026-10-08'})).toBeVisible();
 expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+2)).toBe(true);
 await send.scrollIntoViewIfNeeded();const box=await send.boundingBox();
 expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(width);
 await expect(send).toBeEnabled();await send.click();
 await expect.poll(()=>state.telegramActions.filter(a=>a.action==='send').length).toBe(1);
 expect(state.telegramActions.find(a=>a.action==='send').confirmed).toBe(true);
});

for(const width of [390,1280]) test(`creates a group of registered numbers inside a Telegram send at ${width}px`,async({page})=>{
 const state=await setup(page,{ready:true});await telegramTab(page);await page.setViewportSize({width,height:844});
 await page.getByRole('button',{name:'Novo envio Telegram',exact:true}).click();
 const form=page.getByRole('region',{name:'Novo envio Telegram',exact:true});
 await form.getByLabel('Nome do agendamento Telegram').fill('Equipe produtiva');
 await form.getByLabel('Horário de Brasília',{exact:true}).fill('08:15');
 await form.getByRole('button',{name:'Criar grupo de contatos',exact:true}).click();
 const editor=page.getByRole('dialog',{name:'Criar grupo de contatos',exact:true});
 await editor.getByLabel('Nome do grupo',{exact:true}).fill('Números da produção');
 await editor.getByLabel('Buscar contatos do grupo').fill('(11) 99999');
 await editor.getByRole('button',{name:'Selecionar resultados'}).click();
 await editor.getByLabel('Buscar contatos do grupo').fill('');
 await editor.getByRole('button',{name:'Selecionar resultados'}).click();
 await expect(editor.getByText('2 contato(s) selecionado(s)',{exact:true})).toBeVisible();
 await editor.getByRole('button',{name:'Criar grupo',exact:true}).click();
 await form.getByRole('tab',{name:/^Grupos/}).click();
 await expect(form.getByLabel('Números da produção',{exact:true})).toBeChecked();
 await expect(form.getByLabel('Nome do agendamento Telegram')).toHaveValue('Equipe produtiva');
 await expect(form.getByLabel('Horário de Brasília',{exact:true})).toHaveValue('08:15');
 await expect(form.getByText(/2 contato\(s\) selecionado\(s\)/)).toBeVisible();
 expect(await form.evaluate(el=>el.scrollWidth<=el.clientWidth+2)).toBe(true);
 await page.screenshot({path:`tmp/report-flow-group-send-${width}.png`,fullPage:true});
 await form.getByRole('button',{name:'Salvar envio pausado',exact:true}).click();
 await expect.poll(()=>state.telegramActions.filter(a=>a.action==='save_schedule').length).toBe(1);
 await expect(page.getByRole('heading',{name:'Equipe produtiva',exact:true})).toBeVisible();
 const group=state.telegramActions.find(a=>a.action==='save_group');
 expect(group.members).toEqual([{profile_id:'member-fixture'},{profile_id:'member-two'}]);
 const saved=state.telegramActions.find(a=>a.action==='save_schedule').schedule;
 expect(saved).toMatchObject({name:'Equipe produtiva',time_local:'08:15',recipient_group_ids:['created-group-fixture'],recipient_profile_ids:[],period_mode:'current_day',filter_snapshot:{include_chart:true}});
 expect(state.telegramSchedules.at(-1).enabled).toBe(false);
 expect(state.telegramActions.filter(a=>a.action==='send')).toHaveLength(0);
});

test('group editing preserves members and starts a send with the group already selected',async({page})=>{
 const state=await setup(page);await page.goto('envio-relatorios?tab=groups');
 await expect(page.getByText('1 contato(s) · 0 prontos para Telegram')).toBeVisible();
 await page.getByRole('button',{name:'Editar',exact:true}).click();
 const editor=page.getByRole('dialog',{name:'Editar grupo de contatos',exact:true});
 await expect(editor.getByLabel('Incluir Gestor de teste no grupo')).toBeChecked();
 await editor.getByLabel('Incluir Supervisora de teste no grupo').check();
 await editor.getByRole('button',{name:'Salvar grupo',exact:true}).click();
 await expect(page.getByText('2 contato(s) · 0 prontos para Telegram')).toBeVisible();
 expect(state.telegramActions.find(a=>a.action==='save_group').members).toEqual([{profile_id:'member-fixture'},{profile_id:'member-two'}]);
 await page.getByRole('button',{name:'Criar envio para este grupo'}).click();
 const send=page.getByRole('region',{name:'Novo envio Telegram',exact:true});
 await expect(send.getByLabel('Distribuição LeoFlow',{exact:true})).toBeChecked();
 await expect(send.getByLabel('Nome do agendamento Telegram')).toHaveValue('Resumo diário · Distribuição LeoFlow');
 expect(state.telegramActions.filter(a=>a.action==='save_schedule' || a.action==='send')).toHaveLength(0);
});

test('failed group save keeps entered data and selected registered numbers',async({page})=>{
 const state=await setup(page);state.failGroupSave=true;await page.goto('envio-relatorios?tab=groups');
 await page.getByRole('button',{name:'Criar grupo',exact:true}).click();
 const editor=page.getByRole('dialog',{name:'Criar grupo de contatos',exact:true});
 await editor.getByLabel('Nome do grupo',{exact:true}).fill('Meu grupo');
 await editor.getByLabel('Incluir Gestor de teste no grupo').check();
 await editor.getByRole('button',{name:'Criar grupo',exact:true}).click();
 await expect(editor.getByRole('alert')).toHaveText('Confira o nome do grupo e os contatos selecionados.');
 await expect(editor.getByLabel('Nome do grupo',{exact:true})).toHaveValue('Meu grupo');
 await expect(editor.getByLabel('Incluir Gestor de teste no grupo')).toBeChecked();
 expect(state.reportGroups).toHaveLength(1);
});

test('an incomplete member read blocks editing an existing group',async({page})=>{
 const state=await setup(page);state.failMembers=true;await page.goto('envio-relatorios?tab=groups');
 await expect(page.getByRole('alert')).toContainText('Não foi possível carregar todos os integrantes',{timeout:20000});
 await expect(page.getByRole('button',{name:'Editar',exact:true})).toBeDisabled();
 expect(state.telegramActions.filter(a=>a.action==='save_group')).toHaveLength(0);
});

test('the same registered group can be selected for an email send',async({page})=>{
 const state=await setup(page);state.emailSchedules=[];
 await page.route('**/rest/v1/report_schedules?*',async route=>{
  const request=route.request();let result=state.emailSchedules;
  if(request.method()==='POST'){const item={...request.postDataJSON(),id:'email-created',channel:'email',next_run_at:'2026-10-11T11:15:00Z'};state.emailSchedules.push(item);result=request.headers().accept?.includes('object+json')?item:[item];}
  await route.fulfill({contentType:'application/json',body:JSON.stringify(result)});
 });
 await page.route('**/rest/v1/rpc/create_email_report_schedule_v1',async route=>{
  const item={...route.request().postDataJSON().p_schedule,id:'email-created',channel:'email',next_run_at:'2026-10-11T11:15:00Z'};
  state.emailSchedules.push(item);await route.fulfill({contentType:'application/json',body:JSON.stringify(item)});
 });
 await page.goto('envio-relatorios?tab=schedules&channel=email');
 await page.getByRole('button',{name:'Novo envio por e-mail',exact:true}).click();
 const form=page.getByRole('region',{name:'Novo envio por e-mail',exact:true});
 await form.getByLabel('Nome do envio',{exact:true}).fill('Produção por e-mail');
 await form.getByLabel('Horário de Brasília',{exact:true}).fill('08:15');
 await form.getByLabel('Distribuição LeoFlow',{exact:true}).check();
 await form.getByRole('button',{name:'Salvar envio',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Produção por e-mail',exact:true})).toBeVisible();
 expect(state.emailSchedules[0]).toMatchObject({time_local:'08:15:00',recipient_profile_ids:[],recipient_group_ids:['group-fixture'],report_types:['daily_production'],format:'email_html'});
 expect(state.telegramActions.filter(a=>a.action==='send')).toHaveLength(0);
});

test('one phone registration prepares its link with the existing bot and keeps it after refreshing',async({page})=>{
 const state=await setup(page,{ready:true});state.reportContacts[0].report_phone='';state.reportContacts[0].report_delivery_enabled=false;
 await telegramTab(page);
 await expect(page.getByText(/Não é preciso informar uma nova chave API/)).toBeVisible();
 await page.getByText('Configuração do Telegram',{exact:true}).click();
 await expect(page.getByLabel('Token do bot dedicado')).not.toBeVisible();
 await page.getByRole('button',{name:'Cadastrar celulares',exact:true}).click();
 await page.getByLabel('Destinatário para contato').selectOption('member-fixture');
 await page.getByLabel('Telefone internacional').fill('(11) 99999-9999');
 await page.getByRole('checkbox',{name:'Receber relatórios',exact:true}).check();
 await page.getByRole('button',{name:'Salvar contato',exact:true}).click();
 await page.getByRole('button',{name:'Copiar link de ativação',exact:true}).click();
 await expect(page.getByLabel('Convite Telegram de Gestor de teste')).toHaveValue('https://t.me/synthetic_bot?start=synthetic');
 await expect(page.getByLabel('Telefone internacional')).toHaveValue('+5511999999999');
 const writes=state.telegramActions.filter(a=>['save_contact','create_link','configure_bot','test_recipient','send'].includes(a.action));
 expect(writes.map(a=>a.action)).toEqual(['save_contact','create_link']);
 expect(writes[0]).toMatchObject({profileId:'member-fixture',phone:'+5511999999999',enabled:true});
 await page.getByRole('button',{name:'Atualizar confirmação'}).click();
 await expect(page.getByLabel('Convite Telegram de Gestor de teste')).toHaveValue('https://t.me/synthetic_bot?start=synthetic');
});

test('a failed phone save does not generate a link or change the existing bot',async({page})=>{
 const state=await setup(page,{ready:true});state.failContactSave=true;
 await page.goto('envio-relatorios?tab=recipients');
 await page.getByLabel('Destinatário para contato').selectOption('member-fixture');
 await page.getByLabel('Telefone internacional').fill('11777777777');
 await page.getByRole('button',{name:'Salvar contato'}).click();
 await expect(page.getByRole('alert')).toContainText('Informe um celular válido com DDD');
 expect(state.telegramActions.filter(a=>['create_link','configure_bot','send'].includes(a.action))).toHaveLength(0);
 expect(state.reportContacts[0].report_phone).toBe('+5511999999999');
});

test('a failed link refreshes the saved phone and leaves a retry available',async({page})=>{
 const state=await setup(page,{ready:true});state.failLink=true;
 await page.goto('envio-relatorios?tab=recipients');
 await page.getByLabel('Destinatário para contato').selectOption('member-fixture');
 await page.getByLabel('Telefone internacional').fill('11777777777');
 await page.getByRole('button',{name:'Salvar contato'}).click();
 await page.getByRole('button',{name:'Copiar link de ativação',exact:true}).click();
 await expect(page.getByRole('alert')).toHaveText('Configure o bot para continuar.');
 await expect(page.getByLabel('Telefone internacional')).toHaveValue('+5511777777777');
 await expect(page.getByRole('button',{name:'Copiar link de ativação',exact:true})).toBeEnabled();
 expect(state.reportContacts[0].report_phone).toBe('+5511777777777');
 expect(state.telegramActions.filter(a=>a.action==='configure_bot' || a.action==='send')).toHaveLength(0);
});

test('pasted phone lists select only registered contacts and save duplicate numbers once',async({page})=>{
 const state=await setup(page);await page.goto('envio-relatorios?tab=groups');
 await page.getByRole('button',{name:'Criar grupo',exact:true}).click();
 const editor=page.getByRole('dialog',{name:'Criar grupo de contatos',exact:true});
 await editor.getByLabel('Nome do grupo',{exact:true}).fill('Lista de números');
 await editor.getByText('Adicionar lista de celulares',{exact:true}).click();
 await editor.getByLabel('Lista de celulares do grupo').fill('11999999999\n(11) 99999-9999;11888888888;11777777777');
 await expect(editor.getByText(/Não cadastrados neste setor/)).toBeVisible();
 await editor.getByRole('button',{name:'Adicionar contatos encontrados'}).click();
 await expect(editor.getByText('2 contato(s) selecionado(s)',{exact:true})).toBeVisible();
 await editor.getByRole('button',{name:'Criar grupo',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Lista de números',exact:true})).toBeVisible();
 expect(state.telegramActions.find(a=>a.action==='save_group').members).toEqual([{profile_id:'member-fixture'},{profile_id:'member-two'}]);
});

for(const kind of ['individual','group'])test(`new external phone is registered inline for ${kind} delivery without an account`,async({page})=>{
 const state=await setup(page,{ready:true});await telegramTab(page);
 await page.getByRole('button',{name:'Novo envio Telegram',exact:true}).click();
 const send=page.getByRole('region',{name:'Novo envio Telegram',exact:true});
 await send.getByLabel('Nome do agendamento Telegram').fill('Envio para contato externo');
 await send.getByLabel('Horário de Brasília',{exact:true}).fill('15:24');
 let area=send;
 if(kind==='group'){
  await send.getByRole('button',{name:'Criar grupo de contatos',exact:true}).click();
  area=page.getByRole('dialog',{name:'Criar grupo de contatos',exact:true});
  await area.getByLabel('Nome do grupo',{exact:true}).fill('Telefones externos');
  await area.getByRole('button',{name:'Adicionar pessoa ao grupo'}).click();
 }else await send.getByRole('button',{name:'Adicionar pessoa a este envio'}).click();
 await area.getByLabel('Nome do contato',{exact:true}).fill('Contato externo sintético');
 await area.getByLabel('Celular com DDD',{exact:true}).fill('(11) 96666-6666');
 await expect(area.getByRole('button',{name:kind==='group'?'Adicionar ao grupo':'Adicionar ao envio',exact:true})).toBeDisabled();
 await area.getByRole('checkbox',{name:'Permitir Corte LSM para o contato'}).check();
 await area.getByRole('button',{name:kind==='group'?'Adicionar ao grupo':'Adicionar ao envio',exact:true}).click();
 if(kind==='group'){
  await expect(area.getByRole('checkbox',{name:'Incluir Contato externo sintético no grupo'})).toBeChecked();
  await area.getByRole('button',{name:'Criar grupo',exact:true}).click();
  await send.getByRole('tab',{name:/^Grupos/}).click();
  await expect(send.getByRole('checkbox',{name:'Telefones externos',exact:true})).toBeChecked();
  expect(state.telegramActions.find(a=>a.action==='save_group').members).toEqual([{contact_id:'external-created'}]);
 }else{
  await send.getByRole('tab',{name:/Contatos/}).click();
  await expect(send.getByRole('checkbox',{name:'Contato externo sintético · Aguardando confirmação'})).toBeChecked();
 }
 await expect(send.getByLabel('Horário de Brasília',{exact:true})).toHaveValue('15:24');
 await send.getByRole('button',{name:'Salvar envio pausado',exact:true}).click();
 await expect(page.getByRole('heading',{name:'Envio para contato externo',exact:true})).toBeVisible();
 const schedule=state.telegramActions.find(a=>a.action==='save_schedule').schedule;
 expect(schedule.time_local).toBe('15:24');expect(schedule.recipient_profile_ids).toEqual([]);
 expect(kind==='group'?schedule.recipient_group_ids:schedule.recipient_contact_ids).toEqual([kind==='group'?'created-group-fixture':'external-created']);
 expect(state.reportExternalContacts[0]).toMatchObject({name:'Contato externo sintético',report_phone:'+5511966666666',managed_cells:['Corte LSM']});
 expect(state.telegramActions.some(a=>a.action==='configure_bot' || a.action==='send')).toBe(false);
 expect(state.requests.some(r=>r.path.endsWith('/admin-users'))).toBe(false);
});

for(const width of [390,1280])test(`invites and prepares a new group member in place at ${width}px`,async({page})=>{
 const state=await setup(page,{ready:true});await page.setViewportSize({width,height:844});
 await page.goto('envio-relatorios?tab=groups');
 await page.getByRole('button',{name:'Criar grupo',exact:true}).click();
 const group=page.getByRole('dialog',{name:'Criar grupo de contatos',exact:true});
 await group.getByLabel('Nome do grupo').fill('Grupo simplificado');
 await group.getByLabel('Buscar contatos do grupo').fill('11966666666');
 await group.getByRole('button',{name:'Adicionar pessoa ao grupo'}).click();
 await expect(group.getByLabel('Celular com DDD')).toHaveValue('11966666666');
 await group.getByLabel('Nome do contato',{exact:true}).fill('Pessoa convidada');
 await group.getByRole('checkbox',{name:'Permitir Corte LSM para o contato'}).check();
 await group.getByRole('button',{name:'Adicionar ao grupo',exact:true}).click();
 await expect(group.getByRole('checkbox',{name:'Incluir Pessoa convidada no grupo'})).toBeChecked();
 const connection=group.getByRole('region',{name:'Preparar Telegram de Pessoa convidada'});
 await connection.getByRole('button',{name:'Copiar link de ativação',exact:true}).click();
 await expect(connection.getByRole('status')).toContainText('Link de ativação pronto');
 await expect(connection.getByRole('button',{name:'Copiar link de ativação novamente'})).toBeEnabled();
 expect(state.telegramActions.find(a=>a.action==='create_link')).toMatchObject({contactId:'external-created'});
 expect(state.telegramActions.some(a=>a.action==='test_recipient' || a.action==='send' || a.action==='configure_bot')).toBe(false);
 // Simulate the recipient's confirmed contact arriving through the webhook.
 state.reportPrivateDestinations=[{id:'confirmed-contact',contact_id:'external-created',token_version:1,link_verified_at:'2026-10-11T00:00:00Z',verified_at:'2026-10-11T00:00:00Z',active:false,tested_at:null}];
 await connection.getByRole('button',{name:'Atualizar confirmação'}).click();
 await connection.getByRole('button',{name:'Enviar teste e liberar'}).click();
 await expect(group.getByText('Todos os contatos estão prontos para Telegram')).toBeVisible();
 expect(state.telegramActions.filter(a=>a.action==='test_recipient')).toHaveLength(1);
 expect(await group.evaluate(el=>el.scrollWidth<=el.clientWidth+2)).toBe(true);
 await group.getByRole('button',{name:'Criar grupo',exact:true}).click();
 await expect.poll(()=>state.telegramActions.filter(a=>a.action==='save_group').length).toBe(1);
 expect(state.telegramActions.find(a=>a.action==='save_group').members).toEqual([{contact_id:'external-created'}]);
 await expect(page.getByText('1 contato(s) · 1 prontos para Telegram',{exact:true})).toBeVisible();
});
