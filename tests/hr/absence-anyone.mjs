import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Lançar ausência de qualquer pessoa: vínculo automático de quem vem do Operador, cadastro na hora de quem
// não está na lista e alcance de quem lança. Banco isolado, só nomes fictícios.
const read = path => readFile(new URL(`../../supabase/${path}/20261228160000_people_absence_anyone_v1.sql`, import.meta.url), 'utf8');

globalThis.__PEOPLE_AFTER_ADVISORY_TESTS = async (db, { uid, lsm, cs, rh }) => {
  let checks = 0, serial = 1200000;
  const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const denied = async (fn, pattern) => { await assert.rejects(fn, pattern); checks++; };
  const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
  const scope = async (user = rh, sector = lsm) => {
    await db.exec('RESET ROLE');
    await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)", [user, JSON.stringify({ 'x-client-info': `acprod-workspace/1/${sector}` })]);
    await db.exec('SET ROLE authenticated');
  };
  const owner = async (sql, args) => { await db.exec('RESET ROLE'); const value = await scalar(sql, args); await scope(current); return value; };
  let current = rh;
  const as = async user => { current = user; await scope(user); };
  const launch = (person, absence, request = uid(++serial)) => scalar('select public.register_absence_anyone_v1($1,$2,$3)', [request, JSON.stringify(person), JSON.stringify(absence)]);
  const day = (date, type = 'falta') => ({ type, starts_at: `${date}T03:00:00Z`, ends_at: `${date}T18:00:00Z`, status: 'confirmed' });
  const snapshot = () => scalar("select public.get_hr_workspace_v1('2036-01-01','2036-01-31')");
  const team = (user, value) => db.exec('RESET ROLE').then(() => db.query('update public.profiles set access_scope=$1 where id=$2', [JSON.stringify(value ? { people_teams: { [lsm]: value } } : {}), user]));

  // A regra de visão em vigor na produção é a que o rollback devolve.
  const rollback = await read('rollbacks'), migration = await read('migrations');
  await db.exec('RESET ROLE');
  const body = rollback.slice(rollback.indexOf('CREATE OR REPLACE FUNCTION private.hr_supervisor_can_view'));
  await db.exec(body.slice(0, body.indexOf('$$;') + 3));
  await db.query("update public.profiles set access_scope='{}',role='admin',active=true,permissions=permissions||'{\"manage_hr_records\":true,\"manage_people_schedules\":true}' where id=$1", [rh]);
  const employer = await scalar('select id from public.hr_employers where sector_id=$1 order by id limit 1', [lsm]);
  const addPerson = async (name, number, { active = true, source = 'operator_directory', link = false, sector = lsm, op = null } = {}) => {
    const id = uid(++serial);
    await db.query('insert into public.hr_employees(id,sector_id,name,corporate_id,employer_id,active,source,operator_id,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, sector, name, number, number ? employer : null, active, source, op, rh]);
    await db.query('insert into public.hr_employee_sectors(employee_id,sector_id) values($1,$2)', [id, sector]);
    if (link) await db.query("insert into public.hr_employments(sector_id,employee_id,employer_id,status,admission_date,created_by) values($1,$2,$3,'active','2030-01-01',$4)", [sector, id, employer, rh]);
    return id;
  };
  const before = { missing: await addPerson('Marcelo Exemplo', '700001'), linked: await addPerson('Lia Exemplo', '700002', { link: true }), inactive: await addPerson('Rui Inativo', '700003', { active: false }), manual: await addPerson('Base Manual', '700004', { source: 'manual' }) };
  const untouched = "select md5(jsonb_agg(to_jsonb(m) order by m.id)::text) from public.hr_employments m where not (m.source='operator_directory' and m.admission_date is null)";
  const oldLinks = await scalar(untouched);
  await db.exec(migration);

  // 1. Vínculo de referência
  eq(await scalar(untouched), oldLinks, 'existing links are preserved');
  const linkOf = id => scalar("select jsonb_agg(jsonb_build_object('status',status,'source',source,'admission',admission_date,'validation',validation_status)) from public.hr_employments where employee_id=$1", [id]);
  eq(await linkOf(before.missing), [{ status: 'pending', source: 'operator_directory', admission: null, validation: 'pending' }], 'person from the operator directory gets a link without an invented admission');
  eq((await linkOf(before.linked)).length, 1, 'no second link for who already has one');
  eq(await linkOf(before.inactive), null, 'inactive stays without a link');
  eq(await linkOf(before.manual), null, 'people from other sources are not touched');
  eq(await scalar("select count(*)::int from private.hr_record_revisions where operation='create_reference_link' and entity='employment'") > 0, true, 'creation is audited');
  const later = await addPerson('Nora Nova', '700005');
  eq((await linkOf(later)).length, 1, 'a new operator gets the link when saved');
  await db.query('update public.hr_employees set active=true where id=$1', [before.inactive]);
  eq((await linkOf(before.inactive)).length, 1, 'reactivated operator gets the link');
  await db.exec('BEGIN');
  const both = uid(++serial);
  await db.query("insert into public.hr_employees(id,sector_id,name,source,created_by) values($1,$2,'Com Vinculo Proprio','operator_directory',$3)", [both, lsm, rh]);
  await db.query('insert into public.hr_employee_sectors(employee_id,sector_id) values($1,$2)', [both, lsm]);
  await db.query("insert into public.hr_employments(sector_id,employee_id,status,admission_date,created_by) values($1,$2,'active','2031-01-01',$3)", [lsm, both, rh]);
  await db.exec('COMMIT');
  eq((await linkOf(both)).length, 1, 'own link in the same transaction is not duplicated');
  await as(rh);
  const missingLink = (await snapshot()).employments.find(row => row.employee_id === before.missing);
  const plain = await scalar("select public.hr_command_v1($1,'absence','save',$2,null)", [uid(++serial), JSON.stringify({ employment_id: missingLink.id, ...day('2036-01-04') })]);
  eq(plain.record.employee_id, before.missing, 'the listed person can be launched by the usual form');

  // 2. Sem cadastro: pessoa, vínculo e ausência juntos
  const cell = await owner("select c.id from public.cells c join public.sector_cells sc on sc.cell_id=c.id and sc.sector_id=$1 where c.name='Corte' limit 1", [lsm]);
  const request = uid(++serial);
  const first = await launch({ name: '  José   da Silva Avulso ', cell_id: cell, shift: '2' }, day('2036-01-05', 'falta_parcial'), request);
  eq([first.person.name, first.person.created, first.record.type, first.record.status], ['José da Silva Avulso', true, 'falta_parcial', 'confirmed']);
  eq(await launch({ name: '  José   da Silva Avulso ', cell_id: cell, shift: '2' }, day('2036-01-05', 'falta_parcial'), request).then(row => [row.record.id, row.person.created]), [first.record.id, false], 'retry returns the same record');
  eq(await owner("select source_details from public.hr_employees where id=$1", [first.person.id]), { shift: '2º Turno', cell_name: 'Corte' });
  const second = await launch({ name: 'JOSE DA SILVA AVULSO' }, day('2036-01-06'));
  eq([second.person.id, second.person.created], [first.person.id, false], 'same name without accent is the same person');
  await denied(() => launch({ name: 'jose da silva avulso' }, day('2036-01-06')), /HR_DUPLICATE_ABSENCE/);
  // Com mais de uma empresa no setor, a matrícula não tem dono certo; com uma só (o caso da produção), completa o cadastro.
  await denied(() => launch({ name: 'Outro Avulso', corporate_id: '700998' }, day('2036-01-09')), /HR_PERSON_EMPLOYER_REQUIRED/);
  await db.exec('RESET ROLE');
  const others = (await db.query('update public.hr_employers set sector_id=$1 where sector_id=$2 and id<>$3 returning id', [cs, lsm, employer])).rows.map(row => row.id);
  eq(others.length > 0, true, 'fixture has more than one employer');
  await scope(rh);
  const numbered = await launch({ name: 'José Numerado', corporate_id: '00700999', shift: '3º Turno' }, day('2036-01-07'));
  eq([numbered.person.created, numbered.person.corporate_id], [true, '00700999']);
  eq((await launch({ name: 'jose numerado', corporate_id: '700999' }, day('2036-01-08'))).person.id, numbered.person.id, 'leading zeros do not duplicate');
  eq((await launch({ name: 'José Numerado', corporate_id: '700998' }, day('2036-01-08'))).person.created, true, 'another number with the same name is another person');
  await denied(() => launch({ name: 'José Numerado' }, day('2036-01-09')), /HR_PERSON_AMBIGUOUS/);
  const named = await launch({ name: 'Bia Exemplo' }, day('2036-01-07'));
  const completed = await launch({ name: 'Bia Exemplo', corporate_id: '700997' }, day('2036-01-08'));
  eq([completed.person.id, completed.person.corporate_id, completed.person.created], [named.person.id, '700997', false], 'the number completes the record');
  await db.exec('RESET ROLE');
  await db.query('update public.hr_employers set sector_id=$1 where id=any($2::uuid[])', [lsm, others]);
  await scope(rh);
  await denied(() => launch({ name: 'Nome Trocado', corporate_id: '700002' }, day('2036-01-09')), /HR_PERSON_NUMBER_IN_USE/);
  eq((await launch({ name: 'lia exemplo' }, day('2036-01-09'))).person.id, before.linked, 'a registered name uses the registration');
  for (const [person, pattern] of [[{ name: 'ab' }, /HR_PERSON_NAME_REQUIRED/], [{ name: '12345' }, /HR_PERSON_NAME_REQUIRED/], [{ name: 'Ana Exemplo', corporate_id: '12A' }, /HR_PERSON_NUMBER_INVALID/],
    [{ name: 'Ana Exemplo', shift: '4º Turno' }, /HR_INVALID_COMMAND/], [{ name: 'Ana Exemplo', active: false }, /HR_INVALID_COMMAND/], [{ name: 'Ana Exemplo', cell_id: uid(999999) }, /HR_CELL_OUTSIDE_SCOPE/]])
    await denied(() => launch(person, day('2036-01-10')), pattern);
  await denied(() => launch({ name: 'Ana Exemplo' }, { ...day('2036-01-10'), employment_id: missingLink.id }), /HR_INVALID_COMMAND/);
  const people = await owner('select count(*)::int from public.hr_employees');
  await denied(() => launch({ name: 'Ana Exemplo' }, { type: 'falta', starts_at: '2036-01-10T03:00:00Z', ends_at: null, status: 'confirmed' }), /check|constraint/i);
  await denied(() => launch({ name: 'Ana Exemplo' }, { ...day('2036-01-10'), type: 'medico' }), /check|constraint/i);
  eq(await owner('select count(*)::int from public.hr_employees'), people, 'a refused absence leaves no person behind');

  // 3. Equipe: o administrador lança quem está fora dela e passa a ver só essa pessoa
  await team(rh, { mode: 'assigned', employee_ids: [before.linked], shifts: [], cell_ids: [] });
  await as(rh);
  eq((await snapshot()).employees.some(row => row.id === before.missing), false, 'out of the team before the launch');
  const outside = await launch({ employee_id: before.missing }, day('2036-01-12'));
  eq(outside.record.employee_id, before.missing);
  const seen = (await snapshot());
  eq([seen.employees.some(row => row.id === before.missing), seen.absences.some(row => row.id === outside.record.id), seen.employees.some(row => row.id === later)], [true, true, false], 'sees who was launched and nobody else');
  const edited = await scalar("select public.hr_command_v1($1,'absence','save',$2,$3)", [uid(++serial), JSON.stringify({ id: outside.record.id, status: 'cancelled' }), outside.record.revision]);
  eq(edited.record.status, 'cancelled', 'and can correct the record');

  // Supervisor: a própria equipe e quem não tem cadastro; nunca quem é de outra equipe
  await db.exec('RESET ROLE');
  const a = uid(++serial);
  await db.query("insert into public.profiles(id,role,active,permissions,name) values($1,'supervisor',true,'{\"manage_hr_records\":true,\"manage_people_schedules\":true,\"view_people_capacity\":true}','Supervisor Exemplo')", [a]);
  await db.query('insert into public.sector_profiles(sector_id,profile_id) values($1,$2)', [lsm, a]);
  await team(a, { mode: 'assigned', employee_ids: [before.linked], shifts: [], cell_ids: [] });
  await as(a);
  await denied(() => launch({ employee_id: later }, day('2036-01-13')), /HR_PERSON_REGISTERED_OUTSIDE_TEAM/);
  await denied(() => launch({ name: 'Nora Nova' }, day('2036-01-13')), /HR_PERSON_REGISTERED_OUTSIDE_TEAM/);
  const own = await launch({ name: 'Avulso Do Supervisor' }, day('2036-01-13'));
  eq([own.person.created, (await snapshot()).employees.map(row => row.id).sort()], [true, [before.linked, own.person.id].sort()]);
  await db.exec('RESET ROLE');
  await db.query("update public.profiles set permissions=permissions||'{\"manage_hr_records\":false}' where id=$1", [a]);
  await as(a);
  await denied(() => launch({ name: 'Sem Permissao' }, day('2036-01-14')), /HR_COMMAND_DENIED/);
  await denied(() => scalar('select count(*) from private.hr_launch_scope'), /permission denied/);
  eq(await owner("select bool_or(has_function_privilege('anon',o,'execute')) from unnest(ARRAY['public.register_absence_anyone_v1(uuid,jsonb,jsonb)','private.hr_absence_anyone(uuid,jsonb,jsonb)','private.hr_ensure_link_v1(uuid,boolean)']::regprocedure[]) o"), false);
  eq(await owner("select bool_or(has_function_privilege('authenticated',o,'execute')) from unnest(ARRAY['private.hr_ensure_link_v1(uuid,boolean)','private.hr_person_name_key(text)']::regprocedure[]) o"), false);
  await scope(rh, cs); current = rh;
  await denied(() => launch({ employee_id: before.missing }, day('2036-01-15')), /HR_RESOURCE_OUTSIDE_SECTOR|HR_ACCESS_DENIED|HR_COMMAND_DENIED/);

  // Volta: nada lançado se perde
  await db.exec('RESET ROLE');
  const absences = await scalar('select md5(jsonb_agg(to_jsonb(x) order by id)::text) from public.hr_absences x');
  await db.exec(rollback);
  eq(await scalar('select md5(jsonb_agg(to_jsonb(x) order by id)::text) from public.hr_absences x'), absences, 'rollback keeps every absence');
  eq(await scalar("select md5(prosrc) from pg_proc where oid='private.hr_supervisor_can_view(uuid,uuid)'::regprocedure"), '50a36e5deee17b4fc05c68f0e719abcb');
  eq([(await linkOf(before.missing)).length, await linkOf(later)], [1, null], 'only unused reference links leave');
  await db.exec(migration);
  eq((await linkOf(later)).length, 1, 'reapplies');
  // Cadastro de pessoa nova por Pessoas > "Novo colaborador".
  const novo = (name, extra = {}, revision = 0) => scalar("select public.hr_command_v1(gen_random_uuid(),'employee','save',$1,$2)", [JSON.stringify({ name, ...extra }), revision]);
  const [fix, undo] = await Promise.all(['migrations', 'rollbacks'].map(kind => readFile(new URL(`../../supabase/${kind}/20261230131000_people_control_new_employee_v1.sql`, import.meta.url), 'utf8')));
  await as(rh);
  await denied(() => novo('Synthetic newcomer'), /HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE/);
  await db.exec('RESET ROLE');
  const oldDefinition = await scalar("select md5(prosrc) from pg_proc where oid='private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure");
  await db.exec(fix); await db.exec(fix);
  await as(rh);
  const newcomer = (await novo('Synthetic newcomer')).record;
  eq((await novo('Synthetic newcomer renamed', { id: newcomer.id }, 1)).record.name, 'Synthetic newcomer renamed', 'creator keeps editing the new person');
  await scope(rh, cs);
  await denied(() => novo('Synthetic hijack', { id: newcomer.id }, 2), /HR_RESOURCE_OUTSIDE_SECTOR|HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE/);
  await db.exec('RESET ROLE');
  const newDefinition = await scalar("select md5(prosrc) from pg_proc where oid='private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure");
  await db.exec(undo); await db.exec(undo);
  eq(await scalar("select md5(prosrc) from pg_proc where oid='private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure"), oldDefinition, 'rollback restores the command');
  await as(rh);
  await denied(() => novo('Synthetic after rollback'), /HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE/);
  await db.exec('RESET ROLE'); await db.exec(fix);
  eq(await scalar("select md5(prosrc) from pg_proc where oid='private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure"), newDefinition, 'reapplies the same command');
  await db.query("update public.profiles set access_scope='{}' where id=any($1::uuid[])", [[rh, a]]);
  console.log('PEOPLE_ABSENCE_ANYONE_OK', checks, 'checks; synthetic people only');
};
await import('./allocation-advisory.mjs');
