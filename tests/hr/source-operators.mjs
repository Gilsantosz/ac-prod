import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
// Reuse the isolated full domain fixture and exercise this additive migration
// before its rollback. Every person, PIN and source workbook here is synthetic.
export async function testSourceOperators(db, { uid, lsm, cs, rh, tech }) {
  let checks=0, sequence=90000;
  const equal=(a,b)=>{assert.deepEqual(a,b); checks++;};
  const denied=async(fn,re)=>{await assert.rejects(fn,re);checks++;};
  const scalar=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
  const scope=async(s,user=rh)=>{await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)",[user,JSON.stringify({'x-client-info':`acprod-workspace/1/${s}`})]);await db.exec('SET ROLE authenticated');};
  const command=async(entity,payload,operation='save',revision=0)=>scalar('SELECT public.hr_command_v1($1,$2,$3,$4,$5)',[uid(++sequence),entity,operation,JSON.stringify(payload),revision]);
  await db.exec('RESET ROLE');
  await db.query('UPDATE public.profiles SET active=true WHERE id=$1',[rh]);
  await db.exec(`CREATE FUNCTION public.can_manage_operators() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active AND permissions->>'manage_hr_records'='true')$$;
   CREATE FUNCTION public.can_manage_operator_scope(op uuid,ids uuid[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT public.can_manage_operators() AND NOT EXISTS(SELECT 1 FROM unnest(ids) i WHERE NOT private.hr_cell_visible(private.ws_requested_sector(),i))$$;
   CREATE FUNCTION public.admin_upsert_operator_v2(op uuid,body jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$DECLARE id uuid:=coalesce(op,gen_random_uuid());BEGIN
    INSERT INTO public.operators(id,name,registration,credential_hash,active) VALUES(id,body->>'name',body->>'registration','SYNTHETIC_HASH',true) ON CONFLICT ON CONSTRAINT operators_pkey DO UPDATE SET name=EXCLUDED.name;
    INSERT INTO public.sector_operators VALUES(private.ws_requested_sector(),id);
    RETURN jsonb_build_object('success',true,'operator',jsonb_build_object('id',id,'name',body->>'name','registration',body->>'registration','credential_hash','SYNTHETIC_HASH')); END$$;`);
  await db.exec(await readFile(new URL('../../supabase/migrations/20261012125800_people_capacity_lsm_source_operator_link.sql',import.meta.url),'utf8'));
  equal(await scalar("SELECT has_table_privilege('authenticated','private.hr_source_workbooks','SELECT')"),false);
  equal(await scalar("SELECT has_function_privilege('anon','public.get_hr_lsm_source_v1(boolean)','EXECUTE')"),false);
  equal(await scalar("SELECT prosecdef FROM pg_proc WHERE oid='public.admin_upsert_operator_employee_v1(uuid,jsonb,uuid,integer,uuid)'::regprocedure"),false);
  await scope(lsm,rh);
  const employer=(await command('employer',{name:'Synthetic imported business'})).record;
  const person=(await command('employee',{name:'Synthetic full source',corporate_id:'SYN-001',employer_id:employer.id,source:'LSM-Férias'})).record;
  const contract=(await command('employment',{employee_id:person.id,employer_id:employer.id,admission_date:'2024-01-02'})).record;
  const event=(await command('vacation',{employment_id:contract.id,start_date:'2026-12-01',end_date:'2026-12-14',source:'LSM-Férias'})).record;
  const plan=(await command('vacation',{employment_id:contract.id,start_date:'2027-02-01',end_date:'2027-02-14'})).record;
  const expected=await scalar('SELECT (public.get_hr_workspace_v1($1,$2)->>\'revision\')::integer',['2026-10-01','2026-10-31']);
  const wb={metadata:{source:'LSM-Férias',sha256:'a'.repeat(64),sheet_count:1,parser_version:'lsm-workbook-v1',workbook_revision:6},
    employees:[{corporate_id:person.corporate_id,admission_date:'2024-01-02',cell_name:'Corte',shift:'1',job_title:'Synthetic source role',active:true}],
    events:[{corporate_id:person.corporate_id,start_date:'2026-12-01',end_date:'2026-12-14',days:14,status:'approved',original_status:'Programada',source_ids:['synthetic-event']}],
    plans:[{key:'undated-synthetic',start_date:null,corporate_id:person.corporate_id}],archive:[{name:'Cadastro',matrix:[['Synthetic only']]}]};
  const request=uid(++sequence),apply=()=>scalar('SELECT public.reconcile_hr_lsm_source_v1($1,$2,$3,$4)',[request,employer.id,JSON.stringify(wb),expected]);
  await scope(cs,rh);await denied(apply,/HR_EMPLOYER_OUTSIDE_SECTOR/);
  await scope(lsm,tech);await denied(apply,/HR_COMMAND_DENIED/);equal((await scalar('SELECT public.get_hr_lsm_source_v1(true)')).available,false);
  await scope(lsm,rh);
  await denied(()=>scalar('SELECT public.reconcile_hr_lsm_source_v1($1,$2,$3,$4)',[uid(++sequence),employer.id,JSON.stringify(wb),expected-1]),/HR_STALE_REVISION/);
  const receipt=await apply(); equal(receipt.employee_count,1);equal(receipt.event_count,1);equal(receipt.allocation_count,1);
  equal(await apply(),receipt);
  const source=await scalar('SELECT public.get_hr_lsm_source_v1(false)');equal(source.available,true);equal(source.archive,null);
  equal((await scalar('SELECT public.get_hr_lsm_source_v1(true)')).archive,wb.archive);
  const excludeRid=uid(++sequence),exclude=()=>scalar('SELECT public.exclude_hr_lsm_intention_v1($1,$2,$3,$4)',[excludeRid,receipt.workbook_id,'undated-synthetic',1]);
  const excluded=await exclude();equal(excluded.excluded_intentions,['undated-synthetic']);equal(await exclude(),excluded);
  await scope(cs,rh);await denied(exclude,/HR_IDEMPOTENCY_CONFLICT|HR_RESOURCE_OUTSIDE_SECTOR/);await scope(lsm,rh);
  await db.exec('RESET ROLE');
  equal(await scalar('SELECT count(*)::int FROM public.hr_vacation_ledger WHERE request_id=$1',[event.id]),0);
  equal(await scalar('SELECT status FROM public.hr_vacation_requests WHERE id=$1',[event.id]),'approved');
  equal(await scalar('SELECT validation_status FROM public.hr_employments WHERE id=$1',[contract.id]),'pending');
  equal(await scalar('SELECT count(*)::int FROM public.hr_schedules WHERE employee_id=$1',[person.id]),0);
  await scope(lsm,rh);
  const candidate=(await scalar('SELECT public.get_operator_employee_candidates_v1()')).candidates.find(p=>p.id===person.id);
  equal(candidate.corporate_id,'SYN-001');equal(candidate.job_title,'Synthetic source role');equal(candidate.cell_id,uid(10));
  const linkRequest=uid(++sequence),body={name:person.name,registration:'SYNTHETIC_PIN',cell_ids:[uid(10)]};
  const link=()=>scalar('SELECT public.admin_upsert_operator_employee_v1($1,$2,$3,$4,$5)',[null,JSON.stringify(body),person.id,candidate.revision,linkRequest]);
  const linked=await link();equal(linked.success,true);equal(linked.operator.registration,undefined);equal(linked.operator.credential_hash,undefined);
  equal(await link(),linked);
  await denied(()=>scalar('SELECT public.admin_upsert_operator_employee_v1($1,$2,$3,$4,$5)',[null,JSON.stringify(body),person.id,candidate.revision,uid(++sequence)]),/HR_STALE_REVISION|HR_EMPLOYEE_ALREADY_LINKED/);
  await scope(cs,rh);await denied(link,/HR_RESOURCE_OUTSIDE_SECTOR/);
  await scope(lsm,tech);await denied(link,/HR_COMMAND_DENIED/);
  await scope(lsm,rh);
  const cancelled=await command('vacation',{id:plan.id},'cancel',plan.revision);equal(cancelled.record.status,'cancelled');
  await denied(()=>command('vacation',{id:plan.id},'cancel',plan.revision),/HR_STALE_REVISION/);
  const latest=(await scalar('SELECT public.get_hr_workspace_v1($1,$2)',['2026-10-01','2026-10-31'])).employees.find(p=>p.id===person.id);
  equal((await command('employee',{id:person.id,active:false},'save',latest.revision)).record.active,false);
  equal((await scalar('SELECT public.get_operator_employee_candidates_v1()')).candidates.some(p=>p.id===person.id),false);
  await db.exec('RESET ROLE');
  equal(await scalar('SELECT count(*)::int FROM public.hr_vacation_requests WHERE employee_id=$1',[person.id]),2);
  equal(await scalar("SELECT count(*)::int FROM private.hr_record_revisions WHERE entity_id=$1 AND operation='verify_external_fact'",[event.id]),1);
  equal(await scalar('SELECT count(*)::int FROM private.hr_source_workbooks'),1);
  console.log(`HR_SOURCE_OPERATOR_OK ${checks} checks; verified facts, scope, credentials, replay and reversible deletion`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  globalThis.__HR_AFTER_DATABASE_TESTS=testSourceOperators;
  await import('./database.mjs');
}
