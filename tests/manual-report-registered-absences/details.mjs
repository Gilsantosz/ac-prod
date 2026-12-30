import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const block = (text, start, end = 'END $$;') => text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)) + end.length);

// 20261230120000 (banco de horas) e 20261230121000 (o que aconteceu na ausência, lote por etapa), sobre o mesmo
// banco isolado do relatório manual. Só nomes fictícios.
export async function absenceDetailsChecks({ db, uid, lsm, cs, rh, pa, cell, employment, scope, scalar, rpc, eq, denied }) {
  const owner = () => db.exec('RESET ROLE');
  const files = await readdir(new URL('../../supabase/migrations/', import.meta.url));
  const migrationOf = suffix => read(`../../supabase/migrations/${files.find(name => name.endsWith(suffix))}`);
  await owner();
  // Dependências mínimas das fontes automáticas, no estado em que estão na produção.
  await db.exec(`
    CREATE OR REPLACE FUNCTION private.telegram_service_guard() RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE OR REPLACE FUNCTION public.telegram_manual_report_v1(p_date date) RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT jsonb_build_object('id',id,'revision',revision,'updated_at',updated_at,'report',body-'absences') FROM private.manual_daily_reports WHERE sector_id='${lsm}' AND productive_date=p_date $$;
    CREATE OR REPLACE FUNCTION public.report_message_recipient_cells_v1(p_actor uuid,p_sector uuid,p_profile uuid,p_contact uuid) RETURNS text[] LANGUAGE sql STABLE AS $$
      SELECT array_agg(c.name) FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=p_sector AND c.active $$;
    CREATE OR REPLACE FUNCTION private.recipient_report_cell_allowed_v1(p_name text,p_cells text[],p_registry text[]) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$ SELECT p_name=ANY(p_cells) $$;
    CREATE OR REPLACE FUNCTION private.report_lots_in_operation_v1(p_sector uuid,p_date date) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT jsonb_build_array(
      jsonb_build_object('batch_id','${uid(930001)}','code','90001','cells','[]'::jsonb,'planned',100,'completed',40),
      jsonb_build_object('batch_id','${uid(930002)}','code','90002','cells','[]'::jsonb,'planned',50,'completed',0)) $$;
    CREATE OR REPLACE FUNCTION public.get_lot_route_stage_progress(p_batch_id uuid) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
      IF p_batch_id='${uid(930002)}' THEN RAISE EXCEPTION 'SECTOR_GLOBAL_AGGREGATE_FORBIDDEN'; END IF;
      RETURN jsonb_build_object('batch_id',p_batch_id,'batch_stages',jsonb_build_array(jsonb_build_object('stage_code','cut','stage_label','Corte','required_pieces',100,'traceable_completed_pieces',60,'effective_completed_pieces',70,'replacement_pending_pieces',2))); END $$;
    CREATE TABLE IF NOT EXISTS public.cap_shift_templates(sector_id uuid,code text,starts time,ends time,active boolean);
    INSERT INTO public.cap_shift_templates VALUES('${lsm}','T1','06:00','14:45',true),('${lsm}','T2','14:15','23:00',true),('${lsm}','T3','22:45','06:15',true);
  `);
  await db.exec(await migrationOf('_report_delivery_absences_v1.sql'));
  for (const suffix of ['_report_lots_in_operation_v1.sql', '_report_lots_open_v1.sql']) {
    const sql = await migrationOf(suffix);
    for (const name of ['public.telegram_manual_report_v3(', 'public.report_recipient_manual_source_v3(']) if (sql.includes(`CREATE OR REPLACE FUNCTION ${name}`)) await db.exec(block(sql, `CREATE OR REPLACE FUNCTION ${name}`));
  }
  await db.exec(await migrationOf('_manual_report_production_lots_v1.sql'));
  const timecards = await migrationOf('_timecard_imports_history_v1.sql');
  await db.exec(block(timecards, 'CREATE TABLE public.hr_timecard_imports', ');\n'));
  const sectorGuard = timecards.slice(timecards.search(/CREATE (OR REPLACE )?FUNCTION private\.timecard_sector/));
  const quote = sectorGuard.match(/AS (\$\w*\$)/)[1];
  await db.exec(sectorGuard.slice(0, sectorGuard.indexOf(quote, sectorGuard.indexOf(quote) + quote.length) + quote.length) + ';');

  const sources = ['private.manual_report_registered_absences(uuid,date)', 'private.report_delivery_absences_v1(uuid,date)', 'public.telegram_manual_report_v2(date,boolean)', 'public.telegram_manual_report_v3(date,boolean)',
    'public.report_recipient_manual_source_v2(uuid,uuid,uuid,uuid,date,text[],text[])', 'public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[])', 'private.hr_command(uuid,text,text,jsonb,integer)'];
  const hashes = () => scalar(`SELECT jsonb_agg(md5(prosrc)||coalesce(proacl::text,'') ORDER BY oid) FROM pg_proc WHERE oid=ANY($1::text[]::regprocedure[]::oid[])`, [sources]);
  const before = await hashes();
  const bank = { up: await read('../../supabase/migrations/20261230120000_absence_time_bank_v1.sql'), down: await read('../../supabase/rollbacks/20261230120000_absence_time_bank_v1.sql') };
  const details = { up: await read('../../supabase/migrations/20261230121000_report_absence_details_and_lot_stages_v1.sql'), down: await read('../../supabase/rollbacks/20261230121000_report_absence_details_and_lot_stages_v1.sql') };

  await denied(() => db.exec(details.up), /REPORT_DETAILS_TIME_BANK_MISSING/); await db.exec('ROLLBACK');
  await scope();
  const plain = (await rpc('2001-03-09')).registered_absences;
  await owner();
  await db.exec(bank.up); await db.exec(details.up);
  const installed = await hashes();
  await denied(() => db.exec(bank.down), /TIME_BANK_STILL_IN_USE/); await db.exec('ROLLBACK');
  await db.exec(details.down); await db.exec(bank.down);
  eq(await hashes(), before, 'both rollbacks restore every function byte by byte');
  await db.exec(bank.up); await db.exec(details.up);
  eq(await hashes(), installed, 'reinstall is repeatable');
  for (const role of ['anon', 'authenticated', 'service_role']) for (const name of ['private.report_absence_occurrences_v1(uuid,date,jsonb,text,uuid)', 'private.registered_absence_projection_v1(uuid,date,boolean)', 'private.report_selected_lots_v1(uuid,date,jsonb,boolean)', 'private.report_lot_stages_v1(uuid)', 'private.report_lot_stages_wanted_v1(uuid,date)'])
    eq(await scalar(`SELECT has_function_privilege('${role}','${name}','EXECUTE')`), false, `${role} cannot call ${name}`);
  eq([await scalar("SELECT has_function_privilege('anon','public.get_time_bank_v1()','EXECUTE')"), await scalar("SELECT has_function_privilege('authenticated','public.get_time_bank_v1()','EXECUTE')")], [false, true], 'launches only for signed in users');
  await scope();
  const { details: described, ...sameAsBefore } = (await rpc('2001-03-09')).registered_absences;
  eq(sameAsBefore, plain, 'the rows the report saves stay byte-identical');
  eq(Object.keys(described).sort(), plain.rows.map(row => row.id).sort(), 'every row has its details');

  // ------------------------------------------------ o que aconteceu, contra o horário do turno
  await owner();
  const shift = async (id, day, name = '2º Turno') => db.query("INSERT INTO public.hr_allocations(id,sector_id,employee_id,employment_id,cell_id,cell_name,shift,valid_from,valid_until) VALUES($1,$2,$3,$4,$5,'Corte',$6,$7,$7)", [uid(id), lsm, pa.id, employment, cell, name, day]);
  const absence = async (id, start, end, { type = 'falta_parcial', bankMinutes = null, returnAt = null } = {}) => db.query("INSERT INTO public.hr_absences(id,sector_id,employee_id,employment_id,starts_at,ends_at,type,status,time_bank_minutes,expected_return_at) VALUES($1,$2,$3,$4,$5,$6,$7,'confirmed',$8,$9)",
    [uid(id), lsm, pa.id, employment, start, end, type, bankMinutes, returnAt]);
  const at = (day, time) => `2001-06-${day}T${time}:00-03:00`;
  const happened = async day => { await scope(); const value = (await rpc(`2001-06-${day}`)).registered_absences; await owner(); return value.rows.flatMap(row => value.details[row.id].occurrences); };
  const cases = [
    ['01', [['14:15', '15:30']], [{ kind: 'atraso', from: '14:15', until: '15:30', minutes: 75 }], 'late arrival with the hour and the time away'],
    ['02', [['13:00', '15:30']], [{ kind: 'atraso', from: '14:15', until: '15:30', minutes: 75 }], 'only the part inside the shift counts'],
    ['03', [['14:30', '15:30']], [{ kind: 'atraso', from: '14:30', until: '15:30', minutes: 60 }], 'a few minutes after the start is still a late arrival'],
    ['04', [['21:00', '23:00']], [{ kind: 'saida_antecipada', from: '21:00', until: '23:00', minutes: 120 }], 'early exit'],
    ['05', [['17:00', '18:30']], [{ kind: 'parcial', from: '17:00', until: '18:30', minutes: 90 }], 'hours in the middle of the shift'],
    ['06', [['08:00', '09:00']], [{ kind: 'parcial', from: '08:00', until: '09:00', minutes: 60 }], 'hours outside the shift are shown as launched'],
    ['07', [['14:15', '15:00'], ['22:00', '23:00']], [{ kind: 'atraso', from: '14:15', until: '15:00', minutes: 45 }, { kind: 'saida_antecipada', from: '22:00', until: '23:00', minutes: 60 }], 'two events of the same person on the same day'],
  ];
  let serial = 940000;
  for (const [day, times, expected, label] of cases) {
    await shift(++serial, `2001-06-${day}`);
    for (const [from, until] of times) await absence(++serial, at(day, from), at(day, until));
    eq(await happened(day), expected, label);
  }
  await shift(++serial, '2001-06-08');
  await absence(++serial, at('08', '14:15'), at('08', '23:00'), { type: 'falta', bankMinutes: 480 });
  eq(await happened('08'), [{ kind: 'falta', from: '14:15', until: '23:00', minutes: 525, time_bank: 480 }], 'whole shift on the time bank keeps the minutes taken from the balance');
  await shift(++serial, '2001-06-11'); await shift(++serial, '2001-06-12');
  await absence(++serial, at('11', '14:15'), at('12', '23:00'), { type: 'falta', bankMinutes: 960 });
  eq((await happened('12')).map(({ kind, minutes, time_bank }) => [kind, minutes, time_bank]), [['falta', undefined, 0]], 'several days: only the mark, the minutes belong to the whole period');
  await shift(++serial, '2001-06-14');
  await absence(++serial, at('14', '00:00'), null, { type: 'afastamento', returnAt: at('20', '14:15') });
  eq(await happened('14'), [{ kind: 'afastamento', return_on: '2001-06-20' }], 'leave with the expected return');
  await db.query('DELETE FROM public.hr_absences WHERE id=$1', [uid(serial)]);
  await db.query("UPDATE public.cap_shift_templates SET active=false WHERE code='T2'");
  eq(await happened('01'), [{ kind: 'parcial', from: '14:15', until: '15:30', minutes: 75 }], 'without the shift hours the interval is shown, never guessed as late');
  await db.query("UPDATE public.cap_shift_templates SET active=true WHERE code='T2'");

  // ------------------------------------------------ mensagens automáticas
  // As fontes não têm usuário: quem está na conexão não vê ninguém da equipe, e mesmo assim a lista sai completa.
  const service = async fn => {
    await owner();
    const profile = await scalar('SELECT access_scope FROM public.profiles WHERE id=$1', [rh]);
    await db.query('UPDATE public.profiles SET access_scope=$2 WHERE id=$1', [rh, JSON.stringify({ people_teams: { [lsm]: { mode: 'assigned', employee_ids: [], shifts: [], cell_ids: [] } } })]);
    try { return await fn(); } finally { await db.query('UPDATE public.profiles SET access_scope=$2 WHERE id=$1', [rh, JSON.stringify(profile)]); }
  };
  const telegram = day => service(() => scalar('SELECT public.telegram_manual_report_v3($1::date,true)', [`2001-06-${day}`]));
  const recipient = (day, cells) => service(() => scalar('SELECT public.report_recipient_manual_source_v3(NULL,$1,NULL,NULL,$2,$3,$4)', [lsm, `2001-06-${day}`, cells, ['1º Turno', '2º Turno', '3º Turno']]));
  const allCells = await scalar('SELECT array_agg(c.name ORDER BY c.name) FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=$1 AND c.active', [lsm]);
  const seen = source => source.absences.map(item => [item.name, item.cell_name, item.shift, item.type, item.occurrences]);
  const late = [[pa.name, 'Corte', '2º Turno', 'parcial', [{ kind: 'atraso', from: '14:15', until: '15:30', minutes: 75 }]]];
  eq(seen(await telegram('01')), late, 'no saved report: the registered absence reaches Telegram, as in the preview');
  eq(seen(await recipient('01', allCells)), late, 'and WhatsApp');
  await scope();
  const empty = await rpc('2001-06-01', { date: '2001-06-01', shift: '2º Turno', supervisors: {}, rows: [], absences: [], notes: '' }, 0);
  eq((await telegram('01')).absences, [], 'taken out of the report on purpose stays out');
  await db.query("UPDATE public.hr_absences SET created_at=now()+interval '1 minute' WHERE starts_at=$1", [at('01', '14:15')]);
  eq(seen(await telegram('01')), late, 'registered after the last save: it enters');
  await db.query("UPDATE public.hr_absences SET created_at=now()-interval '1 day' WHERE starts_at=$1", [at('01', '14:15')]);
  await scope();
  const rows = (await rpc('2001-06-01')).registered_absences.rows;
  const saved = await rpc('2001-06-01', { ...empty.report, absences: rows, lotStages: true, productionLots: [{ batch_id: uid(930002), code: '90002' }, { batch_id: uid(930001), code: '90001' }] }, empty.revision);
  eq(saved.report.absences, rows, 'the saved row keeps the reference only');
  const full = await telegram('01');
  eq(seen(full), late, 'saved reference: type and hour come from the registry, once');
  eq([full.lotStages, full.productionLots], [true, [{ code: '90002' }, { code: '90001', stages: [{ stage_code: 'cut', required_pieces: 100, completed_pieces: 70, replacement_pending_pieces: 2 }] }]], 'selected lots with the stages; a failing lot goes without them');
  eq((await recipient('01', allCells)).productionLots, full.productionLots, 'recipient of every cell gets the stages');
  eq((await recipient('01', ['Corte'])).productionLots, [], 'recipient of one cell does not');
  await db.exec('ALTER TABLE public.hr_allocations RENAME COLUMN valid_until TO valid_until_hidden');
  eq(seen(await telegram('01')), late, 'a failure reading the registry never holds the report back: the saved list goes');
  await db.exec('ALTER TABLE public.hr_allocations RENAME COLUMN valid_until_hidden TO valid_until');

  // ------------------------------------------------ banco de horas no comando de sempre
  await owner();
  await db.query("UPDATE public.profiles SET permissions=permissions||'{\"manage_people_schedules\":true}' WHERE id=$1", [rh]);
  await scope();
  const command = (payload, operation = 'save', revision = 0) => scalar('SELECT public.hr_command_v1($1,$2,$3,$4,$5)', [crypto.randomUUID(), 'absence', operation, JSON.stringify(payload), revision]);
  const body = { employment_id: employment, type: 'falta_parcial', starts_at: at('25', '14:15'), ends_at: at('25', '15:30'), status: 'confirmed' };
  const balances = () => scalar('SELECT public.get_time_bank_v1()');
  const launches = async () => (await balances()).launches;
  eq(await balances(), { import: null, links: {}, cards: [], launches: [] }, 'no sheet loaded: no balance and nothing to deduct from');
  // Folha carregada em 01/07 até 20/06: o saldo vale até 20/06. Cartão sem saldo fica de fora; o resto da folha não sai.
  const sheet = uid(960001), card = (code, to, balance, extra = {}) => ({ id: `${code}|${to}`, employee: { code, name: `PESSOA ${code}` }, period: { from: '2001-05-21', to }, totals: { bank_balance: balance }, days: [{ secret: 'PRIVATE_DAY' }], ...extra });
  await owner();
  await db.query(`INSERT INTO public.hr_timecard_imports(id,sector_id,request_id,kind,employees,payload,state,created_by,created_at) VALUES($1,$2,$3,'banco',3,$4,$5,$6,'2001-07-01T12:00:00Z')`,
    [sheet, lsm, crypto.randomUUID(), JSON.stringify({ cards: [card('0101', '2001-06-20', 1500), card('0102', '2001-07-31', -90), card('0103', '2001-06-20', null)] }), JSON.stringify({ links: { '0102|2001-07-31': pa.id }, launched: { secret: 'PRIVATE_STATE' } }), rh]);
  await scope();
  const loaded = await balances();
  eq(loaded, { import: { id: sheet, loaded_on: '2001-07-01' }, links: { '0102|2001-07-31': pa.id }, launches: [], cards: [
    { id: '0101|2001-06-20', code: '0101', name: 'PESSOA 0101', balance: 1500, as_of: '2001-06-20' },
    { id: '0102|2001-07-31', code: '0102', name: 'PESSOA 0102', balance: -90, as_of: '2001-06-30' }] }, 'balances only, valid until the end of the period or the eve of the load');
  assert.doesNotMatch(JSON.stringify(loaded), /PRIVATE_/);
  for (const [value, label] of [[0, 'zero'], [-5, 'negative'], [76, 'more than the time away'], ['1h', 'text']]) await denied(() => command({ ...body, time_bank_minutes: value }), /HR_TIME_BANK_INVALID/, label);
  const first = (await command({ ...body, time_bank_minutes: 75 })).record;
  eq([first.type, first.time_bank_minutes], ['falta_parcial', 75], 'type kept, minutes stored');
  eq(await launches(), [{ id: first.id, employee_id: pa.id, type: 'falta_parcial', day: '2001-06-25', minutes: 75 }], 'the launch leaves the balance');
  await owner();
  await db.query("UPDATE public.hr_timecard_imports SET payload=jsonb_set(jsonb_set(payload,'{cards,0,period,to}','\"2001-06-25\"'),'{cards,1,period,to}','\"2001-06-28\"') WHERE id=$1", [sheet]);
  await scope();
  eq(await launches(), [], 'the day already in the sheet is not deducted again');
  await owner();
  await db.query("UPDATE public.hr_timecard_imports SET payload=jsonb_set(payload,'{cards,0,period,to}','\"2001-06-24\"') WHERE id=$1", [sheet]);
  await scope();
  eq((await launches()).length, 1, 'a sheet that ends the day before leaves the launch to deduct');
  const kept = (await command({ id: first.id, ends_at: at('25', '15:45') }, 'save', first.revision)).record;
  eq(kept.time_bank_minutes, 75, 'an edit that does not send the field keeps it');
  const common = (await command({ id: first.id, time_bank_minutes: null }, 'save', kept.revision)).record;
  eq([common.time_bank_minutes, await launches()], [null, []], 'back to an ordinary absence returns the balance');
  const again = (await command({ id: first.id, time_bank_minutes: 60 }, 'save', common.revision)).record;
  await command({ id: first.id }, 'cancel', again.revision);
  eq(await launches(), [], 'cancelling returns the balance');
  const leave = (await command({ ...body, type: 'afastamento', time_bank_minutes: 60, starts_at: at('27', '00:00'), ends_at: at('28', '00:00') })).record;
  eq(leave.time_bank_minutes, null, 'a leave never takes from the time bank');
  await command({ id: leave.id }, 'cancel', leave.revision);
  await scope(rh, cs);
  eq(await balances().then(value => value.import, () => null), null, 'the balance of one sector never appears in another');
  await owner();
  await db.query("UPDATE public.profiles SET permissions=permissions-'manage_people_schedules' WHERE id=$1", [rh]);
}
