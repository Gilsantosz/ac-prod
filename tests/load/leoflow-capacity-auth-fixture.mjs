import { randomBytes,randomUUID,createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir,writeFile,readFile,stat } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createSession,assertDistinctSessions } from './leoflow-load-core.mjs';

export const CAPACITY_PROJECT_REF='smnsihksrhzbkhcbdjfu';
const productionRef='uozuzdfvnufsjsonswag';
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
const hash=value=>createHash('sha256').update(value).digest('hex');
const writePrivate=(path,value)=>writeFile(path,value,{mode:0o600,flag:'wx'});

export function assertCapacityFixtureTarget(ref){if(ref!==CAPACITY_PROJECT_REF||ref===productionRef)throw new Error('This fixture is restricted to the existing capacity-test branch.');}

/** Offline preparation only. Applying either SQL file requires the management
 * connector pinned to CAPACITY_PROJECT_REF, after the recorded catalog review.
 * Passwords never enter SQL, stdout, repository files or command-line args. */
export async function prepareAuthFixture({projectRef,runTag,count,directory,roles,hasher}){
  assertCapacityFixtureTarget(projectRef);
  if(!/^[a-z0-9][a-z0-9-]{5,39}$/.test(runTag||'')||!Number.isInteger(count)||count<1||count>209)throw new Error('Invalid bounded synthetic fixture identity/count.');
  const out=resolve(directory);
  if(!out.startsWith('/private/tmp/'))throw new Error('Credential artifacts must stay in a private /private/tmp directory.');
  await mkdir(out,{mode:0o700});
  const nonce=randomUUID(),accounts={},users=[];
  for(let index=1;index<=count;index+=1){
    const alias=roles?.[index-1]||`reader-${String(index).padStart(3,'0')}`;
    if(!/^[a-z0-9-]{1,30}$/.test(alias)||accounts[alias])throw new Error('Invalid or duplicate fixture actor alias.');
    const id=randomUUID(),email=`${runTag}.${alias}@acprod.test`,password=randomBytes(30).toString('base64url');
    const encoded=hasher?await hasher(password):execFileSync('/usr/sbin/htpasswd',['-niB','-C','10','fixture'],{input:password+'\n',encoding:'utf8',stdio:['pipe','pipe','pipe']}).trim().split(':').slice(1).join(':');
    if(!/^\$2[aby]\$10\$[./A-Za-z0-9]{53}$/.test(encoded))throw new Error('Local bcrypt generation failed.');
    accounts[alias]={email,password};users.push({id,email,alias,password_hash:encoded});
  }
  const publicUsers=users.map(({password_hash:ignored,...user})=>user);
  const manifest={format:'leoflow-capacity-auth-fixture-v1',project_ref:projectRef,run_tag:runTag,guard_nonce:nonce,count,users:publicUsers,seed_method:'controlled_sql_fixture',
    reviewed_catalog:{auth_users_insert_triggers:['handle_new_user','auto_confirm_user_email'],profile_default_role:'operator',profile_default_active:false,identity_provider:'email',provider_id:'user_id::text'},
    limitation:'SQL fixture only because Admin API service credential was unavailable; real GoTrue token/user validation is required before expanding or using these actors.'};
  const marker=`CREATE TABLE IF NOT EXISTS private.leoflow_capacity_fixture_registry_v1(run_tag text PRIMARY KEY,project_ref text NOT NULL,guard_nonce uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE private.leoflow_capacity_fixture_registry_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.leoflow_capacity_fixture_registry_v1 FROM PUBLIC,anon,authenticated;
INSERT INTO private.leoflow_capacity_fixture_registry_v1(run_tag,project_ref,guard_nonce) VALUES(${quote(runTag)},${quote(projectRef)},${quote(nonce)}) ON CONFLICT(run_tag) DO NOTHING;
DO $guard$ BEGIN IF NOT EXISTS(SELECT 1 FROM private.leoflow_capacity_fixture_registry_v1 WHERE run_tag=${quote(runTag)} AND project_ref=${quote(CAPACITY_PROJECT_REF)} AND guard_nonce=${quote(nonce)}::uuid) THEN RAISE EXCEPTION 'CAPACITY_FIXTURE_GUARD_MISMATCH';END IF;END $guard$;
SELECT run_tag,project_ref,guard_nonce FROM private.leoflow_capacity_fixture_registry_v1 WHERE run_tag=${quote(runTag)};\n`;
  const payload=users.map(user=>({id:user.id,email:user.email,alias:user.alias,password_hash:user.password_hash}));
  const seed=`BEGIN;
DO $guard$ BEGIN IF to_regclass('private.leoflow_capacity_fixture_registry_v1') IS NULL OR NOT EXISTS(SELECT 1 FROM private.leoflow_capacity_fixture_registry_v1 WHERE run_tag=${quote(runTag)} AND project_ref=${quote(CAPACITY_PROJECT_REF)} AND guard_nonce=${quote(nonce)}::uuid) THEN RAISE EXCEPTION 'CAPACITY_FIXTURE_GUARD_MISMATCH';END IF;END $guard$;
CREATE TEMP TABLE fixture_auth_payload ON COMMIT DROP AS SELECT * FROM jsonb_to_recordset(${quote(JSON.stringify(payload))}::jsonb) AS r(id uuid,email text,alias text,password_hash text);
DO $guard$ BEGIN IF EXISTS(SELECT 1 FROM fixture_auth_payload p JOIN auth.users u ON lower(u.email)=lower(p.email) WHERE u.id<>p.id) THEN RAISE EXCEPTION 'CAPACITY_FIXTURE_EXISTING_EMAIL_PRESERVED';END IF;END $guard$;
INSERT INTO auth.users(instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,confirmation_token,recovery_token,email_change_token_new,email_change,raw_app_meta_data,raw_user_meta_data,is_super_admin,created_at,updated_at,phone_change,phone_change_token,email_change_token_current,email_change_confirm_status,reauthentication_token,is_sso_user,is_anonymous)
SELECT '00000000-0000-0000-0000-000000000000'::uuid,id,'authenticated','authenticated',email,password_hash,now(),'','','','',jsonb_build_object('provider','email','providers',jsonb_build_array('email'),'leoflow_capacity_fixture',${quote(runTag)}),jsonb_build_object('name','Synthetic capacity '||alias),false,now(),now(),'','','',0,'',false,false FROM fixture_auth_payload ON CONFLICT(id) DO NOTHING;
INSERT INTO auth.identities(id,provider_id,user_id,identity_data,provider,last_sign_in_at,created_at,updated_at)
SELECT gen_random_uuid(),p.id::text,p.id,jsonb_build_object('sub',p.id::text,'email',p.email,'email_verified',true,'phone_verified',false),'email',now(),now(),now() FROM fixture_auth_payload p WHERE NOT EXISTS(SELECT 1 FROM auth.identities i WHERE i.provider='email' AND i.user_id=p.id);
UPDATE public.profiles p SET active=true,role='operator',permissions=jsonb_build_object('view_order_consultation',true),receives_alerts=false,receives_daily_report=false,receives_trace_report=false,receives_shipping_report=false,report_delivery_enabled=false FROM fixture_auth_payload f WHERE p.id=f.id AND p.email=f.email;
COMMIT;
SELECT count(*)::int AS synthetic_users,count(*) FILTER(WHERE p.active IS TRUE)::int AS active_profiles,count(*) FILTER(WHERE p.role='operator')::int AS operator_profiles FROM auth.users u JOIN public.profiles p ON p.id=u.id WHERE u.raw_app_meta_data->>'leoflow_capacity_fixture'=${quote(runTag)};
`;
  await writePrivate(join(out,'accounts.private.json'),JSON.stringify(accounts,null,2)+'\n');
  await writePrivate(join(out,'guard.sql'),marker);
  await writePrivate(join(out,'seed-auth.private.sql'),seed);
  manifest.artifact_sha256={guard:hash(marker),seed_auth:hash(seed),accounts_private:hash(JSON.stringify(accounts,null,2)+'\n')};
  await writePrivate(join(out,'auth-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  return {directory:out,project_ref:projectRef,run_tag:runTag,count,manifest_sha256:hash(JSON.stringify(manifest)),passwords_disclosed:false};
}

export async function verifyAuthFixture({directory,publicKeyFile,fetcher=fetch,spacingMs=2100,onProgress=()=>{}}){
  const out=resolve(directory),manifest=JSON.parse(await readFile(join(out,'auth-manifest.json'),'utf8'));
  assertCapacityFixtureTarget(manifest.project_ref);
  const accountPath=join(out,'accounts.private.json');if((await stat(accountPath)).mode&0o077)throw new Error('Private account file permissions are unsafe.');
  const accounts=JSON.parse(await readFile(accountPath,'utf8')),keyConfig=JSON.parse(await readFile(publicKeyFile,'utf8'));
  if(keyConfig.project_ref!==CAPACITY_PROJECT_REF||!keyConfig.publishable_key?.startsWith('sb_publishable_'))throw new Error('The public API key file has a different staging target.');
  const sessions=[],failures=[];
  // Verify real Auth, sequentially, without retrying invalid credentials.
  for(const user of manifest.users){
    try{const session=await createSession({origin:`https://${CAPACITY_PROJECT_REF}.supabase.co`,key:keyConfig.publishable_key,credential:accounts[user.alias],sectorId:'00000000-0000-4000-8000-000000000001',fetcher});if(session.subject!==user.id)throw new Error('Unexpected synthetic Auth identity');sessions.push(session);}
    catch{failures.push({alias:user.alias,reason:'auth_identity_not_verified'});}
    onProgress({verified:sessions.length,failed:failures.length,total:manifest.count});
    if(sessions.length+failures.length<manifest.count&&spacingMs>0)await new Promise(resolve=>setTimeout(resolve,spacingMs));
  }
  assertDistinctSessions(sessions);
  const report={project_ref:CAPACITY_PROJECT_REF,run_tag:manifest.run_tag,expected_accounts:manifest.count,verified_independent_accounts:sessions.length,failures,passed:failures.length===0&&sessions.length===manifest.count,production_writes:false,credentials_disclosed:false};
  await writeFile(join(out,'auth-verification.json'),JSON.stringify(report,null,2)+'\n',{mode:0o600});return report;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const {values}=parseArgs({options:{mode:{type:'string',default:'prepare'},'project-ref':{type:'string'},'run-tag':{type:'string'},count:{type:'string',default:'2'},directory:{type:'string'},'public-key-file':{type:'string'},roles:{type:'string'}}});
    if(!values.directory)throw new Error('An explicit private output directory is required.');
    if(values.mode==='prepare')console.log(JSON.stringify(await prepareAuthFixture({projectRef:values['project-ref'],runTag:values['run-tag'],count:Number(values.count),directory:values.directory,roles:values.roles?.split(',')})));
    else if(values.mode==='verify'){const result=await verifyAuthFixture({directory:values.directory,publicKeyFile:values['public-key-file'],onProgress:progress=>{if((progress.verified+progress.failed)%10===0)console.log(JSON.stringify({auth_fixture_progress:progress}));}});console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;}
    else throw new Error('Unsupported fixture mode.');
  }catch(error){console.error(error.message);process.exitCode=1;}
}
