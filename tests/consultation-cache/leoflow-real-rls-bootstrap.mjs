// WIP isolated REAL catalog bootstrap. Metadata only; synthetic rows are seeded separately.
// Never executes against Supabase. Auth service FKs outside captured closure and all
// industrial mutation triggers are omitted and listed; this is a READ RLS fixture.
import {readFile,writeFile} from 'node:fs/promises';
import {proofPath} from './proof-paths.mjs';
const ident=x=>'"'+x.replaceAll('"','""')+'"';
const qname=x=>x.split('.').map(ident).join('.');
const literal=x=>"'"+x.replaceAll("'","''")+"'";
const privilege={r:'SELECT',a:'INSERT',w:'UPDATE',d:'DELETE',D:'TRUNCATE',x:'REFERENCES',t:'TRIGGER',m:'MAINTAIN',X:'EXECUTE',U:'USAGE',C:'CREATE'};
const aclEntries=acl=>!acl?[]:acl.slice(1,-1).split(',').map(x=>{const [left,grantor]=x.split('/');const at=left.indexOf('=');return {role:left.slice(0,at)||'PUBLIC',rights:left.slice(at+1),grantor};});
export async function createRealRlsDatabase({volume=1000,log=()=>{}}={}){
 const schema=JSON.parse(await readFile(new URL('./catalog/leoflow-real-rls-schema-complete.json',import.meta.url),'utf8'));
 const {functions}=JSON.parse(await readFile(new URL('./catalog/leoflow-real-rls-functions-with-policies.json',import.meta.url),'utf8'));
 const config=JSON.parse(await readFile(new URL('./catalog/leoflow-cache-proof-dependency-config.json',import.meta.url),'utf8'));
 if(typeof globalThis.__LEOFLOW_REAL_CORE_FACTORY!=='function')throw new Error('Captured role parity requires the isolated native PostgreSQL factory');
 const db=await globalThis.__LEOFLOW_REAL_CORE_FACTORY();let phase='begin';const omissions=[];
 try{
 await db.exec('SET check_function_bodies=off; SET search_path=pg_catalog,public,private,auth,sector_workspace;');
 const exists=new Set((await db.query('SELECT rolname FROM pg_roles')).rows.map(r=>r.rolname));
 for(const role of schema.roles){if(exists.has(role.name))continue;await db.exec('CREATE ROLE '+ident(role.name)+' '+(role.login?'LOGIN':'NOLOGIN')+' '+(role.inherit?'INHERIT':'NOINHERIT')+' '+(role.bypass_rls?'BYPASSRLS':'NOBYPASSRLS')+(role.super?' SUPERUSER':''));}
 for(const m of schema.memberships)for(const [option,key]of[['ADMIN','admin'],['INHERIT','inherit'],['SET','set']])await db.exec('GRANT '+ident(m.role)+' TO '+ident(m.member)+' WITH '+option+' '+(m[key]?'TRUE':'FALSE'));
 phase='schemas';for(const s of schema.schemas)await db.exec('CREATE SCHEMA IF NOT EXISTS '+ident(s.name)+' AUTHORIZATION '+ident(s.owner));
 for(const t of schema.types){if(t.kind==='e')await db.exec('CREATE TYPE '+qname(t.schema+'.'+t.name)+' AS ENUM('+t.labels.map(literal).join(',')+')');else throw Error('DOMAIN_CAPTURE_NEEDS_HANDLING:'+t.name);}
 const tables=schema.relations.filter(r=>r.kind==='r');
 phase='tables';for(const r of tables){await db.exec('CREATE TABLE '+qname(r.name)+' ('+r.columns.map(c=>ident(c.name)+' '+c.type+(c.not_null?' NOT NULL':'')).join(',')+')');await db.exec('ALTER TABLE '+qname(r.name)+' OWNER TO '+ident(r.owner));}
 phase='functions';for(const f of functions){try{await db.exec(f.definition);await db.exec('ALTER FUNCTION '+f.identity+' OWNER TO '+ident(f.owner));}catch(e){e.message='FUNCTION '+f.identity+': '+e.message;throw e;}}
 phase='defaults';for(const r of tables)for(const c of r.columns){if(c.generated)await db.exec('ALTER TABLE '+qname(r.name)+' DROP COLUMN '+ident(c.name)+';ALTER TABLE '+qname(r.name)+' ADD COLUMN '+ident(c.name)+' '+c.type+' GENERATED ALWAYS AS('+c.default+') STORED');else if(c.default)await db.exec('ALTER TABLE '+qname(r.name)+' ALTER COLUMN '+ident(c.name)+' SET DEFAULT '+c.default);}
 phase='constraints';for(const r of tables)for(const c of r.constraints.filter(c=>['c','p','u','x'].includes(c.kind)))await db.exec('ALTER TABLE '+qname(r.name)+' ADD CONSTRAINT '+ident(c.name)+' '+c.definition);
 for(const r of tables)for(const c of r.constraints.filter(c=>c.kind==='f')){const target=c.reference.includes('.')?c.reference:'public.'+c.reference;if(!schema.relations.some(r=>r.name===target)){omissions.push({relation:r.name,constraint:c.name,reason:'outside read-scope capture',reference:target});continue;}await db.exec('ALTER TABLE '+qname(r.name)+' ADD CONSTRAINT '+ident(c.name)+' '+c.definition);}
 phase='views';let pending=schema.relations.filter(r=>r.kind==='v');while(pending.length){const next=[];let progress=0;for(const r of pending){try{await db.exec('CREATE VIEW '+qname(r.name)+(r.options?.length?' WITH('+r.options.join(',')+')':'')+' AS '+r.definition);await db.exec('ALTER VIEW '+qname(r.name)+' OWNER TO '+ident(r.owner));progress++;}catch(e){if(e.code!=='42P01')throw e;next.push(r);}}if(!progress)throw Error('VIEW_DEPENDENCY_UNRESOLVED:'+next.map(r=>r.name).join(','));pending=next;}
 phase='policies';for(const r of tables){for(const p of r.policies){await db.exec('CREATE POLICY '+ident(p.name)+' ON '+qname(r.name)+' AS '+(p.permissive?'PERMISSIVE':'RESTRICTIVE')+' FOR '+({r:'SELECT',a:'INSERT',w:'UPDATE',d:'DELETE','*':'ALL'}[p.command]||p.command)+' TO '+p.roles.map(x=>x==='PUBLIC'?'PUBLIC':ident(x)).join(',')+(p.qual?' USING('+p.qual+')':'')+(p.with_check?' WITH CHECK('+p.with_check+')':''));}if(r.rls)await db.exec('ALTER TABLE '+qname(r.name)+' ENABLE ROW LEVEL SECURITY');if(r.forced)await db.exec('ALTER TABLE '+qname(r.name)+' FORCE ROW LEVEL SECURITY');}
 phase='ACL';
 const setAcl=async(kind,name,acl,owner)=>{const entries=aclEntries(acl);if(!acl)return;await db.exec('REVOKE ALL ON '+kind+' '+name+' FROM PUBLIC');for(const role of schema.roles.filter(r=>!r.name.startsWith('pg_')&&r.name!==owner))await db.exec('REVOKE ALL ON '+kind+' '+name+' FROM '+ident(role.name));for(const e of entries){await db.exec('SET ROLE '+ident(e.grantor));const chars=[...e.rights.matchAll(/(.)(\*)?/g)];for(const [_,c,grant]of chars)await db.exec('GRANT '+privilege[c]+' ON '+kind+' '+name+' TO '+(e.role==='PUBLIC'?'PUBLIC':ident(e.role))+(grant?' WITH GRANT OPTION':''));await db.exec('RESET ROLE');}};
 for(const s of schema.schemas)await setAcl('SCHEMA',ident(s.name),s.acl,s.owner);
 for(const r of schema.relations)await setAcl('TABLE',qname(r.name),r.acl,r.owner);
 for(const f of functions)await setAcl('FUNCTION',f.identity,f.acl,f.owner);
 phase='config';await db.exec('INSERT INTO private.sector_access_control(singleton,enforced) VALUES(true,true);INSERT INTO private.consultation_paging_config_v2(id) VALUES(true)');
 for(const e of config.edges)await db.query('INSERT INTO private.ws_edges(relation_name,column_name,parent_relation) VALUES($1,$2,$3)',[e.relation,e.column,e.parent]);
 const wsConfig=JSON.parse(await readFile(new URL('./catalog/leoflow-real-rls-workspace-relations.json',import.meta.url),'utf8'));for(const row of wsConfig.relations)await db.query('INSERT INTO private.ws_relations(relation_name,kind) VALUES($1,$2)',[row.relation_name,row.kind]);
 for(const r of tables)for(const c of r.constraints.filter(c=>c.kind==='t'))omissions.push({relation:r.name,constraint:c.name,reason:'industrial mutation trigger omitted in read-only fixture'});

 // Bootstrap privileges are temporary. Reproduce captured application roles
 // before seeding or reading; keep hr_test_owner only as fixture transport.
 await db.exec('SET SESSION AUTHORIZATION hr_test_owner;RESET ROLE');
 await db.exec('ALTER DATABASE '+ident((await db.query('SELECT current_database() name')).rows[0].name)+' OWNER TO postgres');
 for(const r of schema.roles.filter(r=>!r.name.startsWith('pg_'))){
  await db.exec('ALTER ROLE '+ident(r.name)+' '+(r.login?'LOGIN':'NOLOGIN')+' '+(r.super?'SUPERUSER':'NOSUPERUSER')+' '+(r.inherit?'INHERIT':'NOINHERIT')+' '+(r.create_db?'CREATEDB':'NOCREATEDB')+' '+(r.create_role?'CREATEROLE':'NOCREATEROLE')+' '+(r.bypass_rls?'BYPASSRLS':'NOBYPASSRLS'));
 }
 const actual=(await db.query('SELECT rolname name,rolcanlogin login,rolsuper super,rolinherit inherit,rolcreatedb create_db,rolcreaterole create_role,rolbypassrls bypass_rls FROM pg_roles WHERE rolname=ANY($1::text[])',[schema.roles.map(r=>r.name)])).rows;
 const sort=rows=>rows.slice().sort((a,b)=>a.name.localeCompare(b.name));
 const canonical=value=>JSON.stringify(sort(value).map(r=>[r.name,r.login,r.super,r.inherit,r.create_db,r.create_role,r.bypass_rls]));
 if(canonical(actual)!==canonical(schema.roles))throw new Error('NATIVE_CAPTURED_ROLE_FLAGS_DIFFER');
 const ownerParity=(await db.query("SELECT pg_get_userbyid(datdba) database_owner,has_schema_privilege('postgres','public','CREATE') postgres_public_create,has_schema_privilege('authenticated','public','CREATE') authenticated_public_create FROM pg_database WHERE datname=current_database()")).rows[0];
 if(ownerParity.database_owner!=='postgres'||!ownerParity.postgres_public_create||ownerParity.authenticated_public_create)throw new Error('NATIVE_DATABASE_SCHEMA_OWNER_DIFFERS');
 const memberships=(await db.query('SELECT parent.rolname role,child.rolname member,m.admin_option admin,m.inherit_option inherit,m.set_option AS "set" FROM pg_auth_members m JOIN pg_roles parent ON parent.oid=m.roleid JOIN pg_roles child ON child.oid=m.member WHERE parent.rolname=ANY($1::text[]) AND child.rolname=ANY($1::text[])',[schema.roles.map(r=>r.name)])).rows;
 const membershipVector=rows=>rows.map(m=>[m.role,m.member,m.admin,m.inherit,m.set]).sort((a,b)=>(a[0]+'/'+a[1]).localeCompare(b[0]+'/'+b[1]));
 if(JSON.stringify(membershipVector(memberships))!==JSON.stringify(membershipVector(schema.memberships)))throw new Error('NATIVE_CAPTURED_ROLE_MEMBERSHIP_OPTIONS_DIFFER');
 const effective=(await db.query("SELECT rolname name FROM pg_roles WHERE pg_has_role('authenticated',oid,'USAGE') ORDER BY rolname COLLATE \"C\"")).rows.map(r=>r.name);
 if(JSON.stringify(effective)!==JSON.stringify(config.authenticated_memberships.slice().sort()))throw new Error('NATIVE_AUTHENTICATED_EFFECTIVE_MEMBERSHIPS_DIFFER');
 globalThis.__LEOFLOW_ROLE_PARITY_RESULTS.push({role_count:actual.length,membership_count:memberships.length,membership_options_parity:true,effective_authenticated_roles:effective,postgres:actual.find(r=>r.name==='postgres'),authenticated:actual.find(r=>r.name==='authenticated'),...ownerParity,parity:true});
 await db.exec('SET SESSION AUTHORIZATION postgres;RESET ROLE');
 phase='ready';const status={phase,functions:functions.length,relations:schema.relations.length,policies:tables.reduce((n,r)=>n+r.policies.length,0),seeded:false,real_rls_gate_passed:false,omissions};await writeFile(proofPath('bootstrap-status.json'),JSON.stringify(status,null,2));log(status);
 return {db,schema,functions,config,omissions,volume};
 }catch(error){await writeFile(proofPath('bootstrap-status.json'),JSON.stringify({phase,code:error.code||null,message:error.message,detail:error.detail||null,hint:error.hint||null,where:error.where||null,omissions},null,2));await db.close();throw error;}
}
if(process.argv[1]===new URL(import.meta.url).pathname){try{globalThis.__LEOFLOW_ROLE_PARITY_RESULTS=[];globalThis.__LEOFLOW_REAL_CORE_FACTORY=(await import('./native-real-core-factory.mjs')).createNativeRealCore;const result=await createRealRlsDatabase({log:console.log});await result.db.close();}catch(error){console.error(JSON.stringify({code:error.code,message:error.message,query:error.query}));process.exitCode=1;}}
