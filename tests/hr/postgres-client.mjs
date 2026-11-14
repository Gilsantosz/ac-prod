import { spawn } from 'node:child_process';

const quote=value=>value===null?'NULL':typeof value==='boolean'?(value?'true':'false'):typeof value==='number'?String(value):Array.isArray(value)?`ARRAY[${value.map(quote).join(',')}]`:`'${String(value).replaceAll("'","''")}'`;

/** Own local socket or an explicitly named, empty CI fixture database only. */
export class FixturePostgresClient {
 constructor(connection) {
  let args,env=process.env;
  if(typeof connection==='string') {
   if(!/^\/private\/tmp\/leoflow-hr-postgres-[^/]+\/socket$/.test(connection)) throw new Error('Only an owned HR PostgreSQL fixture socket is permitted');
   args=['-h',connection,'-p','55469','-U','hr_test_owner','-d','postgres'];
  } else {
   if(process.env.CI!=='true' || !['localhost','127.0.0.1','::1'].includes(connection?.host) || connection?.database!=='hr_fixture' || connection?.user!=='hr_test_owner') throw new Error('CI requires a local hr_fixture database owned by hr_test_owner');
   args=['-h',connection.host,'-p',String(connection.port||5432),'-U',connection.user,'-d',connection.database];
   env={...process.env,PGPASSWORD:connection.password};
  }
  this.sequence=0;this.buffer='';this.pending=null;
  this.process=spawn(process.env.HR_TEST_PSQL || 'psql',['-X','-q','-A','-t',...args,'-v','ON_ERROR_STOP=0'],{stdio:['pipe','pipe','pipe'],env});
  this.process.stdout.setEncoding('utf8');this.process.stderr.setEncoding('utf8');
  this.process.stdout.on('data',chunk=>{
   this.buffer+=chunk;
   for(let i;(i=this.buffer.indexOf('\n'))>=0;){const line=this.buffer.slice(0,i);this.buffer=this.buffer.slice(i+1);
    if(this.pending && line.startsWith(this.pending.marker)){
     const pending=this.pending;const state=line.slice(pending.marker.length).trim();
     clearTimeout(pending.timer);
     setTimeout(()=>{
      this.pending=null;
      if(state!=='00000'||/ERROR:|FATAL:/.test(pending.errors)) pending.reject(Object.assign(new Error(pending.errors.trim()||`PostgreSQL ${state}`),{code:state}));
      else {try{pending.resolve(pending.json?{rows:JSON.parse(pending.lines.filter(Boolean).at(-1)||'[]')}:undefined);}catch(error){pending.reject(error);}}
     },5);
    } else if(this.pending) this.pending.lines.push(line);
   }
  });
  this.process.stderr.on('data',chunk=>{if(this.pending)this.pending.errors+=chunk;});
  this.process.on('error',error=>{if(this.pending){clearTimeout(this.pending.timer);this.pending.reject(error);this.pending=null;}});
  this.process.on('exit',code=>{if(this.pending){clearTimeout(this.pending.timer);this.pending.reject(new Error(`Local PostgreSQL fixture session exited (${code})`));this.pending=null;}});
 }
 run(sql,json=false){
  if(this.pending)throw new Error('Concurrent statements require separate fixture clients');
  return new Promise((resolve,reject)=>{
   const marker=`__HR_FIXTURE_${++this.sequence}__`;
   // Guarda contra travamento, não meta de desempenho. Runners lentos podem pedir
   // mais tempo pela variável (entre 30 s e 5 min); o padrão continua 30 s.
   const limit=Math.min(300000,Math.max(30000,Number(process.env.HR_TEST_STATEMENT_TIMEOUT_MS)||30000));
   const timer=setTimeout(()=>{this.pending=null;this.process.kill('SIGTERM');reject(new Error(`Local PostgreSQL fixture statement timed out after ${limit/1000} seconds`));},limit);
   this.pending={marker,resolve,reject,lines:[],errors:'',json,timer};
   this.process.stdin.write(`${sql}\n\\echo ${marker} :SQLSTATE\n`);
  });
 }
 async query(sql,args=[]){
  const text=sql.replace(/\$(\d+)/g,(_,index)=>quote(args[Number(index)-1])).replace(/;\s*$/,'');
  if(!/^\s*(SELECT|WITH|SHOW)/i.test(text) && !/\bRETURNING\b/i.test(text)){await this.exec(`${text};`);return {rows:[]};}
  const statement=/^\s*(INSERT|UPDATE|DELETE)/i.test(text)?`WITH fixture_query AS (${text}) SELECT coalesce(json_agg(fixture_query),'[]')::text FROM fixture_query;`:`SELECT coalesce(json_agg(fixture_query),'[]')::text FROM (${text}) fixture_query;`;
  return this.run(statement,true);
 }
 exec(sql){return this.run(`${sql}\n;`,false);}
 async close(){if(!this.process.pid||this.process.exitCode!==null||this.process.signalCode!==null)return;this.process.stdin.end();await new Promise(resolve=>this.process.once('exit',resolve));}
}
