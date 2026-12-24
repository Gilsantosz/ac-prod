// Tipos de relatório, dias da semana, envio único e espera pelo lançamento, contra o banco real
// (PGlite). Reaproveita a base sintética de database.test.mjs. Nenhum nome ou número é real.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { prepareTelegramBatch, deliverTelegramBatch } from '../../supabase/functions/_shared/reportDistribution.ts';
import { finishTelegramSchedule } from '../../supabase/functions/_shared/telegramReportsCore.ts';
import { addDays, localDate, nextScheduleRun, resolveReportPeriod } from '../../supabase/functions/_shared/reportTime.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
globalThis.__REPORT_AFTER_DATABASE_TESTS = async (db, { A, B, admin, viewer, scope, client }) => {
  let checks = 0;
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
  const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const denied = async (sql, args, code) => { await assert.rejects(() => db.query(sql, args), new RegExp(code)); checks++; };
  await db.exec('RESET ROLE');
  await db.exec(`ALTER TABLE public.report_schedules ADD COLUMN IF NOT EXISTS days_of_week smallint[], ADD COLUMN IF NOT EXISTS paused_reason text, ADD COLUMN IF NOT EXISTS consecutive_failures int DEFAULT 0,
    ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz, ADD COLUMN IF NOT EXISTS last_success_at timestamptz, ADD COLUMN IF NOT EXISTS last_failure_at timestamptz, ADD COLUMN IF NOT EXISTS last_error text;
    CREATE OR REPLACE VIEW sector_workspace.report_schedules WITH(security_barrier=true,security_invoker=true) AS SELECT r.* FROM public.report_schedules r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'report_schedules',to_jsonb(r));
    CREATE OR REPLACE VIEW public.ws_data_report_schedules WITH(security_barrier=true,security_invoker=true) AS SELECT * FROM sector_workspace.report_schedules;
    ALTER TABLE public.production_entries ADD COLUMN IF NOT EXISTS date date, ADD COLUMN IF NOT EXISTS shift text, ADD COLUMN IF NOT EXISTS approval_status text, ADD COLUMN IF NOT EXISTS pieces_quantity numeric,
     ADD COLUMN IF NOT EXISTS edge_meters numeric, ADD COLUMN IF NOT EXISTS sheet_count numeric, ADD COLUMN IF NOT EXISTS covers_quantity numeric;
    CREATE TRIGGER trg_report_schedule_next_run BEFORE INSERT OR UPDATE OF time_local,frequency,timezone,next_run_at ON public.report_schedules FOR EACH ROW EXECUTE FUNCTION public.set_report_schedule_next_run();`.replace('CREATE TRIGGER', `CREATE OR REPLACE FUNCTION public.set_report_schedule_next_run() RETURNS trigger LANGUAGE plpgsql AS $f$BEGIN IF TG_OP='INSERT' OR NEW.next_run_at IS NULL THEN NEW.next_run_at:=now()+interval '1 day'; END IF; RETURN NEW; END$f$; CREATE TRIGGER`));
  const bordo = (await one("INSERT INTO public.cells(id,name) VALUES(gen_random_uuid(),'Bordo LSM') RETURNING id")).id;
  await db.query('INSERT INTO public.sector_cells(sector_id,cell_id) VALUES($1,$2) ON CONFLICT(cell_id) DO UPDATE SET sector_id=EXCLUDED.sector_id', [A, bordo]);
  const version = (await one('SELECT token_version FROM private.telegram_report_config')).token_version;
  await db.query('SET session_replication_role=replica');
  await db.query('UPDATE public.telegram_destinations SET active=true,tested_at=now(),verified_at=now(),link_verified_at=now(),token_version=$1 WHERE profile_id IS NOT NULL', [version]);
  await db.query('RESET session_replication_role');
  // Dados anteriores ficam fora desta verificação.
  await db.exec('SET session_replication_role=replica; UPDATE public.report_schedules SET enabled=false; RESET session_replication_role;');
  const claimBody = () => one("SELECT pg_get_functiondef('public.claim_due_report_schedules(text,interval)'::regprocedure) AS body");
  const before = (await claimBody()).body;
  const migration = await read('../../supabase/migrations/20261224020000_telegram_schedule_types_v1.sql');
  await db.exec(migration);
  await assert.rejects(() => db.exec(migration)); checks++;
  await db.exec('ROLLBACK');
  for (const name of ['private.telegram_next_run_v1(text,time,smallint[],text,timestamptz)', 'private.telegram_waiting_production_v1(uuid,timestamptz)', 'public.claim_due_report_schedules(text,interval)']) {
    for (const role of ['anon', 'authenticated']) eq((await one('SELECT has_function_privilege($1,$2,$3) AS allowed', [role, name, 'EXECUTE'])).allowed, false, `${name} ${role}`);
  }

  // Dias escolhidos: banco e servidor chegam ao mesmo horário.
  for (const [days, after] of [[[1, 2, 3, 4, 5, 6], '2026-12-26T23:30:00-03:00'], [[6], '2026-12-26T23:15:00-03:00'], [[6], '2026-12-26T23:14:59-03:00'], [[0], '2026-12-23T21:00:00-03:00']]) {
    const sql = (await one("SELECT private.telegram_next_run_v1('weekly','23:15',$1::smallint[],NULL,$2) AS next", [days, after])).next;
    eq(new Date(sql).toISOString(), nextScheduleRun({ frequency: 'weekly', time_local: '23:15:00', days_of_week: days }, { after }).toISOString());
  }
  eq(new Date((await one("SELECT private.telegram_next_run_v1('once','07:00',NULL,'2026-12-24',now()) AS next")).next).toISOString(), '2026-12-24T10:00:00.000Z');

  await scope(A);
  const cells = (await db.query('SELECT name FROM public.ws_data_cells ORDER BY name')).rows.map(row => row.name);
  await db.query('UPDATE public.profiles SET managed_cells=$2,report_delivery_enabled=true WHERE id=$1', [viewer, cells]);
  const base = { channel: 'telegram', format: 'text', report_type: 'daily_production', frequency: 'daily', time_local: '23:15', timezone: 'America/Sao_Paulo', period_mode: 'current_day', shift_filter: ['2º Turno'], cell_filter: [], recipient_profile_ids: [viewer, admin], created_by: admin, enabled: false, send_when_empty: false, filter_snapshot: {} };
  const insert = async values => {
    const row = { ...base, ...values }, keys = Object.keys(row);
    return (await one(`INSERT INTO public.report_schedules(${keys.join(',')}) VALUES(${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, Object.values(row))).id;
  };
  const load = id => one('SELECT * FROM public.report_schedules WHERE id=$1', [id]);
  const sql = "INSERT INTO public.report_schedules(name,channel,format,report_type,frequency,recipient_profile_ids,created_by,enabled,days_of_week,filter_snapshot,period_mode) VALUES('x',$1,$2,$3,$4,$5,$6,false,$7,$8,'current_day')";
  await denied(sql, ['telegram', 'text', 'daily_production', 'weekly', [admin], admin, null, {}], 'telegram_schedule_format|REPORT_CONFIGURATION_INVALID');
  await denied(sql, ['telegram', 'text', 'daily_production', 'weekly', [admin], admin, [7], {}], 'telegram_schedule_format|REPORT_CONFIGURATION_INVALID');
  await denied(sql, ['telegram', 'text', 'daily_production', 'once', [admin], admin, null, {}], 'telegram_schedule_format');
  await denied(sql, ['telegram', 'text', 'daily_production', 'monthly', [admin], admin, null, {}], 'telegram_schedule_format');
  await denied(sql, ['telegram', 'text', 'oee', 'daily', [admin], admin, null, {}], 'telegram_schedule_format');
  await denied(sql, ['email', 'pdf', 'lot_progress', 'daily', [admin], admin, null, {}], 'report_type_check');
  await denied(sql, ['email', 'pdf', 'daily_production', 'once', [admin], admin, null, { run_date: '2026-12-24' }], 'frequency_check');
  const alerts = await insert({ name: 'Alertas', report_type: 'production_alerts', frequency: 'weekly', days_of_week: [1, 2, 3, 4, 5, 6] });
  eq([1, 2, 3, 4, 5, 6].includes(new Date(new Date((await load(alerts)).next_run_at).getTime() - 10800000).getUTCDay()), true, 'o gatilho respeita os dias');

  // Espera pelo lançamento: a agenda vence, não cria execução nem perde o horário original.
  const now = new Date(Math.floor(Date.now() / 1000) * 1000), due = new Date(now.getTime() - 3600000), productive = localDate(due);
  const waiting = await insert({ name: 'Fechamento que espera', filter_snapshot: { wait_for_production: true } });
  const legacy = await insert({ name: 'Agenda de antes' });
  const arm = async (id, at = due) => { await db.query('UPDATE public.report_schedules SET enabled=true,next_run_at=$2 WHERE id=$1', [id, at.toISOString()]); };
  const claim = async token => (await db.query('SELECT * FROM public.claim_due_report_schedules($1)', [token])).rows.map(row => row.schedule_id);
  await arm(waiting); await arm(legacy);
  eq(await claim('t1'), [legacy], 'sem a opção nada muda; com ela, espera');
  eq((await one('SELECT count(*)::int AS n FROM public.report_schedule_runs WHERE schedule_id=$1', [waiting])).n, 0);
  eq(+new Date((await load(waiting)).next_run_at), +due);
  await db.query('UPDATE public.report_schedules SET enabled=false WHERE id=$1', [legacy]);
  const entry = async values => {
    const row = { cell: 'Corte LSM', date: productive, shift: '2º Turno', produced: 10, approval_status: 'valid', ...values }, keys = Object.keys(row);
    return (await one(`INSERT INTO public.production_entries(${keys.join(',')}) VALUES(${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, Object.values(row))).id;
  };
  await entry({ shift: '1º Turno' }); await entry({ approval_status: 'pending' }); await entry({ produced: 0 }); await entry({ date: addDays(productive, -1) });
  await scope(B); await entry({ cell: 'Corte CS' }); await scope(A);
  eq(await claim('t2'), [], 'outro turno, dado não aprovado, quantidade zero, outro dia e outro setor não liberam');
  await db.query("UPDATE public.report_schedules SET cell_filter=ARRAY['Bordo LSM'] WHERE id=$1", [waiting]);
  await entry({});
  eq(await claim('t3'), [], 'célula fora do envio não libera');
  await db.query("UPDATE public.report_schedules SET cell_filter='{}' WHERE id=$1", [waiting]);
  eq(await claim('t4'), [waiting], 'o lançamento libera');
  eq(+new Date((await one('SELECT scheduled_for FROM public.report_schedule_runs WHERE schedule_id=$1', [waiting])).scheduled_for), +due, 'a data produtiva continua a do horário original');
  await db.query('UPDATE public.report_schedules SET enabled=false WHERE id=$1', [waiting]);
  const limit = await insert({ name: 'Passou do limite', cell_filter: ['Bordo LSM'], filter_snapshot: { wait_for_production: true } });
  await arm(limit, new Date(now.getTime() - 19.9 * 3600000)); eq(await claim('t5'), []);
  await arm(limit, new Date(now.getTime() - 20.1 * 3600000)); eq(await claim('t6'), [limit], 'depois de 20 horas segue e registra');
  await db.query('UPDATE public.report_schedules SET enabled=false,send_when_empty=true WHERE id=$1', [limit]);
  await arm(limit); eq(await claim('t7'), [limit], 'quem envia mesmo vazio não espera');
  await db.query('UPDATE public.report_schedules SET enabled=false WHERE id=$1', [limit]);

  // Uma agenda cujo destinatário perdeu o acesso não segura as outras.
  const broken = await insert({ name: 'Destinatário sem acesso', recipient_profile_ids: [viewer] });
  await arm(broken); eq(await claim('b1'), [broken]);
  await db.query("UPDATE public.report_schedule_runs SET status='blocked' WHERE schedule_id=$1", [broken]);
  await db.query('UPDATE public.profiles SET report_delivery_enabled=false WHERE id=$1', [viewer]);
  await db.query('UPDATE public.report_schedules SET next_run_at=$2,recipient_profile_ids=ARRAY[$3::uuid],enabled=true WHERE id=$1', [legacy, new Date(+due + 1000).toISOString(), admin]);
  eq(await claim('b2'), [legacy]);
  await db.query('UPDATE public.profiles SET report_delivery_enabled=true WHERE id=$1', [viewer]);
  await db.query('UPDATE public.report_schedules SET enabled=false WHERE id=ANY($1)', [[broken, legacy]]);

  // Envio único: roda uma vez, espera a retomada do Telegram e se desativa sozinho.
  const runDate = productive;
  const once = await insert({ name: 'Uma vez', frequency: 'once', time_local: '07:00', filter_snapshot: { run_date: runDate } });
  eq(new Date((await load(once)).next_run_at).toISOString(), new Date(`${runDate}T10:00:00Z`).toISOString());
  await arm(once); eq(await claim('t8'), [once]);
  const status = value => db.query("UPDATE public.report_schedule_runs SET status=$2,next_retry_at=now()+interval '1 hour' WHERE schedule_id=$1", [once, value]);
  await status('retry_wait'); eq(await claim('t9'), []); eq((await load(once)).enabled, true);
  await finishTelegramSchedule(client, await load(once), { status: 'retry_wait', error: 'TELEGRAM_RATE_LIMIT' }); eq((await load(once)).enabled, true);
  await status('sent'); eq(await claim('t10'), []); eq((await load(once)).enabled, false);
  await db.query('UPDATE public.report_schedules SET enabled=true WHERE id=$1', [once]);
  await finishTelegramSchedule(client, await load(once), { status: 'sent' });
  eq([(await load(once)).enabled, Boolean((await load(once)).last_sent_at)], [false, true]);
  // Falha de leitura do banco: tenta de novo sem trocar o dia relatado.
  await arm(waiting, new Date(now.getTime() - 30 * 3600000));
  await finishTelegramSchedule(client, await load(waiting), { status: 'blocked', error: 'REPORT_QUERY_INCOMPLETE' });
  eq(+new Date((await load(waiting)).next_run_at), now.getTime() - 30 * 3600000 + 1000);
  await finishTelegramSchedule(client, await load(waiting), { status: 'sent' });
  eq(+new Date((await load(waiting)).next_run_at) > Date.now(), true);
  await db.query('UPDATE public.report_schedules SET enabled=false WHERE id=$1', [waiting]);

  // Lotes: consulta única por distribuição; quem não tem todas as células fica de fora sem travar.
  await db.query("UPDATE public.profiles SET managed_cells=ARRAY['Corte LSM'] WHERE id=$1", [viewer]);
  let reads = 0;
  const lotClient = { ...client, from: table => client.from(table), async rpc(name, args) {
    if (name === 'telegram_manual_report_v3') return { data: { lots: [{ batch_id: 'lote-a', imported_on: addDays(localDate(new Date()), -3) }] }, error: null };
    if (name !== 'report_recipient_lot_progress_v1') return client.rpc(name, args);
    reads++;
    eq([args.p_actor, args.p_profile, args.p_cells], [admin, admin, cells]);
    return { data: { schema_version: 'cometa_progress_v1', sector_id: A, sector_name: 'LSM', source_updated_at: null, scope_cells: cells, excluded_pending_batches: 0,
      lots: [{ batch_id: 'lote-a', general_lot_code: '27001', planned: 100, completed: 40 + reads }], orders: [{ batch_id: 'lote-a', order_number: '810001', load_code: '920001', planned: 100, completed: 40 + reads }],
      totals: { planned: 100, completed: 40 + reads, lot_count: 1, order_count: 1, load_count: 1 } }, error: null };
  } };
  const lots = await insert({ name: 'Lotes', report_type: 'lot_progress', shift_filter: ['1º Turno', '2º Turno', '3º Turno'], filter_snapshot: { lots_detail: 'summary' } });
  const context = { id: A, name: 'LSM', active: true };
  const batch = await prepareTelegramBatch(lotClient, await load(lots), context, { actor: admin });
  eq(reads, 1); eq(batch.runs.length, 2);
  const allowed = batch.runs.find(run => !run.report_snapshot.skipReason), blocked = batch.runs.find(run => run.report_snapshot.skipReason);
  eq(blocked.report_snapshot.skipReason, 'REPORT_LOT_FULL_SCOPE_REQUIRED');
  assert.doesNotMatch(blocked.report_snapshot.manualMessageText, /27001|810001/); checks++;
  assert.match(allowed.report_snapshot.manualMessageText, /Lote 27001 · faltam 59[\s\S]*Aberto há 3 dias · 41% pronto\n📋 Pedido 810001 · 🚚 Carga 920001: 59/); checks++;
  const sent = [];
  const transport = async (_url, init) => { const payload = JSON.parse(init.body); sent.push(payload); return new Response(JSON.stringify({ ok: true, result: { message_id: 7000 + sent.length, chat: { id: Number(payload.chat_id) } } }), { status: 200 }); };
  const delivered = await deliverTelegramBatch(lotClient, batch.parent, { actor: admin, manual: true, transport });
  eq([delivered.status, sent.length], ['sent', 1]);
  eq(sent[0].reply_markup, { inline_keyboard: [[{ text: 'Abrir lotes no LeoFlow', url: 'https://leoflow.net/consulta-pedidos' }]] });
  // Outra posição, outra prévia: a mensagem já enviada continua como estava.
  const later = await prepareTelegramBatch(lotClient, await load(lots), context, { actor: admin });
  eq(reads, 2); eq(later.runs.some(run => run.id === allowed.id), false);
  // Uma ocorrência automática repetida reaproveita o conteúdo congelado, sem nova consulta.
  const occurrence = (await one("INSERT INTO public.report_schedule_runs(schedule_id,channel,trigger_source,status,idempotency_key,scheduled_for) VALUES($1,'telegram','scheduled','processing','lotes-automatico',now()) RETURNING id", [lots])).id;
  const first = await prepareTelegramBatch(lotClient, await load(lots), context, { runId: occurrence });
  const replay = await prepareTelegramBatch(lotClient, await load(lots), context, { runId: occurrence });
  eq(reads, 3); eq(replay.runs.map(run => run.report_snapshot.manualMessageText), first.runs.map(run => run.report_snapshot.manualMessageText));

  // Alertas: mesma base canônica; sem nada a apontar, não envia.
  const period = resolveReportPeriod({ period_mode: 'previous_day' }, new Date(), { date: '2026-01-02' });
  const canonical = produced => ({ entries: [{ id: 'e', date: period.date, cell: 'Corte LSM', shift: '2º Turno', metric_unit: 'pieces', produced, scrap: 0, downtime: 0, approval_status: 'valid' }], goals: [{ id: 'g', date: period.date, cell_name: 'Corte LSM', shift: '2º Turno', metric_unit: 'pieces', target: 100 }], calendar: [], cells: cells.map(name => ({ name, active: true })) });
  await db.query('DELETE FROM public.report_schedules WHERE id=$1', [alerts]);
  const alert = await insert({ name: 'Alertas do turno', report_type: 'production_alerts', filter_snapshot: { include_chart: true } });
  const low = await prepareTelegramBatch(client, await load(alert), context, { actor: admin, override: { date: period.date }, canonicalData: canonical(40) });
  eq(low.runs.every(run => /ALERTAS PRODUTIVOS[\s\S]*40%/.test(run.report_snapshot.manualMessageText) && !run.report_snapshot.charts && !run.report_snapshot.skipReason), true);
  const fine = await insert({ name: 'Sem alertas', report_type: 'production_alerts', cell_filter: ['Corte LSM'] });
  const quiet = await prepareTelegramBatch(client, await load(fine), context, { actor: admin, override: { date: period.date }, canonicalData: canonical(120) });
  eq(quiet.runs.filter(run => run.report_snapshot.skipReason === 'REPORT_NO_ALERTS').length > 0, true);

  // Volta atrás: a reserva de agendas fica idêntica à anterior e as agendas novas, pausadas.
  await db.exec('RESET ROLE');
  const rollback = await read('../../supabase/rollbacks/20261224020000_telegram_schedule_types_v1.sql');
  await db.exec(rollback);
  eq((await claimBody()).body, before);
  eq((await one("SELECT count(*)::int AS n FROM public.report_schedules WHERE channel='telegram' AND (enabled OR frequency IN('weekly','once') OR report_type IN('lot_progress','production_alerts'))")).n, 0);
  await db.exec(migration); checks++;
  console.log(JSON.stringify({ telegram_schedule_types: 'passed', checks }));
};
await import('./database.test.mjs');
