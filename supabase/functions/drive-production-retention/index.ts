import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.106.2';

const cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,apikey,content-type,x-cron-secret,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS'};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,'Content-Type':'application/json'}});
const names=['GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET','GOOGLE_DRIVE_REFRESH_TOKEN'];
Deno.serve(async request=>{
 if(request.method==='OPTIONS')return new Response('ok',{headers:cors});
 if(request.method!=='POST')return json({error:'METHOD_NOT_ALLOWED'},405);
 try{
  const admin=createClient(Deno.env.get('SUPABASE_URL')||'',Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'',{auth:{persistSession:false,autoRefreshToken:false}});
  const secret=request.headers.get('x-cron-secret');
  if(secret){const {data,error}=await admin.rpc('verify_archive_cron_secret',{p_secret:secret});if(error||data!==true)return json({error:'AUTH_REQUIRED'},401);}
  else{
   const token=(request.headers.get('Authorization')||'').replace(/^Bearer\s+/i,'');
   if(!token||token===Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'))return json({error:'AUTH_REQUIRED'},401);
   const {data,error}=await admin.auth.getUser(token);if(error||!data.user)return json({error:'AUTH_REQUIRED'},401);
   const result=await admin.from('profiles').select('role,active').eq('id',data.user.id).maybeSingle();
   if(result.error||result.data?.role!=='admin'||result.data?.active!==true)return json({error:'ACCESS_DENIED'},403);
  }
  const body=await request.json().catch(()=>({}));
  if(!['health','bootstrap','verify'].includes(body.operation||'health'))return json({success:false,error:'OPERATION_NOT_IMPLEMENTED',source_deletion_enabled:false},400);
  const missing=names.filter(name=>!Deno.env.get(name));
  if(missing.length)return json({success:false,status:'connection_required',missing,source_deletion_enabled:false},422);
  const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:Deno.env.get(names[0])!,client_secret:Deno.env.get(names[1])!,refresh_token:Deno.env.get(names[2])!,grant_type:'refresh_token'}),signal:AbortSignal.timeout(15000)});
  const token=await response.json();
  if(!response.ok||!token.access_token)return json({success:false,status:'connection_required',reason:token.error||'OAUTH_FAILED',source_deletion_enabled:false},422);
  if(body.operation==='bootstrap'){
   const query="trashed=false and mimeType='application/vnd.google-apps.folder' and appProperties has { key='leoflow_project' and value='uozuzdfvnufsjsonswag' }";
   const options={headers:{Authorization:'Bearer '+token.access_token},signal:AbortSignal.timeout(15000)};
   const list=await fetch('https://www.googleapis.com/drive/v3/files?q='+encodeURIComponent(query)+'&fields=files(id,name,parents)&orderBy=createdTime&pageSize=2',options);
   if(!list.ok)return json({success:false,status:'drive_api_unavailable',source_deletion_enabled:false},422);
   const result=await list.json();let folder=result.files?.[0];
   if(!folder){const created=await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name,parents',{method:'POST',headers:{Authorization:'Bearer '+token.access_token,'Content-Type':'application/json'},body:JSON.stringify({name:'LeoFlow — Arquivo Automático',mimeType:'application/vnd.google-apps.folder',appProperties:{leoflow_project:'uozuzdfvnufsjsonswag'}}),signal:AbortSignal.timeout(15000)});if(!created.ok)throw new Error('FOLDER_CREATE_FAILED');folder=await created.json();}
   return json({success:true,status:'app_folder_created',folder,source_deletion_enabled:false});
  }
  const settings=await admin.from('pcp_integration_settings').select('enabled,drive_folder_id').eq('integration_type','google_drive').maybeSingle();
  if(settings.error)throw new Error('SETTINGS_UNAVAILABLE');
  const folderId=String(body.folderId||settings.data?.drive_folder_id||'');
  if(!/^[A-Za-z0-9_-]{10,}$/.test(folderId))return json({success:false,status:'folder_required',source_deletion_enabled:false},422);
  const file=await fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(folderId)+'?fields=id,name,mimeType,trashed,capabilities(canAddChildren)',{headers:{Authorization:'Bearer '+token.access_token},signal:AbortSignal.timeout(15000)});
  const folder=await file.json();
  if(!file.ok||folder.trashed||folder.mimeType!=='application/vnd.google-apps.folder'||folder.capabilities?.canAddChildren!==true)return json({success:false,status:'folder_access_denied',source_deletion_enabled:false},422);
  if(body.operation==='verify'){
   const name='LEOFLOW_CONNECTION_CHECK_V1.json',content=JSON.stringify({version:1,project:'uozuzdfvnufsjsonswag',purpose:'LeoFlow server OAuth write and readback verification',production_data:false});
   const query="'"+folderId+"' in parents and name='"+name+"' and trashed=false";
   const found=await fetch('https://www.googleapis.com/drive/v3/files?q='+encodeURIComponent(query)+'&fields=files(id,name,webViewLink)&pageSize=2',{headers:{Authorization:'Bearer '+token.access_token},signal:AbortSignal.timeout(15000)});
   if(!found.ok)throw Error('TEST_LOOKUP_FAILED');let testFile=(await found.json()).files?.[0];
   if(!testFile){const boundary='leoflow_'+crypto.randomUUID(),metadata=JSON.stringify({name,parents:[folderId],appProperties:{leoflow_project:'uozuzdfvnufsjsonswag',purpose:'connection_check'}}),payload='--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+metadata+'\r\n--'+boundary+'\r\nContent-Type: application/json\r\n\r\n'+content+'\r\n--'+boundary+'--';
    const uploaded=await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',{method:'POST',headers:{Authorization:'Bearer '+token.access_token,'Content-Type':'multipart/related; boundary='+boundary},body:payload,signal:AbortSignal.timeout(15000)});if(!uploaded.ok)throw Error('TEST_UPLOAD_FAILED');testFile=await uploaded.json();}
   const readback=await fetch('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(testFile.id)+'?alt=media',{headers:{Authorization:'Bearer '+token.access_token},signal:AbortSignal.timeout(15000)});
   if(!readback.ok||(await readback.text())!==content)throw Error('TEST_READBACK_FAILED');
   return json({success:true,status:'write_readback_verified',folder:{id:folder.id,name:folder.name},file:testFile,source_deletion_enabled:false});
  }
  return json({success:true,status:'connection_verified',folder:{id:folder.id,name:folder.name},source_deletion_enabled:false,message:'Conexão confirmada; descarte depende de arquivo e relatório verificados.'});
 }catch{return json({success:false,error:'DRIVE_CONNECTION_CHECK_FAILED',source_deletion_enabled:false},502);}
});
