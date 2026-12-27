import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
globalThis.__PEOPLE_AFTER_SUPERVISOR_TESTS = async (db, { uid, lsm, cs, rh, a, unassigned }) => {
  const scalar = async (sql, args=[]) => Object.values((await db.query(sql,args)).rows[0])[0];
  const scope = async actor => {
    await db.exec('RESET ROLE');
    await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)",[actor,JSON.stringify({'x-client-info':'acprod-workspace/1/'+lsm})]);
    await db.exec('SET ROLE authenticated');
  };
  let serial=880000;
  const assign = (person, revision, request=uid(++serial)) => scalar('select public.set_employee_supervisor_v1($1,$2,$3,$4)',[request,unassigned.id,person,revision]);
  const profiles=[['admin',uid(881001),true,lsm],['manager',uid(881002),true,lsm],['operator',uid(881003),true,lsm],['viewer',uid(881004),true,lsm],['quality_manager',uid(881005),true,lsm],['admin',uid(881006),false,lsm],['supervisor',uid(881007),true,cs]];
  await db.exec('RESET ROLE');
  for(const [role,id,active,sector] of profiles){
    await db.query('insert into public.profiles(id,role,active,name) values($1,$2,$3,$4)',[id,role,active,'Synthetic '+role]);
    await db.query('insert into public.sector_profiles(sector_id,profile_id) values($1,$2)',[sector,id]);
  }
  const migration=await fs.readFile(new URL('../../supabase/migrations/20261124150000_people_supervisor_manager_roles.sql',import.meta.url),'utf8');
  const links=await scalar('select jsonb_agg(to_jsonb(r) order by employee_id,sector_id) from private.hr_employee_supervisors r');
  await db.exec(migration); await db.exec(migration);
  assert.deepEqual(await scalar('select jsonb_agg(to_jsonb(r) order by employee_id,sector_id) from private.hr_employee_supervisors r'),links);
  await scope(rh);
  for(const rpc of ['get_hr_workspace_v1','get_people_control_workspace_v1']){
    const snapshot=await scalar("select public."+rpc+"('2027-01-01','2027-01-31')");
    assert(snapshot.supervisors.every(row=>['admin','manager','supervisor'].includes(row.role)));
    for(const id of [profiles[0][1],profiles[1][1],a]) assert(snapshot.supervisors.some(row=>row.id===id));
    for(const [,id] of profiles.slice(2)) assert(!snapshot.supervisors.some(row=>row.id===id));
  }
  let revision=0;
  for(const id of [profiles[0][1],profiles[1][1],a]){
    const result=await assign(id,revision); revision=result.record.revision;
    assert.equal(result.record.supervisor_id,id);
  }
  for(const [,id] of profiles.slice(2)) await assert.rejects(()=>assign(id,revision),/HR_SUPERVISOR_OUTSIDE_SECTOR/);
  await assert.rejects(()=>assign(a,0),/HR_STALE_REVISION/);
  const request=uid(++serial), result=await assign(profiles[0][1],revision,request);
  assert.deepEqual(await assign(profiles[0][1],revision,request),result);
  await db.exec('RESET ROLE'); await db.query("update public.profiles set role='operator' where id=$1",[profiles[0][1]]); await scope(rh);
  await assert.rejects(()=>assign(profiles[0][1],revision,request),/HR_SUPERVISOR_OUTSIDE_SECTOR/);
  await scope(a); await assert.rejects(()=>assign(null,result.record.revision),/HR_SUPERVISOR_ADMIN_REQUIRED/);
  await db.exec('RESET ROLE');
  assert.equal(await scalar("select has_function_privilege('anon','public.set_employee_supervisor_v1(uuid,uuid,uuid,integer)','execute')"),false);
  console.log('PEOPLE_MANAGER_ROLES_OK: allowed roles, scope, inactive users, replay, revisions, permissions and preserved bindings');
};
await import('./database.mjs');
