import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import { FixturePostgresClient } from './postgres-client.mjs';

const execute=promisify(execFile);
const clients=[];
let directory,connection,started=false,extraChecks=0;
const client=()=>{const db=new FixturePostgresClient(connection); clients.push(db); return db;};
const scalar=async(db,sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const equal=(actual,expected)=>{assert.deepEqual(actual,expected);extraChecks++;};
try {
 if(process.env.HR_TEST_PGHOST || process.env.HR_TEST_PGURL){
  if(process.env.CI!=='true')throw new Error('CI PostgreSQL settings are accepted only for an empty, dedicated hr_fixture database');
  if(process.env.HR_TEST_PGURL){
   const url=new URL(process.env.HR_TEST_PGURL);
   if(!['postgres:','postgresql:'].includes(url.protocol))throw new Error('Expected a PostgreSQL fixture URL');
   connection={host:url.hostname,port:url.port||5432,user:decodeURIComponent(url.username),password:decodeURIComponent(url.password),database:url.pathname.slice(1)};
  }else connection={host:process.env.HR_TEST_PGHOST,port:process.env.HR_TEST_PGPORT||5432,user:process.env.HR_TEST_PGUSER,password:process.env.HR_TEST_PGPASSWORD,database:process.env.HR_TEST_PGDATABASE};
 }else{
  directory=await mkdtemp('/private/tmp/leoflow-hr-postgres-');
  await mkdir(`${directory}/socket`,{mode:0o700});
  await execute(process.env.HR_TEST_INITDB||'initdb',['-D',`${directory}/data`,'-A','trust','--no-locale','--encoding=UTF8','-U','hr_test_owner']);
  await execute(process.env.HR_TEST_PG_CTL||'pg_ctl',['-D',`${directory}/data`,'-l',`${directory}/postgres.log`,'-o',`-h "" -k ${directory}/socket -p 55469`,'-w','start']);
  started=true;connection=`${directory}/socket`;
 }
 const db=client();
 equal(await scalar(db,"SELECT current_database()"),typeof connection==='string'?'postgres':'hr_fixture');
 equal(await scalar(db,"SELECT current_user"),'hr_test_owner');
 equal((await scalar(db,"SELECT current_setting('server_version_num')::int"))>=170000,true);
 equal(await scalar(db,"SELECT count(*)::int FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' AND c.relkind IN('r','v','m','p')"),0);
 equal(await scalar(db,"SELECT count(*)::int FROM pg_roles WHERE rolname IN('authenticated','anon','service_role')"),0);
 globalThis.__HR_FIXTURE_DATABASE=db;
 globalThis.__HR_AFTER_DATABASE_TESTS=async(owner,context)=>{
  const {uid,lsm,cs,rh,legalEmployer,legalCalendar,dates,plus}=context;
  let serial=10000;
  const request=()=>uid(++serial);
  const scope=async(target,sector=lsm,actor=rh)=>{
   await target.exec('RESET ROLE');
   await target.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)",[actor,JSON.stringify({'x-client-info':`acprod-workspace/1/${sector}`})]);
   await target.exec('SET ROLE authenticated');
  };
  const command=(target,entity,payload,operation='save',revision=0,rid=request())=>scalar(target,'SELECT public.hr_command_v1($1,$2,$3,$4,$5)',[rid,entity,operation,JSON.stringify(payload),revision]);
  const save=async(entity,payload)=>(await command(owner,entity,payload)).record;
  await owner.exec('RESET ROLE');
  await owner.query('UPDATE public.profiles SET active=true WHERE id=$1',[rh]);
  const otherApprover=uid(9000);
  await owner.query("INSERT INTO public.profiles(id,name,role,active,permissions,allowed_cells) VALUES($1,'Synthetic second approver','admin',true,$2,'{}')",[otherApprover,JSON.stringify({manage_hr_records:true,manage_people_schedules:true,approve_vacations:true,view_people_capacity:true})]);
  await owner.query('INSERT INTO public.sector_profiles VALUES($1,$2)',[lsm,otherApprover]);
  await scope(owner);
  const person=async(name)=>{
   const employee=await save('employee',{name,employer_id:legalEmployer.id});
   const employment=await save('employment',{employee_id:employee.id,employer_id:legalEmployer.id,admission_date:dates.acq_start,status:'active',regime:'clt',calendar_id:legalCalendar.id,collective_agreement:'Synthetic reviewed instrument',rules_version:'synthetic-clt-v1',validation_status:'validated'});
   const period=await save('vacation_period',{employment_id:employment.id,acquisition_start:dates.acq_start,acquisition_end:dates.acq_end,concession_end:dates.concession_end,entitlement_days:30,validation_status:'validated',source:'Synthetic reconciled fixture',rules_version:'synthetic-clt-v1'});
   return {employee,employment,period};
  };
  const vacation=async(p,start,days)=>{
   const draft=await save('vacation',{employment_id:p.employment.id,period_id:p.period.id,start_date:start,end_date:plus(start,days-1),consent_split:true,notice_date:dates.today});
   return (await command(owner,'vacation',{id:draft.id,status:'requested'},'transition',draft.revision)).record;
  };
  const a=client(),b=client();
  // A holds the actual person key. B enters its command and must wait, then
  // read the ledger committed by A rather than approving from a stale preview.
  const balancePerson=await person('Concurrent balance fixture');
  const twenty=await vacation(balancePerson,dates.first,20),fourteen=await vacation(balancePerson,dates.second,14);
  await scope(a);await scope(b,lsm,otherApprover);
  await a.exec('BEGIN');
  await a.query("SELECT pg_advisory_xact_lock(hashtextextended('hr/person/'||$1,0))",[balancePerson.employee.id]);
  const startedAt=Date.now();
  const waitingBalance=command(b,'vacation',{id:fourteen.id,status:'approved'},'transition',fourteen.revision).then(result=>({result}),error=>({error}));
  const approved=await command(a,'vacation',{id:twenty.id,status:'approved'},'transition',twenty.revision);
  await sleep(350);await a.exec('COMMIT');
  const balanceOutcome=await waitingBalance;
  equal(approved.record.status,'approved');equal(/HR_BALANCE_CHANGED/.test(balanceOutcome.error?.message||''),true);equal(Date.now()-startedAt>=300,true);
  await owner.exec('RESET ROLE');
  equal(await scalar(owner,"SELECT count(*)::int FROM public.hr_vacation_requests WHERE period_id=$1 AND status='approved'",[balancePerson.period.id]),1);
  equal(await scalar(owner,"SELECT coalesce(sum(days),0)::int FROM public.hr_vacation_ledger WHERE period_id=$1 AND movement='reserve'",[balancePerson.period.id]),20);
  await scope(owner);
  // Different people still share the canonical sector coverage lock. With
  // three rostered people and minimum two, only one can leave at this instant.
  const coverageCell=uid(9010);
  await owner.exec('RESET ROLE');await owner.query("INSERT INTO public.cells VALUES($1,'Concurrency cell')",[coverageCell]);await owner.query('INSERT INTO public.sector_cells VALUES($1,$2)',[lsm,coverageCell]);await scope(owner);
  const staff=[];
  for(let i=0;i<3;i++){
   const p=await person(`Concurrent coverage person ${i+1}`);staff.push(p);
   const allocation=await save('allocation',{employment_id:p.employment.id,cell_id:coverageCell,shift:'1º Turno',valid_from:dates.acq_start});
   await save('schedule',{employment_id:p.employment.id,allocation_id:allocation.id,cell_id:coverageCell,shift:'1º Turno',work_date:dates.first,starts_at:`${dates.first}T09:00:00Z`,ends_at:`${dates.first}T17:00:00Z`});
  }
  await save('capacity_model',{cell_id:coverageCell,shift:'1º Turno',metric_unit:'pieces',model_type:'linear',rate_per_labor_hour:10,nominal_capacity:1000,min_staff:2,valid_from:dates.acq_start,blocking_coverage:true,validation_status:'validated',calibration_source:'Synthetic measured fixture'});
  const leaveA=await vacation(staff[0],dates.first,14),leaveB=await vacation(staff[1],dates.first,14);
  await scope(a);await scope(b,lsm,otherApprover);await a.exec('BEGIN');
  await a.query("SELECT pg_advisory_xact_lock(hashtextextended('hr/workspace/'||$1,0))",[lsm]);
  const coverageAt=Date.now();
  const waitingCoverage=command(b,'vacation',{id:leaveB.id,status:'approved'},'transition',leaveB.revision).then(result=>({result}),error=>({error}));
  const covered=await command(a,'vacation',{id:leaveA.id,status:'approved'},'transition',leaveA.revision);
  await sleep(350);await a.exec('COMMIT');
  const coverageOutcome=await waitingCoverage;
  equal(covered.record.status,'approved');equal(/HR_COVERAGE_CHANGED/.test(coverageOutcome.error?.message||''),true);equal(Date.now()-coverageAt>=300,true);
  // Identical request keys also wait for the first transaction's receipt and
  // return exactly that result, creating one schedule, audit and receipt.
  const replayPerson=await person('Concurrent replay fixture'),rid=request();
  const replayInput={employment_id:replayPerson.employment.id,cell_id:coverageCell,shift:'1º Turno',work_date:dates.second,starts_at:`${dates.second}T09:00:00Z`,ends_at:`${dates.second}T17:00:00Z`};
  await scope(a);await scope(b);await a.exec('BEGIN');
  const firstResult=await command(a,'schedule',replayInput,'save',0,rid);
  const replayAt=Date.now();const replayWaiting=command(b,'schedule',replayInput,'save',0,rid);
  await sleep(350);await a.exec('COMMIT');const replayResult=await replayWaiting;
  equal(replayResult,firstResult);equal(Date.now()-replayAt>=300,true);
  await owner.exec('RESET ROLE');
  equal(await scalar(owner,'SELECT count(*)::int FROM public.hr_schedules WHERE employee_id=$1',[replayPerson.employee.id]),1);
  equal(await scalar(owner,'SELECT count(*)::int FROM private.hr_command_receipts WHERE actor_id=$1 AND request_id=$2',[rh,rid]),1);
  // A second sector cannot allocate the same person's time after waiting for
  // the first sector to commit, even though its workspace key is different.
  await scope(owner,cs);await command(owner,'employee_sector',{employee_id:replayPerson.employee.id});await scope(owner);
  const next=plus(dates.second,1);
  const timeA={employment_id:replayPerson.employment.id,cell_id:coverageCell,shift:'1º Turno',work_date:next,starts_at:`${next}T09:00:00Z`,ends_at:`${next}T17:00:00Z`};
  const timeB={...timeA,cell_id:uid(11),shift:'2º Turno',starts_at:`${next}T12:00:00Z`};
  await scope(a);await scope(b,cs);await a.exec('BEGIN');
  const timeRecord=await command(a,'schedule',timeA);
  const timeAt=Date.now();const timeWaiting=command(b,'schedule',timeB).then(result=>({result}),error=>({error}));
  await sleep(350);await a.exec('COMMIT');const timeOutcome=await timeWaiting;
  equal(Boolean(timeRecord.record.id),true);equal(/HR_PERSON_DOUBLE_BOOKED/.test(timeOutcome.error?.message||''),true);equal(Date.now()-timeAt>=300,true);
  // Importing an existing person must acquire person before workspace too.
  // A concurrent edit commits; the older imported revision is reported pending
  // per row, rather than deadlocking or overwriting the newer identity record.
  await scope(a);await scope(b,lsm,otherApprover);await a.exec('BEGIN');
  await a.query("SELECT pg_advisory_xact_lock(hashtextextended('hr/person/'||$1,0))",[replayPerson.employee.id]);
  const importAt=Date.now();
  const batch={file_hash:'b'.repeat(64),source:'synthetic://concurrent-import',importer_version:'leoflow-hr-v1',mapping:{scope:'explicit LSM fixture'},rows:[{source_key:'existing',entity:'employee',expected_revision:replayPerson.employee.revision,payload:{id:replayPerson.employee.id,name:'Imported obsolete name'}}]};
  const importWaiting=command(b,'import_batch',batch,'apply');
  const newer=await command(a,'employee',{id:replayPerson.employee.id,name:'Concurrent current identity'},'save',replayPerson.employee.revision);
  await sleep(350);await a.exec('COMMIT');const importResult=await importWaiting;
  equal(newer.record.name,'Concurrent current identity');equal(importResult.counts,{imported:0,pending:1,rejected:0});equal(importResult.rows[0].error_code,'HR_STALE_REVISION');equal(Date.now()-importAt>=300,true);
  await owner.exec('RESET ROLE');equal(await scalar(owner,'SELECT name FROM public.hr_employees WHERE id=$1',[replayPerson.employee.id]),'Concurrent current identity');
  // Permissions can be revoked while a request is waiting. The command must
  // re-read current authorization after the wait, before returning/writing RH.
  const previousPermissions=await scalar(owner,'SELECT permissions FROM public.profiles WHERE id=$1',[rh]);
  const revokedRid=request();await scope(a);await scope(b);await a.exec('BEGIN');
  await a.query("SELECT pg_advisory_xact_lock(hashtextextended('hr/request/'||$1||'/'||$2,0))",[rh,revokedRid]);
  const revokeAt=Date.now();
  const revokedWaiting=command(b,'employee',{id:replayPerson.employee.id,name:'Denied after permission revocation'},'save',newer.record.revision,revokedRid).then(result=>({result}),error=>({error}));
  await sleep(100);await owner.query('UPDATE public.profiles SET permissions=$1 WHERE id=$2',[JSON.stringify({...previousPermissions,manage_hr_records:false}),rh]);
  await sleep(250);await a.exec('COMMIT');const revokedOutcome=await revokedWaiting;
  equal(/HR_COMMAND_DENIED/.test(revokedOutcome.error?.message||''),true);equal(Date.now()-revokeAt>=300,true);
  equal(await scalar(owner,'SELECT name FROM public.hr_employees WHERE id=$1',[replayPerson.employee.id]),'Concurrent current identity');
  await owner.query('UPDATE public.profiles SET permissions=$1 WHERE id=$2',[JSON.stringify(previousPermissions),rh]);
  // The special link helper rechecks RH purpose after waiting for a person.
  const membershipRevision=await scalar(owner,'SELECT revision FROM public.hr_employee_sectors WHERE employee_id=$1 AND sector_id=$2',[replayPerson.employee.id,cs]);
  await scope(a,cs);await scope(b,cs);await a.exec('BEGIN');await a.query("SELECT pg_advisory_xact_lock(hashtextextended('hr/person/'||$1,0))",[replayPerson.employee.id]);
  const linkAt=Date.now();const linkWaiting=command(b,'employee_sector',{employee_id:replayPerson.employee.id},'save',membershipRevision).then(result=>({result}),error=>({error}));
  await sleep(100);await owner.query('UPDATE public.profiles SET permissions=$1 WHERE id=$2',[JSON.stringify({...previousPermissions,manage_hr_records:false}),rh]);await sleep(250);await a.exec('COMMIT');
  const linkOutcome=await linkWaiting;equal(/HR_LINK_DENIED/.test(linkOutcome.error?.message||''),true);equal(Date.now()-linkAt>=300,true);
  equal(await scalar(owner,'SELECT revision FROM public.hr_employee_sectors WHERE employee_id=$1 AND sector_id=$2',[replayPerson.employee.id,cs]),membershipRevision);
  await owner.query('UPDATE public.profiles SET permissions=$1 WHERE id=$2',[JSON.stringify(previousPermissions),rh]);
  // Its origin-sector authorization is also current after that same wait.
  const transferActor=await scalar(owner,"SELECT id FROM public.profiles WHERE name='Synthetic transfer reviewer'");
  await owner.query('INSERT INTO public.sector_profiles VALUES($1,$2)',[lsm,transferActor]);
  await scope(a,cs);await scope(b,cs,transferActor);await a.exec('BEGIN');await a.query("SELECT pg_advisory_xact_lock(hashtextextended('hr/person/'||$1,0))",[replayPerson.employee.id]);
  const originAt=Date.now();const originWaiting=command(b,'employee_sector',{employee_id:replayPerson.employee.id},'save',membershipRevision).then(result=>({result}),error=>({error}));
  await sleep(100);await owner.query('DELETE FROM public.sector_profiles WHERE sector_id=$1 AND profile_id=$2',[lsm,transferActor]);await sleep(250);await a.exec('COMMIT');
  const originOutcome=await originWaiting;equal(/HR_RESOURCE_OUTSIDE_SECTOR/.test(originOutcome.error?.message||''),true);equal(Date.now()-originAt>=300,true);
  equal(await scalar(owner,'SELECT revision FROM public.hr_employee_sectors WHERE employee_id=$1 AND sector_id=$2',[replayPerson.employee.id,cs]),membershipRevision);
  // Import receipt replay cannot restore RH permission revoked while waiting.
  const importerPermissions=await scalar(owner,'SELECT permissions FROM public.profiles WHERE id=$1',[otherApprover]);
  await scope(a,lsm,otherApprover);await scope(b,lsm,otherApprover);await a.exec('BEGIN');
  await a.query("SELECT pg_advisory_xact_lock(hashtextextended('hr/request/'||$1||'/'||$2,0))",[otherApprover,importResult.request_id]);
  const importRevokeAt=Date.now();const importRevokedWaiting=command(b,'import_batch',batch,'apply',0,importResult.request_id).then(result=>({result}),error=>({error}));
  await sleep(100);await owner.query('UPDATE public.profiles SET permissions=$1 WHERE id=$2',[JSON.stringify({...importerPermissions,manage_hr_records:false}),otherApprover]);await sleep(250);await a.exec('COMMIT');
  const importRevokedOutcome=await importRevokedWaiting;equal(/HR_IMPORT_DENIED/.test(importRevokedOutcome.error?.message||''),true);equal(Date.now()-importRevokeAt>=300,true);
  await owner.query('UPDATE public.profiles SET permissions=$1 WHERE id=$2',[JSON.stringify(importerPermissions),otherApprover]);
  console.log(`HR_POSTGRES_CONCURRENCY_OK ${extraChecks} assertions; two independent sessions; balance, coverage, replay, cross-sector overlap, import/edit and generic/link/import authorization revocation after waits checked`);
 };
 if(process.env.HR_TEST_EXTRA_PLANNING==='true') {
  const previous=globalThis.__HR_AFTER_DATABASE_TESTS;
  const {testPlanningControls}=await import('./planning-controls.mjs');
  const {testPlanningControlsConcurrency}=await import('./planning-controls-concurrency.mjs');
  globalThis.__HR_AFTER_DATABASE_TESTS=async(db,args)=>{
   await previous(db,args);
   await testPlanningControls(db,{...args,afterPlanningControls:(owner,context)=>testPlanningControlsConcurrency(owner,context,client)});
  };
 } else if(process.env.HR_TEST_EXTRA_SOURCE==='true') {
  const previous=globalThis.__HR_AFTER_DATABASE_TESTS;
  const {testSourceOperators}=await import('./source-operators.mjs');
  globalThis.__HR_AFTER_DATABASE_TESTS=async(db,args)=>{await previous(db,args);await testSourceOperators(db,args);};
 }
 if(process.env.HR_TEST_VACATION_SCHEDULING==='true') {
  const previous=globalThis.__HR_AFTER_DATABASE_TESTS;
  const {testVacationScheduling}=await import('./vacation-scheduling.mjs');
  globalThis.__HR_AFTER_DATABASE_TESTS=async(db,args)=>{await previous(db,args);await testVacationScheduling(db,args);};
 }
 if(process.env.HR_TEST_ALLOCATION_ADVISORY==='true') {
  globalThis.__HR_FIXTURE_CLIENT=client;
  await import('./allocation-advisory.mjs');
 } else if(process.env.HR_TEST_PEOPLE_BULK==='true') {
  globalThis.__HR_FIXTURE_CLIENT=client;
  await import('./bulk-create.mjs');
 } else await import('./database.mjs');
 if(process.exitCode)throw new Error('PostgreSQL fixture failed');
}catch(error){console.error(error.stack||error.message);process.exitCode=1;}
finally{
 for(const db of clients)await db.close();
 if(started)await execute(process.env.HR_TEST_PG_CTL||'pg_ctl',['-D',`${directory}/data`,'-m','fast','-w','stop']);
 if(directory)console.log(`HR_POSTGRES_FIXTURE ${directory}; private socket; stopped; synthetic data only`);
 delete globalThis.__HR_FIXTURE_DATABASE;delete globalThis.__HR_AFTER_DATABASE_TESTS;
 delete globalThis.__HR_FIXTURE_CLIENT;
}
