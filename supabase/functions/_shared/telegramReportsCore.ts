import { resolveReportPeriod, nextScheduleRun, localDate } from './reportTime.mjs';
import { fetchCanonicalReportData, resolveProductionReportPeriod } from './productionReports/reportData.mjs';
import { reportDeliveryParts, sendTelegramPart, sendTelegramPhoto, TelegramError } from './telegramTransport.mjs';
import { frozenChartBytes, REPORT_CHART_VERSION } from './reportChart.mjs';
import { canonicalReportPeriod, assertReportPeriodMatches, CLOSED_SHIFT_CALCULATION_VERSION } from './reportPeriodFreeze.mjs';
import { deliveryAbsenceNames, fetchManualDeliverySource, MANUAL_DELIVERY_VERSION } from './productionReports/manualDeliveryMessage.mjs';
import { isClosingReport, isLotReport, lotTypeContent, lotTypeSnapshot, nonWorkday, productionTypeSnapshot } from './telegramReportTypes.ts';

export const safeReportError = (error: any) => [error?.message, error?.code].find(value => typeof value === 'string' && /^[A-Z][A-Z0-9_]{2,80}$/.test(value) && value.includes('_')) || 'REPORT_OPERATION_FAILED';
export async function checked(query: any) { const { data, error } = await query; if (error) throw error; return data; }
export async function telegramConfiguration(client: any) {
  const stored = await checked(client.rpc('telegram_transport_secret_v1'));
  return { ...stored, token: stored?.token || Deno.env.get('TELEGRAM_BOT_TOKEN') || null };
}
export async function authorizedDestination(client: any, schedule: any, { test = false, delivery = false } = {}) {
  const destination = await checked(client.from('telegram_destinations').select('id,name,chat_id,thread_id,active,verified_at,tested_at,token_version,bot_id,chat_title,profile_id,contact_id,link_verified_at').eq('id', schedule.telegram_destination_id).single());
  const config = await telegramConfiguration(client);
  if (!delivery) return { destination, config };
  if (!config.token) throw new Error('TELEGRAM_TOKEN_NOT_CONFIGURED');
  if (!destination?.verified_at || destination.token_version !== config.tokenVersion) throw new Error('TELEGRAM_DESTINATION_NOT_VERIFIED');
  if (!test && (!destination.active || !destination.tested_at)) throw new Error('TELEGRAM_DESTINATION_NOT_READY');
  if (!test && !config.capacityConfirmed) throw new Error('TELEGRAM_CAPACITY_NOT_CONFIRMED');
  return { destination, config };
}
async function digest(value: any) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}
const targetSnapshot = (destination: any) => ({ id: destination.id, name: destination.name, chat_id: destination.chat_id, thread_id: destination.thread_id, token_version: destination.token_version });
export async function prepareTelegramReport(client: any, schedule: any, context: any, { actor = null, runId = null, test = false, override = {}, revision = 1, reason = null, priorRun = null, canonicalData = null, attemptKey = null, chartCache = null, lotCache = null, canonicalPeriod = null, manualSource = undefined }: any = {}) {
  if (schedule.channel !== 'telegram') throw new Error('REPORT_CHANNEL_INVALID');
  const { destination } = await authorizedDestination(client, schedule, { test });
  const reference = actor ? new Date() : schedule.scheduled_for || schedule.next_run_at || new Date();
  const period = canonicalPeriod ? canonicalReportPeriod(canonicalPeriod) : test ? resolveReportPeriod({ ...schedule, period_mode: 'previous_day' }, reference, override)
    : await resolveProductionReportPeriod(client, schedule, reference, override);
  const frozenRun = runId ? await checked(client.from('report_schedule_runs').select('*').eq('id',runId).eq('schedule_id',schedule.id).single()) : null;
  const frozenSnapshot = frozenRun?.report_snapshot && !frozenRun.report_snapshot.duplicateRunId ? frozenRun.report_snapshot : null;
  // A scheduled occurrence is distinct from the productive period it reports.
  // last_productive_day may resolve to Friday on several scheduled days.
  // Persist the due instant; next_run_at changes after the first attempt.
  // Historical frozen snapshots retain their original identity.
  const scheduledOccurrence = frozenSnapshot ? frozenSnapshot.scheduledOccurrence : frozenRun?.trigger_source === 'scheduled'
    ? { scheduleId: schedule.id, scheduledFor: new Date(frozenRun.scheduled_for).toISOString() } : null;
  // O andamento dos lotes é uma posição na hora, não um período: cada prévia manual vale pelo
  // próprio conteúdo. No envio automático quem identifica é o horário agendado.
  const lots = !test && isLotReport(schedule);
  const lotContent: any = lots && !frozenSnapshot ? await lotTypeContent(client, schedule, context, { actor, destination, cells: period.cells, cache: lotCache }) : null;
  const position = !lots || scheduledOccurrence ? null : frozenSnapshot ? frozenSnapshot.position : await digest(lotContent.position);
  // New previews use the validated format. Explicit recovery keeps a frozen
  // occurrence's format and may use its old key only after recomputing every
  // original identity field, so destination/scope changes still fail closed.
  const identity = { ...(scheduledOccurrence ? {scheduledOccurrence} : {}), ...(position ? {position} : {}), ...(test && attemptKey ? {testAttempt:attemptKey} : {}), ...(!test && period.mode==='closed_shift' ? {calculationVersion:CLOSED_SHIFT_CALCULATION_VERSION} : {}), sector: context.id, type: schedule.report_type, period: { date: period.date, start: period.start, end: period.end, shifts: period.shifts, cells: period.cells }, channel: 'telegram', destination: { id: destination.id, chat: destination.chat_id, topic: destination.thread_id, botVersion: destination.token_version }, revision, test };
  const chartIdentity = !test && isClosingReport(schedule) && schedule.filter_snapshot?.include_chart === true ? {chartVersion:REPORT_CHART_VERSION} : {};
  const normalized = { ...(!test ? {messageFormat:frozenSnapshot?.messageFormat || MANUAL_DELIVERY_VERSION} : {}), ...identity };
  let businessKey = await digest({...normalized,...chartIdentity});
  if (frozenSnapshot && !test && frozenRun.telegram_business_key === await digest({...identity,...chartIdentity})) businessKey = frozenRun.telegram_business_key;
  if (frozenRun?.report_snapshot && !frozenRun.report_snapshot.duplicateRunId) {
    assertReportPeriodMatches(frozenRun.report_snapshot, period);
    if (!test && period.mode==='closed_shift' && frozenRun.report_snapshot.coverage?.timeBasis?.interval!=='[start,end)') throw new Error('REPORT_CLOSED_SHIFT_SNAPSHOT_LEGACY');
    if ((frozenRun.report_snapshot.test===true)!==test || frozenRun.report_snapshot.revision!==revision ||
        frozenRun.telegram_business_key && frozenRun.telegram_business_key!==businessKey) throw new Error('REPORT_OCCURRENCE_IMMUTABLE');
  }
  const run = await checked(client.rpc('prepare_telegram_report_run_v1', { p_schedule: schedule.id, p_key: businessKey, p_actor: actor, p_run: runId, p_test: test }));
  if (runId && run.id !== runId) await checked(client.from('report_schedule_runs').update({ status: 'skipped', last_error: 'REPORT_DUPLICATE_OCCURRENCE', finished_at: new Date().toISOString() }).eq('id', runId));
  if (run.report_snapshot) {
    assertReportPeriodMatches(run.report_snapshot, period);
    if (!test && period.mode==='closed_shift' && run.report_snapshot.coverage?.timeBasis?.interval!=='[start,end)') throw new Error('REPORT_CLOSED_SHIFT_SNAPSHOT_LEGACY');
    // Repair a crash between freezing the snapshot and inserting its delivery.
    const existingParts = reportDeliveryParts(run.report_snapshot);
    const pending = await client.from('report_deliveries').insert({ channel: 'telegram', run_id: run.id, schedule_id: schedule.id, profile_id: destination.profile_id || null, contact_id: destination.contact_id || null, recipient_name_snapshot: destination.name, destination_snapshot: run.report_snapshot.destination, telegram_parts: existingParts, status: 'queued', provider: 'telegram' });
    if (pending.error && pending.error.code !== '23505') throw pending.error;
    return { run, destination };
  }
  try {
  // The row and unique business key exist before calculation or any external write.
  const started = performance.now();
  let snapshot: any;
  let parts: any;
  if (test) {
    snapshot = { reportId: run.id, revision, sector: { id: context.id, name: context.name }, period, productiveDate: period.date, timezone: period.timezone, filters: { cells: period.cells, shifts: period.shifts }, test: true, generatedAt: new Date().toISOString(), coverage: { complete: true }, reason, priorRun };
    parts = [{ index: 0, text: `TESTE LeoFlow — integração Telegram\nSetor: ${context.name}\nDestino escolhido: ${destination.name}\nEsta mensagem confirma a publicação do bot. Nenhum dado de produção foi enviado.\nhttps://leoflow.net`, state: 'pending', attempts: 0 }];
  } else if (lots) {
    snapshot = { ...lotTypeSnapshot(lotContent, context, period, { revision, reportId: run.id, position }), reason, priorRun };
    if (!snapshot.skipReason && schedule.frequency === 'workdays' && nonWorkday(schedule, canonicalData || await fetchCanonicalReportData(client, period.from, period.to, undefined, period), period)) snapshot.skipReason = 'REPORT_NON_WORKDAY';
    parts = reportDeliveryParts(snapshot);
  } else {
    const data = canonicalData || await fetchCanonicalReportData(client, period.from, period.to, undefined, period);
    const manual = !isClosingReport(schedule) ? null : manualSource === undefined ? await fetchManualDeliverySource(client, period, { details: deliveryAbsenceNames(schedule) }) : manualSource;
    snapshot = { ...await productionTypeSnapshot(schedule, context, period, { data, manualSource: manual, revision, reportId: run.id, chartCache }), reason, priorRun };
    parts = reportDeliveryParts(snapshot);
  }
  if (scheduledOccurrence) snapshot.scheduledOccurrence = scheduledOccurrence;
  snapshot.destination = targetSnapshot(destination);
  if (test) snapshot.testText = parts[0].text;
  snapshot.telemetry = { calculationMs: Math.round(performance.now() - started), textBytes: new TextEncoder().encode(parts.map((p: any) => p.text || '').join('\n')).byteLength, parts: parts.length, chartBytes:(snapshot.charts || []).reduce((sum:number,c:any)=>sum+Math.round(c.pngBase64.length*3/4),0) };
  // A concurrent preview may have already frozen this occurrence. Reload its canonical snapshot.
  const saved = await client.from('report_schedule_runs').update({ report_snapshot: snapshot, period_start: period.start, period_end: period.end }).eq('id', run.id).is('report_snapshot', null).select('id');
  if (saved.error) throw saved.error;
  const canonical = await checked(client.from('report_schedule_runs').select('*').eq('id', run.id).single());
  assertReportPeriodMatches(canonical.report_snapshot, period);
  parts = reportDeliveryParts(canonical.report_snapshot);
  const pending = await client.from('report_deliveries').insert({ channel: 'telegram', run_id: run.id, schedule_id: schedule.id, profile_id: destination.profile_id || null, contact_id: destination.contact_id || null, recipient_name_snapshot: destination.name, destination_snapshot: canonical.report_snapshot.destination, telegram_parts: parts, status: 'queued', provider: 'telegram' });
  if (pending.error && pending.error.code !== '23505') throw pending.error;
  if (canonical.status === 'blocked') {
    await checked(client.from('report_schedule_runs').update({ status: 'preview', last_error: null }).eq('id', run.id).eq('status', 'blocked'));
    canonical.status = 'preview';
  }
  return { run: canonical, destination };
  } catch (error) {
    await client.from('report_schedule_runs').update({ status: 'blocked', last_error: safeReportError(error), locked_at: null, lock_token: null }).eq('id', run.id).is('report_snapshot', null);
    throw error;
  }
}
export async function deliverTelegramRun(client: any, runId: string, { actor = null, manual = false, transport = globalThis.fetch }: any = {}) {
  const lock = crypto.randomUUID();
  const run = await checked(client.rpc('claim_telegram_report_run_v1', { p_run: runId, p_lock: lock, p_actor: actor, p_manual: manual }));
  if (!run) {
    const existing = await checked(client.from('report_schedule_runs').select('id,status,last_error').eq('id', runId).single());
    return { runId, status: existing.status, success: existing.status === 'sent', error: existing.last_error, alreadyProcessed: true };
  }
  try {
  if (!run.report_snapshot?.coverage?.complete) throw new Error('REPORT_SNAPSHOT_REQUIRED');
  if (run.report_snapshot.test!==true && run.report_snapshot.period?.mode==='closed_shift' && run.report_snapshot.coverage?.timeBasis?.interval!=='[start,end)') throw new Error('REPORT_CLOSED_SHIFT_SNAPSHOT_LEGACY');
  if (run.report_snapshot.skipReason) {
    await checked(client.from('report_schedule_runs').update({ status: 'skipped', last_error: run.report_snapshot.skipReason, finished_at: new Date().toISOString(), locked_at: null, lock_token: null }).eq('id', runId).eq('lock_token', lock));
    await checked(client.from('report_deliveries').update({ status: 'skipped', delivery_state: 'skipped', error_message: run.report_snapshot.skipReason }).eq('run_id', runId));
    return { runId, status: 'skipped', success: false, error: run.report_snapshot.skipReason };
  }
  const schedule = await checked(client.from('report_schedules').select('*').eq('id', run.schedule_id).single());
  const { destination, config } = await authorizedDestination(client, { ...schedule, telegram_destination_id: run.report_snapshot.destination.id }, { test: run.report_snapshot.test === true, delivery: true });
  const delivery = await checked(client.from('report_deliveries').select('*').eq('run_id', runId).eq('channel', 'telegram').single());
  if (JSON.stringify(targetSnapshot(destination)) !== JSON.stringify(delivery.destination_snapshot)) {
    // JSONB key order is not preserved; compare the actual fields instead below.
    for (const key of ['id','chat_id','thread_id','token_version']) if (String(destination[key] ?? '') !== String(delivery.destination_snapshot?.[key] ?? '')) throw new Error('TELEGRAM_DESTINATION_CHANGED');
  }
  let status = 'processing';
  for (const part of delivery.telegram_parts) {
    if (part.state === 'sent') continue;
    if (['inflight','uncertain'].includes(part.state)) throw new Error('TELEGRAM_RESPONSE_UNKNOWN');
    // Validate the immutable image before claiming an external attempt.
    const chart = part.kind === 'photo' ? run.report_snapshot.charts?.[part.chartIndex] : null;
    const image = part.kind === 'photo' ? await frozenChartBytes(chart) : null;
    const caption = part.caption ?? (run.report_snapshot.deliveryPresentation?.photoCaption===false ? '' : chart?.caption);
    await checked(client.rpc('update_telegram_report_part_v1', { p_run: runId, p_lock: lock, p_index: part.index, p_state: 'inflight' }));
    let accepted;
    try { accepted = image ? await sendTelegramPhoto(config.token, delivery.destination_snapshot, image, caption, {transport}) : await sendTelegramPart(config.token, delivery.destination_snapshot, part.text, { transport, button: part.button }); }
    catch (error) {
      const err = error as TelegramError;
      status = err.uncertain ? 'uncertain' : err.retryAfter && part.attempts < 2 ? 'retry_wait' : 'failed';
      await checked(client.rpc('update_telegram_report_part_v1', { p_run: runId, p_lock: lock, p_index: part.index, p_state: status, p_error: safeReportError(err), p_retry_after: err.retryAfter }));
      return { runId, status, success: false, error: safeReportError(err), retryAfter: err.retryAfter };
    }
    // Persistence failure after provider acceptance is deliberately ambiguous; no blind retry.
    try {
      const result = await checked(client.rpc('update_telegram_report_part_v1', { p_run: runId, p_lock: lock, p_index: part.index, p_state: 'sent', p_message_id: accepted.messageId }));
      status = result.status;
    } catch { return { runId, status: 'uncertain', success: false, error: 'TELEGRAM_ACCEPTED_PERSISTENCE_UNKNOWN' }; }
  }
  if (status === 'sent' && run.report_snapshot.test) await checked(client.from('telegram_destinations').update({ tested_at: new Date().toISOString() }).eq('id', destination.id));
  return { runId, status, success: status === 'sent' };
  } catch (error) {
    return blockTelegramRun(client, runId, error, { lock });
  }
}
// Agenda que relata o próprio dia (ou a véspera): a nova tentativa não pode atravessar a
// meia-noite, senão passaria a relatar outro dia. Volta um segundo depois do horário original.
const RETRY_LIMIT = 6;
export async function finishTelegramSchedule(client: any, schedule: any, result: any) {
  const now = new Date().toISOString();
  const attempts = schedule.consecutive_failures || 0;
  const once = schedule.frequency === 'once';
  const retryable=['REPORT_QUERY_INCOMPLETE','REPORT_MANUAL_SOURCE_UNAVAILABLE','REPORT_MANUAL_SOURCE_CHANGED'].includes(result.error) && result.status!=='uncertain' && !(once && attempts>=RETRY_LIMIT);
  const regular=once ? null : nextScheduleRun(schedule);
  let retryAt=new Date(Date.now()+Math.min(60,10*2**Math.min(attempts,3))*60000);
  if (retryable && schedule.next_run_at && (once || ['current_day','previous_day'].includes(schedule.period_mode)) && localDate(retryAt)!==localDate(schedule.next_run_at)) {
    retryAt=attempts<RETRY_LIMIT ? new Date(Date.parse(schedule.next_run_at)+1000) : regular || retryAt;
  }
  // Envio único: termina desativado quando há resultado final. Enquanto o Telegram pede espera,
  // a agenda segue ativa para a retomada; a reserva seguinte a encerra.
  const next = retryable && (!regular || retryAt<regular) ? { next_run_at: retryAt.toISOString() }
    : regular ? { next_run_at: regular.toISOString() } : ['processing','queued','retry_wait'].includes(result.status) ? {} : { enabled: false };
  await checked(client.from('report_schedules').update({ ...next, last_attempt_at: now,
    ...(result.status === 'sent' ? { last_sent_at: now, last_success_at: now, last_error: null, consecutive_failures: 0 } : { last_error: result.error || null, ...(retryable || result.status === 'failed' || result.status === 'uncertain' ? { last_failure_at: now, consecutive_failures: attempts + 1 } : {}) }) }).eq('id', schedule.id));
}

export async function blockTelegramRun(client: any, runId: string, error: any, { lock = null }: any = {}) {
  const run = await checked(client.from('report_schedule_runs').select('id,status,last_error,lock_token,locked_at').eq('id', runId).single());
  if (run.status === 'sent' || run.status === 'processing' && run.lock_token !== lock && Date.parse(run.locked_at) > Date.now() - 600000) {
    return { runId, status: run.status, success: run.status === 'sent', error: run.last_error, alreadyProcessed: true };
  }
  const deliveries = await checked(client.from('report_deliveries').select('telegram_parts').eq('run_id', runId).eq('channel', 'telegram'));
  const ambiguous = deliveries.some((d: any) => d.telegram_parts?.some((p: any) => ['inflight','uncertain'].includes(p.state)));
  const status = ambiguous ? 'uncertain' : 'blocked';
  const code = ambiguous ? 'TELEGRAM_RESPONSE_UNKNOWN' : safeReportError(error);
  const mutation = client.from('report_schedule_runs').update({ status, last_error: code, finished_at: new Date().toISOString(), locked_at: null, lock_token: null }).eq('id', runId).eq('status', run.status);
  const updated = await checked((run.lock_token ? mutation.eq('lock_token', run.lock_token) : mutation.is('lock_token', null)).select('id'));
  if (!updated.length) return { runId, status: run.status, success: false, alreadyProcessed: true };
  await checked(client.from('report_deliveries').update({ status, delivery_state: status, error_message: code }).eq('run_id', runId).neq('status', 'sent'));
  return { runId, status, success: false, error: code };
}

