import { canReadRecipientReport } from '../_shared/recipientReportScope.mjs';
import { buildRecipientDeliveryPreview } from '../_shared/recipientDeliveryPreview.ts';
import { prepareTelegramBatch, deliverTelegramBatch } from '../_shared/reportDistribution.ts';
import { normalizeReportPhone } from '../_shared/reportPhone.mjs';
import { createWorkspaceClient } from '../_shared/sectorWorkspace.ts';
import { requestSectorId } from '../_shared/sectorWorkspaceTransport.mjs';
import { nextScheduleRun, resolveReportPeriod } from '../_shared/reportTime.mjs';
import { previewTelegramDraft } from '../_shared/telegramDraftPreview.ts';
import { constrainReportPreview } from '../_shared/reportPreviewScope.mjs';
import { telegramCall, verifyTelegramDestination } from '../_shared/telegramTransport.mjs';
import { checked, telegramConfiguration, prepareTelegramReport, deliverTelegramRun, safeReportError, blockTelegramRun } from '../_shared/telegramReportsCore.ts';

const headers = { 'Access-Control-Allow-Origin': 'https://leoflow.net', 'Access-Control-Allow-Headers': 'authorization,x-client-info,apikey,content-type', 'Access-Control-Allow-Methods': 'POST,OPTIONS', 'Cache-Control': 'no-store' };
const response = (body: any, status = 200, cors = headers) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const hash = async (text: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
const arrays = (value: any) => [...new Set(Array.isArray(value) ? value.map((item: any) => String(item).trim()).filter(Boolean) : [])].sort();
// Match form whitespace against this workspace's registry, then preserve the
// exact stored name used by SQL scopes and report snapshots. Never guess when
// two registered names collapse to the same key.
const registeredCellFilter = (requested: string[], permitted: { name: string }[]) => {
  const names = new Map<string, string | null>();
  for (const { name } of permitted) {
    const key = name.trim();
    names.set(key, names.has(key) && names.get(key) !== name ? null : name);
  }
  return [...new Set(requested.map(value => {
    const name = names.get(value.trim());
    if (!name) throw new Error('REPORT_CELL_DENIED');
    return name;
  }))].sort();
};
const origins = new Set(['https://leoflow.net','https://www.leoflow.net','https://gilsantosz.github.io','https://ac-prod2.gilsantos-pereira.workers.dev','http://localhost:5173','http://127.0.0.1:5173']);
// O site de teste só é aceito pela função publicada no banco de teste; na produção, continua recusado.
// Teste na Hostinger: o functions.env da instância de teste lista teste.leoflow.net em ALLOWED_ORIGINS (o da produção não).
const testeOrigins = (Deno.env.get('ALLOWED_ORIGINS') || '').split(',').map(s => s.trim());
if ((Deno.env.get('SUPABASE_URL') || '').includes('smnsihksrhzbkhcbdjfu') || testeOrigins.includes('https://teste.leoflow.net')) origins.add('https://teste.leoflow.net');

Deno.serve(async request => {
  const origin = request.headers.get('Origin');
  const cors = { ...headers, 'Access-Control-Allow-Origin': origin && origins.has(origin) ? origin : 'https://leoflow.net', Vary: 'Origin' };
  if (origin && !origins.has(origin)) return response({ success: false, error: 'REPORT_ORIGIN_DENIED' }, 403, cors);
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return response({ success: false, error: 'REPORT_METHOD_INVALID' }, 405, cors);
  let client: any; let affectedRun: string | null = null; let action = '';
  try {
    const url = Deno.env.get('SUPABASE_URL') || '';
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const sector = requestSectorId(request);
    if (!sector) throw new Error('WORKSPACE_CONTEXT_REQUIRED');
    client = createWorkspaceClient(request, url, key);
    const token = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: auth, error: authError } = await client.auth.getUser(token);
    if (authError || !auth.user) return response({ success: false, error: 'AUTH_REQUIRED' }, 401, cors);
    const body = await request.json();
    const profile = await checked(client.from('profiles').select('id,role,active,permissions,managed_cells,cell,report_delivery_enabled').eq('id', auth.user.id).single());
    const canManageReports=['admin','manager'].includes(profile.role) || profile.permissions?.send_reports || profile.permissions?.schedule_reports || profile.permissions?.manage_automations;
    if (!profile.active || !canManageReports && body.action!=='history') throw new Error('REPORT_ACCESS_DENIED');
    const context = await checked(client.from('sectors').select('id,name,active').eq('id', sector).single());
    if (!context.active) throw new Error('WORKSPACE_ACCESS_DENIED');
    action = body.action;
    const actor = auth.user.id;
    const audit = async (action: string, entity: string, id: string | null = null, metadata: any = {}) => checked(client.from('system_audit_logs').insert({ user_id: actor, action, entity, entity_id: id, metadata: { sector_id: sector, ...metadata }, success: true }));
    const cellsAllowed = (cells: string[] | null) => ['admin','manager'].includes(profile.role) || !profile.managed_cells?.length || Boolean(cells?.length && cells.every(c => profile.managed_cells.includes(c)));
    const scheduleById = async (id: string) => {
      const schedule = await checked(client.from('report_schedules').select('*').eq('id', id).eq('channel','telegram').single());
      if (!cellsAllowed(schedule.cell_filter)) throw new Error('REPORT_CELL_DENIED');
      return schedule;
    };
    const schedulePayload = async (form: any) => {
      const type = ['lot_progress','production_alerts'].includes(form.report_type) ? form.report_type : null;
      const lots = type === 'lot_progress';
      const shifts = lots ? [] : arrays(form.shift_filter);
      const permitted = await checked(client.from('cells').select('name'));
      const cells = lots ? [] : registeredCellFilter(arrays(form.cell_filter), permitted);
      // Lotes reúnem o setor inteiro: não há recorte de células que um acesso parcial possa salvar.
      if (!cellsAllowed(cells)) throw new Error(lots ? 'REPORT_LOT_FULL_SCOPE_REQUIRED' : 'REPORT_CELL_DENIED');
      const reportType = type || (shifts.length === 1 ? 'shift_closure' : 'daily_production');
      const options = form.filter_snapshot || {};
      const days = [...new Set<number>((Array.isArray(form.days_of_week) ? form.days_of_week : []).map(Number))].sort();
      const payload: any = { name: String(form.name || '').trim().slice(0,120), channel:'telegram', format:'text', report_type: reportType, report_types:[reportType],
        telegram_destination_id:form.telegram_destination_id || null, time_local:form.time_local, timezone:'America/Sao_Paulo', frequency:form.frequency, days_of_week:form.frequency === 'weekly' ? days : null, period_mode:lots ? 'current_day' : form.period_mode,
        shift_filter:shifts.length ? shifts : ['1º Turno','2º Turno','3º Turno'], cell_filter:cells, send_when_empty:!lots && form.send_when_empty === true, recipient_profile_ids:arrays(form.recipient_profile_ids), recipient_group_ids:arrays(form.recipient_group_ids), extra_emails:[],
        recipient_contact_ids:arrays(form.recipient_contact_ids),filter_snapshot:{shift_window:options.shift_window || null,include_chart:!type && options.include_chart === true,include_absence_names:options.include_absence_names !== false,layout:options.layout === 'cells' ? 'cells' : 'machines',include_goals:options.include_goals === true,
          ...(!type && options.include_lots === false ? {include_lots:false} : {}),
          ...(lots ? {lots_detail:['full','stages'].includes(options.lots_detail) ? options.lots_detail : 'summary'} : {}),
          // A espera só faz sentido para o próprio dia ou a véspera; nos demais períodos já há produção.
          ...(!lots && options.wait_for_production === true && ['current_day','previous_day'].includes(form.period_mode) ? {wait_for_production:true} : {}),
          ...(form.frequency === 'once' ? {run_date:String(options.run_date || '')} : {})}, updated_by:actor };
      if (!payload.name || !['daily','workdays','weekly','once'].includes(payload.frequency) || !['current_day','previous_day','last_productive_day','closed_shift'].includes(payload.period_mode)) throw new Error('REPORT_CONFIGURATION_INVALID');
      if (payload.frequency === 'weekly' && (!days.length || days.some(day => !Number.isInteger(day) || day < 0 || day > 6))) throw new Error('REPORT_DAYS_REQUIRED');
      if (payload.frequency === 'once' && !/^\d{4}-\d{2}-\d{2}$/.test(payload.filter_snapshot.run_date)) throw new Error('REPORT_RUN_DATE_REQUIRED');
      // Validate filters without querying production while saving a paused draft.
      resolveReportPeriod(payload.period_mode === 'last_productive_day' ? {...payload,period_mode:'previous_day'} : payload);
      return payload;
    };

    if (body.action === 'state') {
      const [config, destinations, schedules, runs, recipients, groups, webhook, contacts, removedProfiles, removedContacts] = await Promise.all([
        telegramConfiguration(client),
        checked(client.from('telegram_destinations').select('id,name,chat_id,thread_id,active,verified_at,tested_at,chat_title,bot_username,token_version,profile_id,contact_id,link_verified_at').order('created_at')),
        checked(client.from('report_schedules').select('*').eq('channel','telegram').order('created_at')),
        checked(client.from('report_schedule_runs').select('id,schedule_id,status,last_error,period_start,period_end,created_at,attempt_count,distribution_snapshot,duplicateRunId:report_snapshot->duplicateRunId,revision:report_snapshot->revision,productiveDate:report_snapshot->productiveDate,filters:report_snapshot->filters').eq('channel','telegram').order('created_at',{ascending:false}).limit(50)),
        checked(client.from('profiles').select('id,name,email,report_email,report_phone,report_delivery_enabled,role,managed_cells,cell').eq('active',true)),
        checked(client.from('email_recipient_groups').select('id,name,active').eq('active',true)),
        checked(client.rpc('telegram_webhook_config_v1')),
        checked(client.from('report_contacts').select('id,name,report_phone,report_email,report_delivery_enabled,managed_cells').eq('active',true)),
        checked(client.rpc('report_removed_profiles_v1',{p_actor:actor,p_sector:sector})),
        checked(client.from('report_contacts').select('id,name,managed_cells').eq('active',false)),
      ]);
      const authorizedContacts=contacts.filter((c:any)=>cellsAllowed(c.managed_cells)).map((c:any)=>({...c,kind:'contact'}));
      const removedRecipients=[...recipients.filter((r:any)=>removedProfiles.includes(r.id)).map((r:any)=>({id:r.id,name:r.name,kind:'profile'})),...removedContacts.filter((r:any)=>cellsAllowed(r.managed_cells)).map((r:any)=>({id:r.id,name:r.name,kind:'contact'}))];
      // Sector-wide automation can be active while this supervisor cannot open
      // its broader report. Expose status only, never its audience or contents.
      const restrictedSchedules=schedules.filter((s:any)=>!s.filter_snapshot?.contact_test && !s.cell_filter?.length && !cellsAllowed(s.cell_filter))
        .map((s:any)=>({id:s.id,enabled:s.enabled,time_local:s.time_local,timezone:s.timezone,next_run_at:s.next_run_at,last_sent_at:s.last_sent_at}));
      return response({ success: true, sector: context, configured: Boolean(config.token), tokenVersion: config.tokenVersion, capacityConfirmed: config.capacityConfirmed, canConfigureBot: profile.role === 'admin', botUsername: webhook.botUsername, webhookReady:webhook.webhookReady, recipients:recipients.filter((r:any)=>!removedProfiles.includes(r.id)), contacts:authorizedContacts, removedRecipients, groups, destinations, restrictedSchedules, schedules: schedules.filter((s: any) => !s.filter_snapshot?.contact_test && cellsAllowed(s.cell_filter)), runs: runs.filter((r: any) => !r.distribution_snapshot && !r.duplicateRunId && cellsAllowed(r.filters?.cells)) }, 200, cors);
    }
    if (body.action === 'preview_message') {
      const message=await buildRecipientDeliveryPreview(client,{actor,sector,context,selection:body});
      return response({success:true,...message},200,cors);
    }
    if (body.action === 'configure_bot' || body.action === 'confirm_capacity') {
      if (profile.role !== 'admin') throw new Error('REPORT_ACCESS_DENIED');
      if (body.action === 'configure_bot') {
        const bot = await telegramCall(String(body.token || ''), 'getMe', {});
        if (!bot.is_bot) throw new Error('TELEGRAM_TOKEN_INVALID');
        await checked(client.rpc('telegram_transport_secret_v1', { p_token: String(body.token), p_actor: actor, p_sector: sector }));
        const secret=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
        await checked(client.rpc('telegram_webhook_config_v1',{p_secret:secret,p_username:bot.username,p_actor:actor,p_sector:sector}));
        await telegramCall(String(body.token),'setWebhook',{url:`${url}/functions/v1/telegram-report-webhook`,secret_token:secret,allowed_updates:['message']});
        await checked(client.rpc('confirm_telegram_webhook_v1',{p_actor:actor,p_sector:sector}));
        return response({ success: true, botUsername: bot.username }, 200, cors);
      }
      if (body.confirmed !== true) throw new Error('TELEGRAM_CAPACITY_NOT_CONFIRMED');
      await checked(client.rpc('telegram_transport_secret_v1', { p_actor: actor, p_sector: sector, p_confirm_capacity: true }));
      return response({ success: true }, 200, cors);
    }
    if (body.action === 'save_group') {
      const group=await checked(client.rpc('save_report_distribution_group_v1',{p_actor:actor,p_sector:sector,p_name:String(body.name || ''),p_description:String(body.description || ''),p_members:body.members || [],p_id:body.id || null}));
      return response({success:true,group},200,cors);
    }
    if (body.action === 'delete_contact' || body.action === 'restore_contact') {
      if (body.confirmed !== true) throw new Error('REPORT_CONTACT_CONFIRMATION_REQUIRED');
      const result=await checked(client.rpc('report_recipient_remove_v1',{p_actor:actor,p_sector:sector,p_profile:body.profileId || null,p_contact:body.contactId || null,p_restore:body.action==='restore_contact'}));
      return response(result,200,cors);
    }
    if (body.action === 'purge_contact') {
      // Apaga de vez um contato externo (número e e-mail); contas do LeoFlow não passam por aqui.
      if (body.confirmed !== true) throw new Error('REPORT_CONTACT_CONFIRMATION_REQUIRED');
      if (!body.contactId) throw new Error('REPORT_RECIPIENT_DENIED');
      const result=await checked(client.rpc('report_contact_purge_v1',{p_actor:actor,p_sector:sector,p_contact:body.contactId}));
      return response(result,200,cors);
    }
    if (body.action === 'save_contact') {
      const phone=normalizeReportPhone(body.phone);
      await checked(client.rpc('report_contact_v1',{p_actor:actor,p_profile:body.profileId,p_sector:sector,p_phone:phone || null,p_email:String(body.email || '').trim() || null,p_enabled:body.enabled===true}));
      return response({success:true},200,cors);
    }
    if (body.action === 'save_external_contact') {
      const cells=arrays(body.cells);
      if (!cellsAllowed(cells)) throw new Error('REPORT_CELL_DENIED');
      const contact=await checked(client.rpc('report_external_contact_v1',{p_actor:actor,p_sector:sector,p_name:String(body.name || '').trim(),p_phone:normalizeReportPhone(body.phone),p_email:String(body.email || '').trim() || null,p_cells:cells,p_enabled:body.enabled===true,p_id:body.contactId || null}));
      return response({success:true,contact:{...contact,kind:'contact'}},200,cors);
    }
    if (body.action === 'create_link') {
      const code=crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
      if (Boolean(body.contactId)===Boolean(body.profileId)) throw new Error('REPORT_RECIPIENT_DENIED');
      const link=await checked(client.rpc(body.contactId?'telegram_contact_link_create_v1':'telegram_link_create_v1',{p_actor:actor,...(body.contactId?{p_contact:body.contactId}:{p_profile:body.profileId}),p_sector:sector,p_hash:await hash(code)}));
      return response({success:true,url:`https://t.me/${link.botUsername}?start=${code}`,expiresAt:link.expiresAt},200,cors);
    }
    if (body.action === 'test_recipient') {
      const dest=await checked(client.from('telegram_destinations').select('*').eq('id',body.id).single());
      if (!(dest.profile_id || dest.contact_id) || !dest.link_verified_at) throw new Error('TELEGRAM_RECIPIENT_NOT_READY');
      const cells=await checked(client.rpc('report_message_recipient_cells_v1',{p_actor:actor,p_sector:sector,p_profile:dest.profile_id || null,p_contact:dest.contact_id || null}));
      if (!Array.isArray(cells) || !cells.length) throw new Error('REPORT_RECIPIENT_CELL_DENIED');
      if (!cellsAllowed(cells)) throw new Error('REPORT_CELL_DENIED');
      const saved=await checked(client.from('report_schedules').insert({name:`Teste Telegram: ${dest.name}`,channel:'telegram',format:'text',report_type:'daily_production',report_types:['daily_production'],recipient_profile_ids:dest.profile_id?[dest.profile_id]:[],recipient_contact_ids:dest.contact_id?[dest.contact_id]:[],recipient_group_ids:[],cell_filter:cells,frequency:'daily',time_local:'07:00',timezone:'America/Sao_Paulo',period_mode:'previous_day',enabled:false,created_by:actor,filter_snapshot:{contact_test:true}}).select('id').single());
      const testSchedule=await scheduleById(saved.id);
      const batch=await prepareTelegramBatch(client,testSchedule,context,{actor,test:true,attemptKey:saved.id});
      const delivered=await deliverTelegramBatch(client,batch.parent,{actor,manual:true});
      if (!delivered.success) return response(delivered,200,cors);
      await checked(client.from('telegram_destinations').update({active:true}).eq('id',dest.id));
      await audit('telegram.recipient_tested','telegram_destinations',dest.id);
      return response({success:true},200,cors);
    }
    if (body.action === 'save_destination') {
      const payload = { name: String(body.name || '').trim().slice(0,120), chat_id: String(body.chatId || '').trim(), thread_id: body.threadId ? Number(body.threadId) : null, active: false, verified_at: null, tested_at: null, token_version: null, updated_at: new Date().toISOString() };
      if (!payload.name || !/^(-?\d+|@[A-Za-z0-9_]+)$/.test(payload.chat_id) || payload.thread_id != null && (!Number.isSafeInteger(payload.thread_id) || payload.thread_id <= 0)) throw new Error('TELEGRAM_DESTINATION_INVALID');
      if (body.id) {
        await checked(client.from('telegram_destinations').select('id').eq('id',body.id).single());
      }
      const dest = await checked((body.id ? client.from('telegram_destinations').update(payload).eq('id', body.id) : client.from('telegram_destinations').insert({ ...payload, created_by: actor })).select('id').single());
      await audit('telegram.destination_saved','telegram_destinations',dest.id);
      return response({ success: true, id: dest.id },200,cors);
    }
    if (body.action === 'verify_destination') {
      const dest = await checked(client.from('telegram_destinations').select('*').eq('id',body.id).single());
      const config = await telegramConfiguration(client);
      const verified = await verifyTelegramDestination(config.token, dest);
      await checked(client.from('telegram_destinations').update({ chat_id: verified.chatId, chat_title: verified.title, bot_id: verified.botId, bot_username: verified.botUsername, token_version: config.tokenVersion, verified_at: new Date().toISOString(), tested_at: null, active: false }).eq('id', dest.id));
      await audit('telegram.destination_verified','telegram_destinations',dest.id);
      return response({success:true, title: verified.title, botUsername:verified.botUsername},200,cors);
    }
    if (body.action === 'activate_destination') {
      const dest = await checked(client.from('telegram_destinations').select('*').eq('id',body.id).single());
      const config = await telegramConfiguration(client);
      if (body.active === true && (!dest.tested_at || !dest.verified_at || dest.token_version !== config.tokenVersion)) throw new Error('TELEGRAM_DESTINATION_NOT_READY');
      await checked(client.from('telegram_destinations').update({active:body.active === true}).eq('id',dest.id));
      await audit('telegram.destination_activation','telegram_destinations',dest.id,{active:body.active === true});
      return response({success:true},200,cors);
    }
    if (body.action === 'save_schedule') {
      const payload = await schedulePayload(body.schedule || {});
      payload.next_run_at = nextScheduleRun(payload).toISOString();
      if (payload.telegram_destination_id) await checked(client.from('telegram_destinations').select('id').eq('id',payload.telegram_destination_id).single());
      // Editing does not toggle automation. Only the explicit toggle action does.
      if (body.id) await scheduleById(body.id); else payload.enabled=false;
      const saved = await checked((body.id ? client.from('report_schedules').update(payload).eq('id',body.id) : client.from('report_schedules').insert({...payload,created_by:actor})).select('id').single());
      await audit('telegram.schedule_saved','report_schedules',saved.id);
      return response({success:true,id:saved.id},200,cors);
    }
    if (body.action === 'preview_draft') {
      // Só leitura: nada é salvo, nenhuma execução é criada e nada é enviado.
      const payload = await schedulePayload({...body.schedule,name:String(body.schedule?.name || '').trim() || 'Prévia',frequency:body.schedule?.frequency === 'workdays' ? 'workdays' : 'daily'});
      return response({success:true,...await previewTelegramDraft(client,payload,context,{actor})},200,cors);
    }
    if (body.action === 'toggle_schedule') {
      const schedule = await scheduleById(body.scheduleId);
      // Pausar um envio único já vencido não recalcula a data; ativar exige uma data futura.
      const next = body.enabled === true || schedule.frequency !== 'once' ? {next_run_at:nextScheduleRun(schedule).toISOString()} : {};
      await checked(client.from('report_schedules').update({enabled:body.enabled === true,paused_reason:null,...next,updated_by:actor}).eq('id',schedule.id));
      await audit(body.enabled ? 'telegram.schedule_activated' : 'telegram.schedule_paused','report_schedules',schedule.id);
      return response({success:true},200,cors);
    }
    if (body.action === 'delete_schedule') {
      const schedule = await scheduleById(body.scheduleId);
      await checked(client.from('report_schedules').delete().eq('id',schedule.id));
      await audit('telegram.schedule_deleted','report_schedules',schedule.id);
      return response({success:true},200,cors);
    }
    if (body.action === 'preview' || body.action === 'preview_test' || body.action === 'revise') {
      let schedule; let revision = 1; let reason = null; let priorRun = null;
      let override: any = { ...(body.date ? {date:String(body.date)} : {}), ...(body.shifts ? {shifts:arrays(body.shifts)} : {}), ...(body.cells ? {cells:arrays(body.cells)} : {}) };
      if (body.action === 'revise') {
        const original = await checked(client.from('report_schedule_runs').select('*').eq('id',body.runId).eq('channel','telegram').single());
        if (!cellsAllowed(original.report_snapshot?.filters?.cells)) throw new Error('REPORT_CELL_DENIED');
        if (!original.report_snapshot || original.report_snapshot.test || !['sent','uncertain','failed','blocked','skipped'].includes(original.status)) throw new Error('REPORT_REVISION_INVALID');
        reason=String(body.reason || '').trim().slice(0,300);
        if (reason.length<5) throw new Error('REPORT_REVISION_REASON_REQUIRED');
        priorRun=original.id; revision=original.report_snapshot.revision+1;
        if (revision>32) throw new Error('REPORT_REVISION_LIMIT');
        schedule=await scheduleById(original.schedule_id);
        schedule={...schedule,telegram_destination_id:original.report_snapshot.destination.id};
        override={date:original.report_snapshot.productiveDate,shifts:original.report_snapshot.filters.shifts,cells:original.report_snapshot.filters.cells};
      } else {
        schedule=await scheduleById(body.scheduleId);
        // Scope before SQL freezes the distribution. Older clients can submit
        // the page's broader filters, but cannot broaden this schedule.
        override=constrainReportPreview(schedule, {
          ...(body.date ? {date:String(body.date)} : {}),
          ...(body.shifts !== undefined ? {shifts:body.shifts} : {}),
          ...(body.cells !== undefined ? {cells:body.cells} : {}),
        });
        if (override.cells.length) {
          const permitted=await checked(client.from('cells').select('name'));
          override.cells=registeredCellFilter(override.cells,permitted);
        }
      }
      if (profile.role !== 'admin' && profile.role !== 'manager' && profile.managed_cells?.length) {
        const chosen = override.cells ?? schedule.cell_filter;
        if (!chosen?.length || chosen.some((c: string) => !profile.managed_cells.includes(c))) throw new Error('REPORT_CELL_DENIED');
      }
      if (!schedule.telegram_destination_id) {
        const batch=await prepareTelegramBatch(client,schedule,context,{actor,test:body.action==='preview_test',override});
        const deliveries=await checked(client.from('report_deliveries').select('id,run_id,destination_snapshot,telegram_parts,status').in('run_id',batch.runs.map((r:any)=>r.id)));
        await audit('telegram.distribution_preview','report_schedule_runs',batch.parent.id);
        return response({success:true,run:batch.runs[0],runs:batch.runs,parentRunId:batch.parent.id,deliveries},200,cors);
      }
      const result = await prepareTelegramReport(client,schedule,context,{actor,test:body.action==='preview_test',override,revision,reason,priorRun});
      affectedRun=result.run.id;
      const deliveries=await checked(client.from('report_deliveries').select('id,destination_snapshot,telegram_parts,status').eq('run_id',affectedRun));
      await audit('telegram.preview','report_schedule_runs',affectedRun,{revision});
      return response({success:true,run:result.run,deliveries},200,cors);
    }
    if (body.action === 'send') {
      if (body.parentRunId) {
        if (body.confirmed!==true) throw new Error('REPORT_PREVIEW_CONFIRMATION_REQUIRED');
        const parent=await checked(client.from('report_schedule_runs').select('*').eq('id',body.parentRunId).eq('channel','telegram').single());
        if (!parent.distribution_snapshot) throw new Error('REPORT_SNAPSHOT_REQUIRED');
        const children=await checked(client.from('report_schedule_runs').select('report_snapshot').eq('parent_run_id',parent.id));
        if (children.some((r:any)=>!cellsAllowed(r.report_snapshot?.filters?.cells))) throw new Error('REPORT_CELL_DENIED');
        const result=await deliverTelegramBatch(client,parent,{actor,manual:true});
        await audit('telegram.distribution_attempt','report_schedule_runs',parent.id,{status:result.status});
        return response(result,200,cors);
      }
      const candidateRun=String(body.runId);
      const run=await checked(client.from('report_schedule_runs').select('id,channel,report_snapshot').eq('id',candidateRun).eq('channel','telegram').single());
      if (!run.report_snapshot) throw new Error('REPORT_SNAPSHOT_REQUIRED');
      if (!cellsAllowed(run.report_snapshot.filters?.cells)) throw new Error('REPORT_CELL_DENIED');
      if (body.confirmed !== true) throw new Error('REPORT_PREVIEW_CONFIRMATION_REQUIRED');
      affectedRun=candidateRun;
      const result=await deliverTelegramRun(client,affectedRun,{actor,manual:true});
      await audit('telegram.delivery_attempt','report_schedule_runs',affectedRun,{status:result.status});
      return response(result,200,cors);
    }
    if (body.action === 'history') {
      const run=await checked(client.from('report_schedule_runs').select('*').eq('id',body.runId).eq('channel','telegram').single());
      if (!cellsAllowed(run.report_snapshot?.filters?.cells)) throw new Error('REPORT_CELL_DENIED');
      const deliveries=await checked(client.from('report_deliveries').select('id,profile_id,destination_snapshot,telegram_parts,status,error_message,attempt_count,sent_at').eq('run_id',run.id));
      if (!canManageReports) {
        const cells=await checked(client.from('cells').select('name'));
        if (!canReadRecipientReport(profile,run,deliveries,cells.map((c:any)=>c.name))) throw new Error('REPORT_ACCESS_DENIED');
      }
      return response({success:true,run,deliveries},200,cors);
    }
    throw new Error('REPORT_ACTION_INVALID');
  } catch (error) {
    const code=safeReportError(error);
    if (affectedRun && client && action === 'send') {
      try { await blockTelegramRun(client,affectedRun,error); } catch { /* A lost database response remains protected by the durable lease. */ }
    }
    return response({success:false,error:code},code.includes('DENIED') || code.includes('CONTEXT') ? 403 : 422,cors);
  }
});
